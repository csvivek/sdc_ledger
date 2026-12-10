-- Correct an expense's date, amount, invoice number or note after it was
-- saved, for example to the date printed on its bill photo.
--
-- Who may do it (Vivek, 2026-12-10): the admin, and the person who entered the
-- expense (the only staff member who can upload its bill photos). Nobody else.
--
-- Staff still have no direct UPDATE on expenses; they go through this function,
-- which changes only these four fields. Closed months stay locked: the month
-- lock trigger on expenses refuses a change in, out of or into a closed month.
-- The activity log trigger records the change with who made it.
--
-- Run once in the Supabase SQL editor, after the staff activity and month
-- close SQL (both already live). Safe to run again.

create or replace function public.edit_expense_details(
  p_id uuid,
  p_date date,
  p_amount numeric,
  p_invoice_no text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before public.expenses;
begin
  if auth.uid() is null or not private.is_active_user() then
    raise exception 'NOT_ALLOWED';
  end if;
  select * into v_before from public.expenses where id = p_id for update;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if not (private.is_admin() or v_before.entered_by = auth.uid()) then
    raise exception 'NOT_ALLOWED';
  end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'BAD_DATE';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'BAD_AMOUNT';
  end if;
  if length(coalesce(p_invoice_no, '')) > 60 or length(coalesce(p_note, '')) > 500 then
    raise exception 'TOO_LONG';
  end if;

  update public.expenses
     set date = p_date,
         amount = p_amount,
         invoice_no = nullif(btrim(coalesce(p_invoice_no, '')), ''),
         note = btrim(coalesce(p_note, ''))
   where id = p_id;

  return to_jsonb(v_before);
end;
$$;

revoke execute on function public.edit_expense_details(uuid, date, numeric, text, text) from public, anon;
grant execute on function public.edit_expense_details(uuid, date, numeric, text, text) to authenticated;
