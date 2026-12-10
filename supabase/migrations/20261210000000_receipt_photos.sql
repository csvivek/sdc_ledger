-- Receipt photos on expenses, and the month-end receipts PDF.
--
--   * Any expense can have up to 3 photos of its bill (optional).
--   * A photo can be seen by the admin and by the person who entered the
--     expense; nobody else. Staff can add and remove photos on their own
--     expenses only.
--   * Once a month is over, the admin makes one PDF per clinic (SDC 1, SDC 2,
--     Shared). The PDF is the permanent record. After the admin has
--     downloaded it and confirms, the photos of that clinic and month are
--     deleted from storage. The photo rows stay (marked removed) so the app can
--     still say "2 photos, kept in the month PDF".
--
-- Run once in the Supabase SQL editor. Safe to run again.

-- ---------------------------------------------------------------------------
-- Month-end PDFs (admin only)
-- ---------------------------------------------------------------------------
create table if not exists public.receipt_reports (
  id uuid primary key default gen_random_uuid(),
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  scope text not null check (scope in ('SDC1', 'SDC2', 'SHARED')),
  file_path text not null,
  size_bytes integer not null default 0,
  expense_count integer not null default 0,
  photo_count integer not null default 0,
  made_by uuid not null default auth.uid() references public.profiles (id),
  made_at timestamptz not null default now(),
  downloaded_at timestamptz,
  photos_deleted_at timestamptz,
  photos_deleted_by uuid references public.profiles (id),
  photos_deleted_count integer,
  unique (month, scope)
);
create index if not exists receipt_reports_made_by_idx on public.receipt_reports (made_by);
create index if not exists receipt_reports_deleted_by_idx on public.receipt_reports (photos_deleted_by);

alter table public.receipt_reports enable row level security;
drop policy if exists "admin manage receipt reports" on public.receipt_reports;
create policy "admin manage receipt reports" on public.receipt_reports
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------------------------------------------------------------------------
-- Photos
-- ---------------------------------------------------------------------------
create table if not exists public.expense_photos (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses (id) on delete cascade,
  -- Path inside the receipt-photos bucket: "<expense id>/<photo id>.jpg".
  file_path text not null unique,
  size_bytes integer not null default 0 check (size_bytes between 0 and 1048576),
  uploaded_by uuid not null default auth.uid() references public.profiles (id),
  uploaded_at timestamptz not null default now(),
  -- Set when the photo was deleted after going into a month PDF.
  removed_at timestamptz,
  report_id uuid references public.receipt_reports (id) on delete set null
);
create index if not exists expense_photos_expense_idx on public.expense_photos (expense_id);
create index if not exists expense_photos_uploaded_by_idx on public.expense_photos (uploaded_by);
create index if not exists expense_photos_report_idx on public.expense_photos (report_id);

alter table public.expense_photos enable row level security;

-- True when the logged-in person entered this expense.
create or replace function private.my_expense(p_expense uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.expenses e where e.id = p_expense and e.entered_by = auth.uid());
$$;
revoke execute on function private.my_expense(uuid) from public, anon;
grant execute on function private.my_expense(uuid) to authenticated;

drop policy if exists "admin manage expense photos" on public.expense_photos;
create policy "admin manage expense photos" on public.expense_photos
  for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
drop policy if exists "read photos of own expenses" on public.expense_photos;
create policy "read photos of own expenses" on public.expense_photos
  for select to authenticated using (private.my_expense(expense_id));
drop policy if exists "add photos to own expenses" on public.expense_photos;
create policy "add photos to own expenses" on public.expense_photos
  for insert to authenticated
  with check (private.my_expense(expense_id) and uploaded_by = auth.uid() and removed_at is null and report_id is null);
drop policy if exists "remove photos of own expenses" on public.expense_photos;
create policy "remove photos of own expenses" on public.expense_photos
  for delete to authenticated using (private.my_expense(expense_id) and removed_at is null);

-- At most 3 photos on one expense (photos already moved into a PDF do not count).
create or replace function private.limit_expense_photos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('expense_photos:' || new.expense_id::text));
  if (select count(*) from public.expense_photos p where p.expense_id = new.expense_id and p.removed_at is null) >= 3 then
    raise exception 'TOO_MANY_PHOTOS';
  end if;
  return new;
end;
$$;
drop trigger if exists limit_expense_photos on public.expense_photos;
create trigger limit_expense_photos before insert on public.expense_photos
  for each row execute function private.limit_expense_photos();

-- ---------------------------------------------------------------------------
-- Storage buckets (both private)
-- ---------------------------------------------------------------------------
-- Photos: JPEG only, 1 MB each at most (the phone shrinks them to about 200 KB).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipt-photos', 'receipt-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

-- Month PDFs: admin only, 45 MB at most (the Free plan allows 50 MB per file).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipt-reports', 'receipt-reports', false, 47185920, array['application/pdf'])
on conflict (id) do nothing;

-- The first folder of a photo's path is its expense id.
create or replace function private.photo_expense(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(p_name, '/', 1)::uuid
  end;
$$;
grant execute on function private.photo_expense(text) to authenticated;

drop policy if exists "receipt photos admin" on storage.objects;
create policy "receipt photos admin" on storage.objects
  for all to authenticated
  using (bucket_id = 'receipt-photos' and (select private.is_admin()))
  with check (bucket_id = 'receipt-photos' and (select private.is_admin()));
drop policy if exists "receipt photos read own" on storage.objects;
create policy "receipt photos read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'receipt-photos' and private.my_expense(private.photo_expense(name)));
drop policy if exists "receipt photos add own" on storage.objects;
create policy "receipt photos add own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'receipt-photos' and private.my_expense(private.photo_expense(name)));
drop policy if exists "receipt photos remove own" on storage.objects;
create policy "receipt photos remove own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'receipt-photos' and private.my_expense(private.photo_expense(name)));

drop policy if exists "receipt reports admin" on storage.objects;
create policy "receipt reports admin" on storage.objects
  for all to authenticated
  using (bucket_id = 'receipt-reports' and (select private.is_admin()))
  with check (bucket_id = 'receipt-reports' and (select private.is_admin()));

-- ---------------------------------------------------------------------------
-- Activity log (only if the staff activity SQL has been run)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('private.attach_activity_log(text, text, text)') is not null then
    perform private.attach_activity_log('expense_photos', 'id', 'insert or delete');
    perform private.attach_activity_log('receipt_reports');
  end if;
end;
$$;
