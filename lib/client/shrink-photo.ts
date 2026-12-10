// Runs in the browser: turns a phone camera photo (often 3-6 MB) into a JPEG
// of about 200 KB that is still easy to read, before it is sent.

import { MAX_PHOTO_BYTES, TARGET_PHOTO_BYTES } from "../receipts";

async function decode(file: Blob): Promise<{ img: CanvasImageSource; w: number; h: number; done: () => void }> {
  try {
    // Turns the picture the right way up from the camera's own note.
    const b = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { img: b, w: b.width, h: b.height, done: () => b.close() };
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    await img.decode();
    return { img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  }
}

const toJpeg = (c: HTMLCanvasElement, q: number) =>
  new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("toBlob failed"))), "image/jpeg", q));

/** Returns a JPEG under about TARGET_PHOTO_BYTES (never over MAX_PHOTO_BYTES). Throws if the file is not a picture. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const { img, w, h, done } = await decode(file);
  try {
    const canvas = document.createElement("canvas");
    let best: Blob | undefined;
    // Long side 1600 px keeps small print readable; go smaller only if needed.
    for (const longSide of [1600, 1400, 1200, 1000]) {
      const s = Math.min(1, longSide / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * s));
      canvas.height = Math.max(1, Math.round(h * s));
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const q of [0.78, 0.68, 0.58, 0.5]) {
        const b = await toJpeg(canvas, q);
        if (!best || b.size < best.size) best = b;
        if (b.size <= TARGET_PHOTO_BYTES) return b;
      }
    }
    if (best && best.size <= MAX_PHOTO_BYTES) return best;
    throw new Error("Photo still too big");
  } finally {
    done();
  }
}
