// Reading and keeping bill photos sent with a form. Server only: called from
// server actions after they have checked who is logged in (never exported as
// an action itself, so the browser cannot pass in a user).

import { getStore } from "./data/store";
import { getReceipts, TooManyPhotosError } from "./data/receipts";
import { NotSetUpError } from "./data/optional";
import { isSupabaseConfigured } from "./supabase/config";
import { noteActivity } from "./note-activity";
import { isJpeg, MAX_PHOTO_BYTES, MAX_PHOTOS } from "./receipts";
import type { User } from "./types";

/** Photos sent with a form (field "photo"), checked. At most MAX_PHOTOS. */
export async function readPhotos(fd: FormData): Promise<{ photos: Uint8Array[]; error?: string }> {
  const files = fd.getAll("photo").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f && f.size > 0);
  if (files.length > MAX_PHOTOS) return { photos: [], error: `At most ${MAX_PHOTOS} photos per expense.` };
  const photos: Uint8Array[] = [];
  for (const f of files) {
    if (f.size > MAX_PHOTO_BYTES) return { photos: [], error: "A photo is too big. Take it again." };
    const data = new Uint8Array(await f.arrayBuffer());
    if (!isJpeg(data)) return { photos: [], error: "A photo could not be read. Take it again." };
    photos.push(data);
  }
  return { photos };
}

/**
 * Adds photos to an expense. In fake-data mode the app checks that the expense
 * is theirs; on Supabase the database and storage rules check it.
 * Returns how many were kept and a message about any that were not.
 */
export async function savePhotos(user: User, expenseId: string, photos: Uint8Array[]): Promise<{ added: number; problem?: string }> {
  if (!photos.length) return { added: 0 };
  if (!isSupabaseConfigured && user.role !== "admin") {
    const d = await getStore().read();
    if (!d.expenses.some((e) => e.id === expenseId && e.enteredBy === user.id)) return { added: 0, problem: "You can add photos only to your own entries." };
  }
  let added = 0;
  for (const data of photos) {
    try {
      const p = await getReceipts().addPhoto(expenseId, data, user.id);
      added++;
      await noteActivity(user, "add", "expense_photos", p.id, { after: { expense_id: expenseId, size_bytes: p.sizeBytes } });
    } catch (err) {
      if (err instanceof TooManyPhotosError) return { added, problem: `An expense can have at most ${MAX_PHOTOS} photos.` };
      if (err instanceof NotSetUpError) return { added, problem: "Bill photos are not switched on yet, so the photo was not kept." };
      console.error("savePhotos failed", err);
      return { added, problem: "A photo could not be kept. Add it again from the list below." };
    }
  }
  return { added };
}

