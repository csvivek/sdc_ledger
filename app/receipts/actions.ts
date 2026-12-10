"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, requireUser } from "@/lib/auth";
import { getStore } from "@/lib/data/store";
import { getReceipts } from "@/lib/data/receipts";
import { readPhotos, savePhotos } from "@/lib/receipt-upload";
import { NotSetUpError } from "@/lib/data/optional";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { noteActivity } from "@/lib/note-activity";
import { buildReceiptsPdf } from "@/lib/receipt-pdf";
import { isMonthKey } from "@/lib/expense-view";
import { todayInIndia } from "@/lib/calc";
import { SCOPES, scopeStatus, type PhotoInfo } from "@/lib/receipts";
import type { ClinicOrShared } from "@/lib/types";

export type PhotoFormState = { ok?: string; error?: string };

/** Add photos to an expense that is already saved (from the entries list). */
export async function addExpensePhotos(_prev: PhotoFormState, fd: FormData): Promise<PhotoFormState> {
  const user = await requireUser();
  const expenseId = String(fd.get("expenseId") ?? "");
  if (!expenseId) return { error: "Pick an expense." };
  const { photos, error } = await readPhotos(fd);
  if (error) return { error };
  if (!photos.length) return { error: "Take or choose a photo first." };
  const r = await savePhotos(user, expenseId, photos);
  revalidatePath("/expenses");
  revalidatePath("/receipts");
  if (r.problem) return r.added ? { ok: `${r.added} photo${r.added === 1 ? "" : "s"} added.`, error: r.problem } : { error: r.problem };
  return { ok: `${r.added} photo${r.added === 1 ? "" : "s"} added.` };
}

/** Remove one photo that has not gone into a month PDF yet. */
export async function removeExpensePhoto(_prev: PhotoFormState, fd: FormData): Promise<PhotoFormState> {
  const user = await requireUser();
  const id = String(fd.get("photoId") ?? "");
  const photo = await getReceipts().getPhoto(id);
  if (!photo) return { error: "That photo is not there any more." };
  if (photo.removedAt) return { error: "This photo is already kept in the month PDF." };
  if (!isSupabaseConfigured && user.role !== "admin") {
    const d = await getStore().read();
    if (!d.expenses.some((e) => e.id === photo.expenseId && e.enteredBy === user.id)) return { error: "You can remove photos only from your own entries." };
  }
  try {
    await getReceipts().removePhoto(photo);
    await noteActivity(user, "delete", "expense_photos", photo.id, { before: { expense_id: photo.expenseId } });
  } catch (err) {
    console.error("removeExpensePhoto failed", err);
    return { error: "Could not remove the photo. Please try again." };
  }
  revalidatePath("/expenses");
  revalidatePath("/receipts");
  return { ok: "Photo removed." };
}

// ---------------------------------------------------------------------------
// Month-end PDF (admin)
// ---------------------------------------------------------------------------

export type ReportFormState = { ok?: string; error?: string };

const pickScope = (s: string): ClinicOrShared | undefined => SCOPES.find((x) => x === s);

/** Everything one clinic's PDF needs, read fresh. */
async function monthScope(month: string, scope: ClinicOrShared) {
  const { expenses } = await getStore().monthExpenses(month, 5000);
  const mine = expenses.filter((e) => e.clinic === scope);
  const photos = await getReceipts().photosFor(mine.map((e) => e.id));
  if (!photos.ready) throw new NotSetUpError("Bill photos");
  return { expenses: mine, photos: photos.value };
}

/** Downloads photos a few at a time. */
async function fetchPhotos(photos: PhotoInfo[]): Promise<{ bytes: Map<string, Uint8Array[]>; missing: number }> {
  const got = new Map<string, Uint8Array>();
  let missing = 0;
  for (let i = 0; i < photos.length; i += 6) {
    const batch = photos.slice(i, i + 6);
    const data = await Promise.all(batch.map((p) => getReceipts().photoBytes(p)));
    batch.forEach((p, n) => (data[n] ? got.set(p.id, data[n]!) : missing++));
  }
  const bytes = new Map<string, Uint8Array[]>();
  for (const p of [...photos].sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt))) {
    const b = got.get(p.id);
    if (!b) continue;
    bytes.set(p.expenseId, [...(bytes.get(p.expenseId) ?? []), b]);
  }
  return { bytes, missing };
}

export async function makeReceiptsPdf(_prev: ReportFormState, fd: FormData): Promise<ReportFormState> {
  const user = await requireAdmin();
  const month = String(fd.get("month") ?? "");
  const scope = pickScope(String(fd.get("scope") ?? ""));
  if (!isMonthKey(month) || !scope) return { error: "Pick a month and clinic." };
  try {
    const { expenses, photos } = await monthScope(month, scope);
    const live = photos.filter((p) => !p.removedAt);
    const old = await getReceipts().listReports(month);
    const prev = old.ready ? old.value.find((r) => r.scope === scope) : undefined;
    // Once its photos are deleted, the PDF is the only record: never replace it.
    if (prev?.photosDeletedAt) return { error: "This PDF is final: its photos were already deleted. Keep the PDF you have." };
    const { bytes, missing } = await fetchPhotos(live);
    if (missing) return { error: `${missing} photo${missing === 1 ? "" : "s"} could not be read, so no PDF was made. Please try again.` };
    const { payees } = await getStore().formOptions();
    const pdf = await buildReceiptsPdf({
      month,
      scope,
      expenses,
      photos: bytes,
      payeeNames: Object.fromEntries(payees.map((p) => [p.id, p.name])),
      madeBy: user.name,
      madeAt: new Date(),
    });
    await getReceipts().saveReport({ month, scope, sizeBytes: pdf.bytes.length, expenseCount: expenses.length, photoCount: pdf.photoCount, madeBy: user.id }, pdf.bytes);
    await noteActivity(user, "add", "receipt_reports", `${month}-${scope}`, { after: { month, scope, photo_count: pdf.photoCount } });
    revalidatePath("/receipts");
    return { ok: `PDF made: ${expenses.length} expenses, ${pdf.photoCount} photos. Download it below.` };
  } catch (err) {
    if (err instanceof NotSetUpError) return { error: "Receipt PDFs are not switched on yet: the receipt photos SQL has not been run." };
    console.error("makeReceiptsPdf failed", err);
    return { error: "Could not make the PDF. Please try again." };
  }
}

/** Deletes a clinic's photos for a month, after the admin has downloaded the PDF and confirms. Never automatic. */
export async function deleteReceiptPhotos(_prev: ReportFormState, fd: FormData): Promise<ReportFormState> {
  const user = await requireAdmin();
  const month = String(fd.get("month") ?? "");
  const scope = pickScope(String(fd.get("scope") ?? ""));
  if (!isMonthKey(month) || !scope) return { error: "Pick a month and clinic." };
  if (fd.get("confirm") !== "on") return { error: "Tick the box to confirm the PDF layout is good." };
  try {
    const { expenses, photos } = await monthScope(month, scope);
    const reports = await getReceipts().listReports(month);
    if (!reports.ready) throw new NotSetUpError("Receipt PDFs");
    const status = scopeStatus(month, expenses, photos, reports.value, todayInIndia()).find((s) => s.scope === scope)!;
    if (status.deleteBlock) return { error: status.deleteBlock };
    const n = await getReceipts().movePhotosIntoReport(status.report!, photos, user.id);
    revalidatePath("/receipts");
    revalidatePath("/expenses");
    return { ok: `${n} photo${n === 1 ? "" : "s"} deleted. The PDF is now the record.` };
  } catch (err) {
    if (err instanceof NotSetUpError) return { error: "Receipt PDFs are not switched on yet." };
    console.error("deleteReceiptPhotos failed", err);
    return { error: "Could not delete the photos. Nothing is lost; please try again." };
  }
}
