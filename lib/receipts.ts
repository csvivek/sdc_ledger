// Receipt photos and the month-end receipts PDF: the rules, kept apart from
// storage so they can be tested.
//
//   * A photo is optional; an expense can have up to MAX_PHOTOS of them.
//   * Each month gets one PDF per clinic: SDC 1, SDC 2 and Shared (an expense
//     marked Shared goes into the Shared PDF, never into a clinic's).
//   * The PDF is the permanent record. Photos are deleted only when the admin
//     asks, after the month is over, after the PDF was downloaded, and only if
//     no photo was added or removed since the PDF was made. Never automatic.

import type { ClinicOrShared, Expense, MonthKey } from "./types";

export const MAX_PHOTOS = 3;
/** The phone shrinks each photo to about this size. */
export const TARGET_PHOTO_BYTES = 200 * 1024;
/** The server refuses anything bigger (the bucket also refuses over 1 MB). */
export const MAX_PHOTO_BYTES = 1024 * 1024;

export const SCOPES: ClinicOrShared[] = ["SDC1", "SDC2", "SHARED"];

export interface PhotoInfo {
  id: string;
  expenseId: string;
  filePath: string;
  sizeBytes: number;
  uploadedBy: string;
  uploadedAt: string;
  /** Set once the photo was deleted after going into the month PDF. */
  removedAt?: string;
  reportId?: string;
}

export interface ReceiptReport {
  id: string;
  month: MonthKey;
  scope: ClinicOrShared;
  filePath: string;
  sizeBytes: number;
  expenseCount: number;
  photoCount: number;
  madeBy: string;
  madeAt: string;
  downloadedAt?: string;
  photosDeletedAt?: string;
  photosDeletedBy?: string;
  photosDeletedCount?: number;
}

/** True for JPEG data (starts FF D8 FF). The phone always sends JPEG. */
export function isJpeg(data: Uint8Array): boolean {
  return data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
}

/** Photos not yet moved into a PDF. */
export const livePhotos = (photos: PhotoInfo[]) => photos.filter((p) => !p.removedAt);

/** Photos grouped by expense, oldest first. */
export function photosByExpense(photos: PhotoInfo[]): Map<string, PhotoInfo[]> {
  const out = new Map<string, PhotoInfo[]>();
  for (const p of [...photos].sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt))) {
    const list = out.get(p.expenseId) ?? [];
    list.push(p);
    out.set(p.expenseId, list);
  }
  return out;
}

/** How many more photos this expense can take. */
export function roomFor(photos: PhotoInfo[] | undefined): number {
  return Math.max(0, MAX_PHOTOS - livePhotos(photos ?? []).length);
}

/** The month is over (in India) once today is in a later month. */
export const monthIsOver = (month: MonthKey, today: string) => today.slice(0, 7) > month;

export interface ScopeStatus {
  scope: ClinicOrShared;
  expenses: Expense[];
  total: number;
  /** Expenses with at least one photo still in storage. */
  withPhotos: number;
  /** Photos still in storage. */
  photoCount: number;
  report?: ReceiptReport;
  /** The PDF no longer matches (an expense or photo was added or removed since). */
  stale: boolean;
  /** Why photos cannot be deleted now, or undefined when they can. */
  deleteBlock?: string;
}

/** One row per clinic for a month: what the PDF would hold and whether photos may be deleted. */
export function scopeStatus(
  month: MonthKey,
  expenses: Expense[],
  photos: PhotoInfo[],
  reports: ReceiptReport[],
  today: string,
): ScopeStatus[] {
  const byExp = photosByExpense(livePhotos(photos));
  return SCOPES.map((scope) => {
    const mine = expenses.filter((e) => e.clinic === scope && e.date.startsWith(month));
    const live = mine.flatMap((e) => byExp.get(e.id) ?? []);
    const report = reports.find((r) => r.month === month && r.scope === scope);
    const stale =
      !!report &&
      !report.photosDeletedAt &&
      (live.length !== report.photoCount ||
        live.some((p) => p.uploadedAt > report.madeAt) ||
        mine.length !== report.expenseCount ||
        mine.some((e) => e.enteredAt > report.madeAt));
    return {
      scope,
      expenses: mine,
      total: mine.reduce((s, e) => s + e.amount, 0),
      withPhotos: mine.filter((e) => (byExp.get(e.id) ?? []).length > 0).length,
      photoCount: live.length,
      report,
      stale,
      deleteBlock: deleteBlock(month, today, live.length, report, stale),
    };
  });
}

function deleteBlock(month: MonthKey, today: string, photos: number, report: ReceiptReport | undefined, stale: boolean) {
  if (photos === 0) return "No photos to delete.";
  if (!monthIsOver(month, today)) return "The month is not over yet.";
  if (!report) return "Make the PDF first.";
  if (report.photosDeletedAt) return "The PDF is final. Photos added after it stay in the app.";
  if (stale) return "Expenses or photos changed after the PDF was made. Make the PDF again.";
  if (!report.downloadedAt) return "Download the PDF and check its layout first.";
  return undefined;
}

/** Text the built-in PDF font can print: plain letters, digits and common signs. Anything else becomes "?". */
export function pdfSafe(s: string): string {
  return s
    .replace(/₹/g, "Rs ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/·/g, "-")
    .replace(/[^\x20-\x7e]+/g, "?");
}

/** "Rs 1,23,456" (Indian grouping, no symbol the PDF font lacks). */
export function rupees(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}Rs ${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/** File name the admin sees when downloading. */
export function reportFileName(month: MonthKey, scope: ClinicOrShared): string {
  const label = scope === "SHARED" ? "Shared" : scope === "SDC1" ? "SDC1-Podanur" : "SDC2-Malumichampatti";
  return `SDC-receipts-${month}-${label}.pdf`;
}
