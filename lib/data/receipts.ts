// Where bill photos and month-end receipt PDFs are kept.
//
// Supabase version: runs as the logged-in person, so row level security and
// the storage policies decide who may see or change what (admin: everything;
// staff: photos on expenses they entered). Both buckets are private.
// Fake-data version: files in the local data folder, for the prototype.
//
// Until the receipt photos SQL has been run, reads return { ready: false } and
// the app simply shows no photo controls.

import { promises as fs } from "fs";
import os from "os";
import path from "path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "../supabase/server";
import { isSupabaseConfigured } from "../supabase/config";
import { isNotSetUp, notReady, NotSetUpError, ready, type Maybe } from "./optional";
import { newId } from "./extras";
import type { ClinicOrShared, MonthKey } from "../types";
import type { PhotoInfo, ReceiptReport } from "../receipts";

const PHOTOS = "receipt-photos";
const REPORTS = "receipt-reports";

/** The expense already has the most photos allowed. */
export class TooManyPhotosError extends Error {
  constructor() {
    super("TOO_MANY_PHOTOS");
    this.name = "TooManyPhotosError";
  }
}

export interface ReceiptStore {
  /** Photos (kept and already moved into a PDF) of these expenses. */
  photosFor(expenseIds: string[]): Promise<Maybe<PhotoInfo[]>>;
  /** Links the browser can open for each photo id (short-lived). */
  photoUrls(photos: PhotoInfo[]): Promise<Record<string, string>>;
  photoBytes(photo: PhotoInfo): Promise<Uint8Array | undefined>;
  getPhoto(id: string): Promise<PhotoInfo | undefined>;
  addPhoto(expenseId: string, data: Uint8Array, by: string): Promise<PhotoInfo>;
  /** Removes a photo that has not gone into a PDF. */
  removePhoto(photo: PhotoInfo): Promise<void>;

  listReports(month?: MonthKey): Promise<Maybe<ReceiptReport[]>>;
  /** Keeps the PDF, replacing any earlier one for the same month and clinic. */
  saveReport(r: Omit<ReceiptReport, "id" | "filePath" | "madeAt" | "downloadedAt" | "photosDeletedAt" | "photosDeletedBy" | "photosDeletedCount">, pdf: Uint8Array): Promise<ReceiptReport>;
  reportBytes(r: ReceiptReport): Promise<Uint8Array | undefined>;
  markDownloaded(r: ReceiptReport): Promise<void>;
  /** Deletes these photos' files and marks them as kept in the PDF. Returns how many. */
  movePhotosIntoReport(r: ReceiptReport, photos: PhotoInfo[], by: string): Promise<number>;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const toPhoto = (r: Row): PhotoInfo => ({
  id: r.id,
  expenseId: r.expense_id,
  filePath: r.file_path,
  sizeBytes: Number(r.size_bytes ?? 0),
  uploadedBy: r.uploaded_by,
  uploadedAt: r.uploaded_at,
  removedAt: r.removed_at ?? undefined,
  reportId: r.report_id ?? undefined,
});

const toReport = (r: Row): ReceiptReport => ({
  id: r.id,
  month: r.month,
  scope: r.scope,
  filePath: r.file_path,
  sizeBytes: Number(r.size_bytes ?? 0),
  expenseCount: Number(r.expense_count ?? 0),
  photoCount: Number(r.photo_count ?? 0),
  madeBy: r.made_by,
  madeAt: r.made_at,
  downloadedAt: r.downloaded_at ?? undefined,
  photosDeletedAt: r.photos_deleted_at ?? undefined,
  photosDeletedBy: r.photos_deleted_by ?? undefined,
  photosDeletedCount: r.photos_deleted_count ?? undefined,
});

const reportPath = (month: MonthKey, scope: ClinicOrShared) => `${month}/${scope}-${Date.now()}.pdf`;

// ---------------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------------
export class SupabaseReceiptStore implements ReceiptStore {
  constructor(private client: () => Promise<SupabaseClient> = createClient) {}

  async photosFor(expenseIds: string[]) {
    const sb = await this.client();
    if (!expenseIds.length) {
      // Still ask, so the app knows whether the SQL has been run.
      const { error } = await sb.from("expense_photos").select("id").limit(1);
      if (error) {
        if (isNotSetUp(error)) return notReady<PhotoInfo[]>();
        throw new Error(error.message);
      }
      return ready<PhotoInfo[]>([]);
    }
    const out: PhotoInfo[] = [];
    // Keep each request's URL short.
    for (let i = 0; i < expenseIds.length; i += 150) {
      const { data, error } = await sb.from("expense_photos").select("*").in("expense_id", expenseIds.slice(i, i + 150));
      if (error) {
        if (isNotSetUp(error)) return notReady<PhotoInfo[]>();
        throw new Error(error.message);
      }
      out.push(...(data ?? []).map(toPhoto));
    }
    return ready(out);
  }

  async photoUrls(photos: PhotoInfo[]) {
    const live = photos.filter((p) => !p.removedAt);
    if (!live.length) return {};
    const sb = await this.client();
    const { data, error } = await sb.storage.from(PHOTOS).createSignedUrls(live.map((p) => p.filePath), 60 * 60);
    if (error) {
      console.error("photo links failed", error.message);
      return {};
    }
    const byPath = new Map((data ?? []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
    return Object.fromEntries(live.filter((p) => byPath.has(p.filePath)).map((p) => [p.id, byPath.get(p.filePath)!]));
  }

  async photoBytes(photo: PhotoInfo) {
    const sb = await this.client();
    const { data, error } = await sb.storage.from(PHOTOS).download(photo.filePath);
    if (error || !data) return undefined;
    return new Uint8Array(await data.arrayBuffer());
  }

  async getPhoto(id: string) {
    const sb = await this.client();
    const { data, error } = await sb.from("expense_photos").select("*").eq("id", id).maybeSingle();
    if (error || !data) return undefined;
    return toPhoto(data);
  }

  async addPhoto(expenseId: string, data: Uint8Array, by: string) {
    const sb = await this.client();
    const id = crypto.randomUUID();
    const filePath = `${expenseId}/${id}.jpg`;
    // The row first: it checks the limit of 3 and that the expense is theirs.
    const { data: row, error } = await sb
      .from("expense_photos")
      .insert({ id, expense_id: expenseId, file_path: filePath, size_bytes: data.length, uploaded_by: by })
      .select("*")
      .single();
    if (error) {
      if (/TOO_MANY_PHOTOS/.test(error.message)) throw new TooManyPhotosError();
      if (isNotSetUp(error)) throw new NotSetUpError("Bill photos");
      throw new Error(error.message);
    }
    const up = await sb.storage.from(PHOTOS).upload(filePath, data, { contentType: "image/jpeg", upsert: false });
    if (up.error) {
      await sb.from("expense_photos").delete().eq("id", id);
      if (/bucket not found/i.test(up.error.message)) throw new NotSetUpError("Bill photos");
      throw new Error(up.error.message);
    }
    return toPhoto(row);
  }

  async removePhoto(photo: PhotoInfo) {
    const sb = await this.client();
    const { data, error } = await sb.from("expense_photos").delete().eq("id", photo.id).is("removed_at", null).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("Photo not removed (not allowed, or already gone).");
    await sb.storage.from(PHOTOS).remove([photo.filePath]);
  }

  async listReports(month?: MonthKey) {
    const sb = await this.client();
    let q = sb.from("receipt_reports").select("*").order("month", { ascending: false });
    if (month) q = q.eq("month", month);
    const { data, error } = await q;
    if (error) {
      if (isNotSetUp(error)) return notReady<ReceiptReport[]>();
      throw new Error(error.message);
    }
    return ready((data ?? []).map(toReport));
  }

  async saveReport(r: Parameters<ReceiptStore["saveReport"]>[0], pdf: Uint8Array) {
    const sb = await this.client();
    const filePath = reportPath(r.month, r.scope);
    const up = await sb.storage.from(REPORTS).upload(filePath, pdf, { contentType: "application/pdf", upsert: false });
    if (up.error) {
      if (/bucket not found/i.test(up.error.message)) throw new NotSetUpError("Receipt PDFs");
      throw new Error(up.error.message);
    }
    const { data: old } = await sb.from("receipt_reports").select("file_path").eq("month", r.month).eq("scope", r.scope).maybeSingle();
    const { data, error } = await sb
      .from("receipt_reports")
      .upsert(
        {
          month: r.month,
          scope: r.scope,
          file_path: filePath,
          size_bytes: pdf.length,
          expense_count: r.expenseCount,
          photo_count: r.photoCount,
          made_by: r.madeBy,
          made_at: new Date().toISOString(),
          downloaded_at: null,
          photos_deleted_at: null,
          photos_deleted_by: null,
          photos_deleted_count: null,
        },
        { onConflict: "month,scope" },
      )
      .select("*")
      .single();
    if (error) {
      await sb.storage.from(REPORTS).remove([filePath]);
      throw new Error(error.message);
    }
    if (old?.file_path && old.file_path !== filePath) await sb.storage.from(REPORTS).remove([old.file_path]);
    return toReport(data);
  }

  async reportBytes(r: ReceiptReport) {
    const sb = await this.client();
    const { data, error } = await sb.storage.from(REPORTS).download(r.filePath);
    if (error || !data) return undefined;
    return new Uint8Array(await data.arrayBuffer());
  }

  async markDownloaded(r: ReceiptReport) {
    if (r.downloadedAt) return;
    const sb = await this.client();
    await sb.from("receipt_reports").update({ downloaded_at: new Date().toISOString() }).eq("id", r.id).is("downloaded_at", null);
  }

  async movePhotosIntoReport(r: ReceiptReport, photos: PhotoInfo[], by: string) {
    const sb = await this.client();
    const live = photos.filter((p) => !p.removedAt);
    // Files first; removing a file that is already gone is not an error, so this can be run again.
    for (let i = 0; i < live.length; i += 100) {
      const { error } = await sb.storage.from(PHOTOS).remove(live.slice(i, i + 100).map((p) => p.filePath));
      if (error) throw new Error(error.message);
    }
    const now = new Date().toISOString();
    for (let i = 0; i < live.length; i += 150) {
      const { error } = await sb
        .from("expense_photos")
        .update({ removed_at: now, report_id: r.id })
        .in("id", live.slice(i, i + 150).map((p) => p.id));
      if (error) throw new Error(error.message);
    }
    const { error } = await sb
      .from("receipt_reports")
      .update({ photos_deleted_at: now, photos_deleted_by: by, photos_deleted_count: (r.photosDeletedCount ?? 0) + live.length })
      .eq("id", r.id);
    if (error) throw new Error(error.message);
    return live.length;
  }
}

// ---------------------------------------------------------------------------
// Fake data (prototype): files in the local data folder
// ---------------------------------------------------------------------------
const DIR = path.join(process.env.VERCEL ? path.join(os.tmpdir(), "sdc-ledger") : path.join(process.cwd(), "data"), "receipts");
const META = path.join(DIR, "receipts.json");

interface MetaFile {
  photos: PhotoInfo[];
  reports: ReceiptReport[];
}

async function load(): Promise<MetaFile> {
  try {
    return { photos: [], reports: [], ...(JSON.parse(await fs.readFile(META, "utf8")) as Partial<MetaFile>) };
  } catch {
    return { photos: [], reports: [] };
  }
}
async function save(m: MetaFile) {
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(META, JSON.stringify(m, null, 2));
}
const fileOf = (p: string) => path.join(DIR, ...p.split("/").map((s) => s.replace(/[^A-Za-z0-9._-]/g, "_")));

class JsonReceiptStore implements ReceiptStore {
  async photosFor(expenseIds: string[]) {
    const set = new Set(expenseIds);
    return ready((await load()).photos.filter((p) => set.has(p.expenseId)));
  }
  async photoUrls(photos: PhotoInfo[]) {
    return Object.fromEntries(photos.filter((p) => !p.removedAt).map((p) => [p.id, `/receipts/photo/${p.id}`]));
  }
  async photoBytes(photo: PhotoInfo) {
    try {
      return new Uint8Array(await fs.readFile(fileOf(`photos/${photo.filePath}`)));
    } catch {
      return undefined;
    }
  }
  async getPhoto(id: string) {
    return (await load()).photos.find((p) => p.id === id);
  }
  async addPhoto(expenseId: string, data: Uint8Array, by: string) {
    const m = await load();
    if (m.photos.filter((p) => p.expenseId === expenseId && !p.removedAt).length >= 3) throw new TooManyPhotosError();
    const id = newId("ph");
    const p: PhotoInfo = { id, expenseId, filePath: `${expenseId}/${id}.jpg`, sizeBytes: data.length, uploadedBy: by, uploadedAt: new Date().toISOString() };
    const f = fileOf(`photos/${p.filePath}`);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, data);
    m.photos.push(p);
    await save(m);
    return p;
  }
  async removePhoto(photo: PhotoInfo) {
    const m = await load();
    m.photos = m.photos.filter((p) => !(p.id === photo.id && !p.removedAt));
    await save(m);
    await fs.rm(fileOf(`photos/${photo.filePath}`), { force: true });
  }
  async listReports(month?: MonthKey) {
    return ready((await load()).reports.filter((r) => !month || r.month === month));
  }
  async saveReport(r: Parameters<ReceiptStore["saveReport"]>[0], pdf: Uint8Array) {
    const m = await load();
    const filePath = reportPath(r.month, r.scope);
    const f = fileOf(`reports/${filePath}`);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, pdf);
    const old = m.reports.find((x) => x.month === r.month && x.scope === r.scope);
    const next: ReceiptReport = { ...r, id: old?.id ?? newId("rr"), filePath, sizeBytes: pdf.length, madeAt: new Date().toISOString() };
    m.reports = [...m.reports.filter((x) => x !== old), next];
    await save(m);
    if (old) await fs.rm(fileOf(`reports/${old.filePath}`), { force: true });
    return next;
  }
  async reportBytes(r: ReceiptReport) {
    try {
      return new Uint8Array(await fs.readFile(fileOf(`reports/${r.filePath}`)));
    } catch {
      return undefined;
    }
  }
  async markDownloaded(r: ReceiptReport) {
    const m = await load();
    const x = m.reports.find((y) => y.id === r.id);
    if (x && !x.downloadedAt) x.downloadedAt = new Date().toISOString();
    await save(m);
  }
  async movePhotosIntoReport(r: ReceiptReport, photos: PhotoInfo[], by: string) {
    const m = await load();
    const ids = new Set(photos.filter((p) => !p.removedAt).map((p) => p.id));
    const now = new Date().toISOString();
    for (const p of m.photos)
      if (ids.has(p.id)) {
        await fs.rm(fileOf(`photos/${p.filePath}`), { force: true });
        p.removedAt = now;
        p.reportId = r.id;
      }
    const x = m.reports.find((y) => y.id === r.id);
    if (x) Object.assign(x, { photosDeletedAt: now, photosDeletedBy: by, photosDeletedCount: (x.photosDeletedCount ?? 0) + ids.size });
    await save(m);
    return ids.size;
  }
}

let store: ReceiptStore | undefined;
export function getReceipts(): ReceiptStore {
  store ??= isSupabaseConfigured ? new SupabaseReceiptStore() : new JsonReceiptStore();
  return store;
}
