// One bill photo. Used in fake-data mode (on Supabase the list uses short-lived
// storage links instead). Admin, or the person who entered the expense.
import { requireUser } from "@/lib/auth";
import { getStore } from "@/lib/data/store";
import { getReceipts } from "@/lib/data/receipts";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  // On Supabase the row is only readable by admin or the person who entered the expense.
  const photo = await getReceipts().getPhoto(id);
  if (!photo || photo.removedAt) return new Response("This photo is not there (it may be kept in the month PDF now).", { status: 404 });
  if (!isSupabaseConfigured && user.role !== "admin") {
    const d = await getStore().read();
    if (!d.expenses.some((e) => e.id === photo.expenseId && e.enteredBy === user.id)) return new Response("Not allowed.", { status: 403 });
  }
  const data = await getReceipts().photoBytes(photo);
  if (!data) return new Response("The photo file could not be read.", { status: 404 });
  return new Response(new Blob([data as BlobPart], { type: "image/jpeg" }), {
    headers: { "Cache-Control": "private, max-age=3600" },
  });
}
