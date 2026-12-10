// Builds the month-end receipts PDF for one clinic (or Shared): a list of
// every expense of the month, then each bill photo on its own page with the
// expense written above it. Photos are put in as they are (JPEG), not redrawn.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { CLINIC_LABEL, PAID_BY_LABEL, type ClinicOrShared, type Expense, type MonthKey } from "./types";
import { monthLabel } from "./calc";
import { pdfSafe, rupees } from "./receipts";

export interface PdfInput {
  month: MonthKey;
  scope: ClinicOrShared;
  expenses: Expense[];
  /** Photos per expense id, in order, as JPEG bytes. */
  photos: Map<string, Uint8Array[]>;
  payeeNames: Record<string, string>;
  madeBy: string;
  madeAt: Date;
}

const A4: [number, number] = [595.28, 841.89];
const M = 40; // margin
const GREY = rgb(0.4, 0.4, 0.4);
const LINE = rgb(0.8, 0.8, 0.8);

const when = (d: Date) =>
  d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const day = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
};

/** Cuts text to fit a width, adding "..." when cut. */
function fit(text: string, font: PDFFont, size: number, width: number): string {
  let t = pdfSafe(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

/** Sorted by date, then by when it was entered, so numbers match between the list and the photo pages. */
export function pdfOrder(expenses: Expense[]): Expense[] {
  return [...expenses].sort((a, b) => a.date.localeCompare(b.date) || a.enteredAt.localeCompare(b.enteredAt));
}

export async function buildReceiptsPdf(input: PdfInput): Promise<{ bytes: Uint8Array; photoCount: number }> {
  const doc = await PDFDocument.create();
  const title = `Sarada Dental Care - receipts - ${CLINIC_LABEL[input.scope]} - ${monthLabel(input.month)}`;
  doc.setTitle(pdfSafe(title));
  doc.setAuthor("SDC Ledger");
  doc.setCreationDate(input.madeAt);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const list = pdfOrder(input.expenses);
  const total = list.reduce((s, e) => s + e.amount, 0);
  const photoTotal = list.reduce((s, e) => s + (input.photos.get(e.id)?.length ?? 0), 0);
  const withPhotos = list.filter((e) => (input.photos.get(e.id)?.length ?? 0) > 0).length;

  // ---- The list of expenses --------------------------------------------
  const cols: { label: string; w: number; right?: boolean; get: (e: Expense, i: number) => string }[] = [
    { label: "#", w: 22, get: (_e, i) => String(i + 1) },
    { label: "Date", w: 42, get: (e) => day(e.date) },
    { label: "Category", w: 88, get: (e) => e.category },
    { label: "Paid to", w: 92, get: (e) => (e.payeeId ? (input.payeeNames[e.payeeId] ?? "") : "") },
    { label: "Invoice", w: 58, get: (e) => e.invoiceNo ?? "" },
    { label: "Paid by", w: 52, get: (e) => PAID_BY_LABEL[e.paidBy] },
    { label: "Amount", w: 70, right: true, get: (e) => rupees(e.amount) },
    { label: "Photos", w: 40, right: true, get: (e) => String(input.photos.get(e.id)?.length ?? 0) },
  ];
  const noteW = A4[0] - 2 * M - cols.reduce((s, c) => s + c.w, 0);

  let page: PDFPage = doc.addPage(A4);
  let y = A4[1] - M;
  const text = (p: PDFPage, s: string, x: number, yy: number, size = 9, f = font, color = rgb(0, 0, 0)) =>
    p.drawText(pdfSafe(s), { x, y: yy, size, font: f, color });

  text(page, "Sarada Dental Care", M, y - 4, 16, bold);
  y -= 24;
  text(page, `Receipts - ${CLINIC_LABEL[input.scope]} - ${monthLabel(input.month)}`, M, y, 12, bold);
  y -= 16;
  text(page, `Made ${when(input.madeAt)} by ${input.madeBy}. This PDF is the permanent record of the bill photos.`, M, y, 8, font, GREY);
  y -= 20;
  text(page, `${list.length} ${list.length === 1 ? "expense" : "expenses"}, total ${rupees(total)}. ${withPhotos} with bill photos (${photoTotal} ${photoTotal === 1 ? "photo" : "photos"}), ${list.length - withPhotos} without.`, M, y, 10);
  y -= 22;

  const header = () => {
    let x = M;
    for (const c of cols) {
      const w = bold.widthOfTextAtSize(c.label, 8);
      text(page, c.label, c.right ? x + c.w - w - 4 : x, y, 8, bold);
      x += c.w;
    }
    text(page, "Note", x, y, 8, bold);
    y -= 4;
    page.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 0.5, color: LINE });
    y -= 12;
  };
  header();
  list.forEach((e, i) => {
    if (y < M + 20) {
      page = doc.addPage(A4);
      y = A4[1] - M;
      header();
    }
    let x = M;
    for (const c of cols) {
      const s = fit(c.get(e, i), font, 8, c.w - 4);
      const w = font.widthOfTextAtSize(s, 8);
      text(page, s, c.right ? x + c.w - w - 4 : x, y, 8);
      x += c.w;
    }
    text(page, fit(e.note, font, 8, noteW), x, y, 8, font, GREY);
    y -= 13;
  });
  if (!list.length) text(page, "No expenses were entered for this month.", M, y, 9, font, GREY);
  else {
    page.drawLine({ start: { x: M, y: y + 9 }, end: { x: A4[0] - M, y: y + 9 }, thickness: 0.5, color: LINE });
    const totalAt = M + cols.slice(0, 7).reduce((s, c) => s + c.w, 0);
    const t = rupees(total);
    text(page, "Total", M, y - 4, 9, bold);
    text(page, t, totalAt - bold.widthOfTextAtSize(t, 9) - 4, y - 4, 9, bold);
  }

  // ---- One page per photo ----------------------------------------------
  let embedded = 0;
  for (const [i, e] of list.entries()) {
    const shots = input.photos.get(e.id) ?? [];
    for (const [n, bytes] of shots.entries()) {
      const p = doc.addPage(A4);
      let top = A4[1] - M;
      const payee = e.payeeId ? input.payeeNames[e.payeeId] : "";
      text(p, `#${i + 1}  ${day(e.date)}  ${e.category}${payee ? ` - ${payee}` : ""}`, M, top - 2, 11, bold);
      const amt = rupees(e.amount);
      text(p, amt, A4[0] - M - bold.widthOfTextAtSize(pdfSafe(amt), 11), top - 2, 11, bold);
      top -= 16;
      const facts = [PAID_BY_LABEL[e.paidBy], e.invoiceNo ? `Invoice ${e.invoiceNo}` : "", `Photo ${n + 1} of ${shots.length}`].filter(Boolean).join("  -  ");
      text(p, facts, M, top, 9, font, GREY);
      top -= 12;
      if (e.note) {
        text(p, fit(e.note, font, 9, A4[0] - 2 * M), M, top, 9, font, GREY);
        top -= 12;
      }
      top -= 6;
      try {
        const img = await doc.embedJpg(bytes);
        const maxW = A4[0] - 2 * M;
        const maxH = top - M;
        const s = Math.min(maxW / img.width, maxH / img.height, 1.5);
        const w = img.width * s;
        const h = img.height * s;
        p.drawImage(img, { x: M + (maxW - w) / 2, y: top - h, width: w, height: h });
        embedded++;
      } catch {
        text(p, "This photo could not be read.", M, top - 12, 10, font, rgb(0.7, 0, 0));
      }
    }
  }

  // Page numbers.
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const s = `${pdfSafe(CLINIC_LABEL[input.scope])} - ${monthLabel(input.month)} - page ${i + 1} of ${pages.length}`;
    p.drawText(s, { x: A4[0] - M - font.widthOfTextAtSize(s, 7), y: M / 2, size: 7, font, color: GREY });
  });

  return { bytes: await doc.save(), photoCount: embedded };
}
