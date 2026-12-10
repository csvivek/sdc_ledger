"use client";

import { useActionState, useState } from "react";
import { deleteReceiptPhotos, makeReceiptsPdf, type ReportFormState } from "@/app/receipts/actions";

function Feedback({ s }: { s: ReportFormState }) {
  return (
    <div aria-live="polite">
      {s.ok && <p className="ok">✓ {s.ok}</p>}
      {s.error && <p className="err">{s.error}</p>}
    </div>
  );
}

export function MakePdfForm({ month, scope, again }: { month: string; scope: string; again: boolean }) {
  const [state, action, pending] = useActionState<ReportFormState, FormData>(makeReceiptsPdf, {});
  return (
    <form action={action}>
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="scope" value={scope} />
      <button type="submit" className={again ? "secondary full" : "full"} disabled={pending}>
        {pending ? "Making the PDF…" : again ? "Make the PDF again" : "Make PDF"}
      </button>
      <Feedback s={state} />
    </form>
  );
}

export function DeletePhotosForm({ month, scope, count, label }: { month: string; scope: string; count: number; label: string }) {
  const [state, action, pending] = useActionState<ReportFormState, FormData>(deleteReceiptPhotos, {});
  const [sure, setSure] = useState(false);
  return (
    <form action={action} className="delete-photos">
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="scope" value={scope} />
      <label className="check">
        <input type="checkbox" name="confirm" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I have checked the PDF: the layout is
        good and every photo is clear
      </label>
      <button type="submit" className="danger full" disabled={!sure || pending}>
        {pending ? "Deleting…" : `Delete ${count} photo${count === 1 ? "" : "s"} of ${label}`}
      </button>
      <p className="muted small-text">Only the photos are deleted; this cannot be undone. The PDF is never deleted and stays in the app as the record.</p>
      <Feedback s={state} />
    </form>
  );
}
