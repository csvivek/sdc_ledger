import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getStore } from "@/lib/data/store";
import { getReceipts } from "@/lib/data/receipts";
import { inr, monthLabel, todayInIndia } from "@/lib/calc";
import { monthOptions, shiftMonth } from "@/lib/expense-view";
import { MonthPicker } from "@/components/MonthPicker";
import { DeletePhotosForm, MakePdfForm } from "@/components/ReceiptForms";
import { monthIsOver, scopeStatus } from "@/lib/receipts";
import { CLINIC_LABEL } from "@/lib/types";

export const dynamic = "force-dynamic";
// Making a PDF downloads every photo of the month; allow up to a minute.
export const maxDuration = 60;

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "");
const mb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const store = getStore();
  const today = todayInIndia();
  const current = today.slice(0, 7);
  const months = monthOptions(await store.firstExpenseDate(), current).slice().reverse();
  // Month-end work: start on last month.
  const fallback = months.includes(shiftMonth(current, -1)) ? shiftMonth(current, -1) : months[months.length - 1];
  const month = sp.month && months.includes(sp.month) ? sp.month : fallback;

  const { expenses, users } = await store.monthExpenses(month, 5000);
  const [photos, reports] = await Promise.all([getReceipts().photosFor(expenses.map((e) => e.id)), getReceipts().listReports(month)]);
  const names = Object.fromEntries(users.map((u) => [u.id, u.name]));

  if (!photos.ready || !reports.ready) {
    return (
      <>
        <h1>Receipt PDFs</h1>
        <p className="notice">
          Bill photos are not switched on yet. Run the receipt photos SQL in the Supabase SQL editor first; then photo buttons appear on
          Add expense and this page makes the month PDFs.
        </p>
      </>
    );
  }
  const rows = scopeStatus(month, expenses, photos.value, reports.value, today);
  const over = monthIsOver(month, today);

  return (
    <>
      <h1>Receipt PDFs</h1>
      <p className="muted">
        Each month gets one PDF per clinic, plus one for shared expenses: the list of that month&apos;s expenses, then every bill photo with
        its expense. The PDF is the permanent record and is never deleted. Only the photos are deleted, and only when you press Delete below
        after the month is over and you have checked the PDF layout. Nothing is deleted on its own.
      </p>
      <MonthPicker months={months} active={month} basePath="/receipts" />
      {!over && <p className="notice">{monthLabel(month)} is not over yet. You can make a PDF to look at, but photos can be deleted only after the month ends.</p>}

      <div className="receipt-cards">
        {rows.map((r) => {
          const label = `${CLINIC_LABEL[r.scope].split(" · ")[0]} ${monthLabel(month)}`;
          const rep = r.report;
          return (
            <section key={r.scope} className="card receipt-card">
              <h2>{CLINIC_LABEL[r.scope]}</h2>
              <div className="receipt-facts">
                <div>
                  <b>{r.expenses.length}</b> expense{r.expenses.length === 1 ? "" : "s"} · {inr(r.total)}
                </div>
                <div>
                  <b>{r.withPhotos}</b> with photos · <b>{r.photoCount}</b> photo{r.photoCount === 1 ? "" : "s"} kept now
                  {r.expenses.length - r.withPhotos > 0 && <span className="muted"> · {r.expenses.length - r.withPhotos} without</span>}
                </div>
              </div>

              {rep ? (
                <div className="receipt-pdf">
                  <div>
                    PDF made {when(rep.madeAt)} by {names[rep.madeBy] ?? "admin"} · {rep.photoCount} photos · {mb(rep.sizeBytes)}
                  </div>
                  <div className="muted small-text">{rep.downloadedAt ? `First downloaded ${when(rep.downloadedAt)}` : "Not downloaded yet"}</div>
                  {rep.photosDeletedAt && (
                    <div className="ok small-text">
                      {rep.photosDeletedCount} photo{rep.photosDeletedCount === 1 ? "" : "s"} deleted {when(rep.photosDeletedAt)}. This PDF is the record.
                    </div>
                  )}
                  {r.stale && <p className="notice">Expenses or photos changed after this PDF was made. Make it again before deleting photos.</p>}
                  <a className="button full" href={`/receipts/pdf/${month}/${r.scope}`}>
                    Download PDF
                  </a>
                </div>
              ) : (
                <p className="muted">No PDF yet.</p>
              )}

              {(!rep || (!rep.photosDeletedAt && (r.stale || r.photoCount > 0))) && r.expenses.length > 0 && (
                <MakePdfForm month={month} scope={r.scope} again={!!rep} />
              )}
              {r.expenses.length === 0 && <p className="muted small-text">No expenses for this month.</p>}

              {r.photoCount > 0 &&
                (r.deleteBlock ? (
                  rep && <p className="muted small-text">{rep.photosDeletedAt ? r.deleteBlock : `Delete photos: ${r.deleteBlock}`}</p>
                ) : (
                  <DeletePhotosForm month={month} scope={r.scope} count={r.photoCount} label={label} />
                ))}
            </section>
          );
        })}
      </div>
      <p className="muted small-text">
        Photos can be added on <Link href={`/expenses?view=${month}`}>Add expense › Entries in {monthLabel(month)}</Link>. PDFs are kept in
        private storage (about 2-6 MB a month).
      </p>
    </>
  );
}
