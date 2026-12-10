"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { addExpensePhotos, removeExpensePhoto, type PhotoFormState } from "@/app/receipts/actions";
import { appendPhotos, PhotoPicker, type PickedPhoto } from "./PhotoPicker";
import { MAX_PHOTOS } from "@/lib/receipts";

export interface RowPhoto {
  id: string;
  url?: string;
}

/**
 * Bill photos on one entry in the list: small pictures (tap to open), and,
 * for whoever may change them, add or remove. Photos already moved into the
 * month PDF show as "in the month PDF".
 */
export function RowPhotos({
  expenseId,
  photos,
  inPdf,
  canEdit,
}: {
  expenseId: string;
  photos: RowPhoto[];
  /** Photos of this entry that were deleted after going into the month PDF. */
  inPdf: number;
  canEdit: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<PickedPhoto[]>([]);
  const [addState, add, adding] = useActionState<PhotoFormState, FormData>(addExpensePhotos, {});
  const [rmState, rm, removing] = useActionState<PhotoFormState, FormData>(removeExpensePhoto, {});
  const [armed, setArmed] = useState<string>();

  useEffect(() => {
    if (addState.ok) setPicked([]);
  }, [addState]);

  const room = MAX_PHOTOS - photos.length;
  const msg = (s: PhotoFormState) => (
    <>
      {s.ok && <p className="ok small-text">✓ {s.ok}</p>}
      {s.error && <p className="err small-text">{s.error}</p>}
    </>
  );

  return (
    <div className="row-photos">
      {photos.length > 0 && (
        <div className="photo-strip small">
          {photos.map((p, i) =>
            p.url ? (
              <a key={p.id} href={p.url} target="_blank" rel="noopener" className="photo-thumb" aria-label={`Open bill photo ${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={`Bill photo ${i + 1}`} loading="lazy" />
              </a>
            ) : (
              <span key={p.id} className="photo-thumb missing">?</span>
            ),
          )}
        </div>
      )}
      {inPdf > 0 && (
        <span className="muted small-text">
          {inPdf} photo{inPdf === 1 ? "" : "s"} in the month PDF
        </span>
      )}
      {photos.length === 0 && inPdf === 0 && !canEdit && <span className="muted small-text">No photo</span>}
      {canEdit && (
        <button type="button" className="link small-text" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Done" : photos.length ? "Change photos" : "+ Add photo"}
        </button>
      )}
      {canEdit && open && (
        <div className="row-photos-edit">
          {photos.map((p, i) => (
            <form
              key={p.id}
              className="photo-remove"
              onSubmit={(e) => {
                e.preventDefault();
                if (armed !== p.id) return setArmed(p.id);
                const fd = new FormData();
                fd.set("photoId", p.id);
                setArmed(undefined);
                startTransition(() => rm(fd));
              }}
            >
              <span>Photo {i + 1}</span>
              <button type="submit" className={armed === p.id ? "danger small" : "secondary small"} disabled={removing}>
                {armed === p.id ? "Tap again to remove" : "Remove"}
              </button>
            </form>
          ))}
          {msg(rmState)}
          {room > 0 && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData();
                fd.set("expenseId", expenseId);
                appendPhotos(fd, picked);
                startTransition(() => add(fd));
              }}
            >
              <PhotoPicker photos={picked} onChange={setPicked} max={room} label={photos.length ? "Add another photo" : "Add a bill photo"} />
              {picked.length > 0 && (
                <button type="submit" className="small" disabled={adding}>
                  {adding ? "Saving…" : `Save ${picked.length} photo${picked.length === 1 ? "" : "s"}`}
                </button>
              )}
            </form>
          )}
          {msg(addState)}
        </div>
      )}
    </div>
  );
}
