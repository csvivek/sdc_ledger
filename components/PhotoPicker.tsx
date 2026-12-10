"use client";

import { useEffect, useRef, useState } from "react";
import { shrinkPhoto } from "@/lib/client/shrink-photo";
import { MAX_PHOTOS } from "@/lib/receipts";

export interface PickedPhoto {
  key: string;
  blob: Blob;
  url: string;
}

/**
 * Bill photos for one expense (optional). The phone shrinks each photo to about
 * 200 KB before it is sent. "Take photo" opens the camera; "From gallery" picks
 * a photo already on the phone.
 */
export function PhotoPicker({
  photos,
  onChange,
  max = MAX_PHOTOS,
  label = "Bill photo (optional)",
}: {
  photos: PickedPhoto[];
  onChange: (next: PickedPhoto[]) => void;
  max?: number;
  label?: string;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const latest = useRef(photos);
  latest.current = photos;

  // Free the previews when the form is done with them.
  useEffect(() => () => latest.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setErr("");
    const room = max - photos.length;
    const list = Array.from(files).slice(0, room);
    if (files.length > room) setErr(`Only ${max} photos per expense; the extra ones were left out.`);
    setBusy(true);
    const added: PickedPhoto[] = [];
    for (const f of list) {
      try {
        const blob = await shrinkPhoto(f);
        added.push({ key: `${Date.now()}-${Math.random()}`, blob, url: URL.createObjectURL(blob) });
      } catch {
        setErr("That photo could not be read. Please take it again.");
      }
    }
    setBusy(false);
    onChange([...latest.current, ...added]);
  }

  function remove(key: string) {
    const p = photos.find((x) => x.key === key);
    if (p) URL.revokeObjectURL(p.url);
    onChange(photos.filter((x) => x.key !== key));
  }

  const full = photos.length >= max;
  return (
    <fieldset className="field photo-picker">
      <legend>{label}</legend>
      {photos.length > 0 && (
        <div className="photo-strip">
          {photos.map((p, i) => (
            <div key={p.key} className="photo-thumb">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`Bill photo ${i + 1}`} />
              <button type="button" className="photo-x" aria-label={`Remove photo ${i + 1}`} onClick={() => remove(p.key)}>
                ×
              </button>
              <span className="photo-size">{Math.round(p.blob.size / 1024)} KB</span>
            </div>
          ))}
        </div>
      )}
      {!full && (
        <div className="photo-buttons">
          <button type="button" className="secondary" disabled={busy} onClick={() => camera.current?.click()}>
            📷 {photos.length ? "Another photo" : "Take photo"}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => gallery.current?.click()}>
            🖼 From gallery
          </button>
        </div>
      )}
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={gallery}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = "";
        }}
      />
      {busy && <p className="muted small-text">Making the photo smaller…</p>}
      {full && <p className="muted small-text">{max} photos is the most for one expense.</p>}
      {err && <p className="err">{err}</p>}
    </fieldset>
  );
}

/** Adds the photos to a form's data as "photo" files. */
export function appendPhotos(fd: FormData, photos: PickedPhoto[]) {
  fd.delete("photo");
  photos.forEach((p, i) => fd.append("photo", new File([p.blob], `bill-${i + 1}.jpg`, { type: "image/jpeg" })));
}
