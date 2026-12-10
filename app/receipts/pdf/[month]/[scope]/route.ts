// Download a month's receipts PDF for one clinic. Admin only (requireAdmin here,
// and the private bucket's own rules). The first download is remembered: photos
// can be deleted only after the PDF has been downloaded.
import { requireAdmin } from "@/lib/auth";
import { getReceipts } from "@/lib/data/receipts";
import { reportFileName, SCOPES } from "@/lib/receipts";
import { isMonthKey } from "@/lib/expense-view";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ month: string; scope: string }> }) {
  await requireAdmin();
  const { month, scope } = await params;
  const s = SCOPES.find((x) => x === scope);
  if (!isMonthKey(month) || !s) return new Response("Not found.", { status: 404 });
  const list = await getReceipts().listReports(month);
  const report = list.ready ? list.value.find((r) => r.scope === s) : undefined;
  if (!report) return new Response("No PDF has been made for this month and clinic yet.", { status: 404 });
  const data = await getReceipts().reportBytes(report);
  if (!data) return new Response("The PDF file could not be read. Please try again.", { status: 500 });
  await getReceipts().markDownloaded(report);
  const name = reportFileName(month, s);
  return new Response(new Blob([data as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
