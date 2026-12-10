"use client";

import { useActionState } from "react";
import { editExpenseDetails, type ExpenseEditState } from "@/app/actions";
import type { Expense } from "@/lib/types";

/**
 * Admin, or the person who entered it: correct an entry's date, amount, invoice number or note, for
 * example to the date printed on its bill. Type it in by looking at the bill
 * photo; the app does not read the photo itself.
 */
export function ExpenseEditForm({ expense, today, hasPhoto }: { expense: Expense; today: string; hasPhoto: boolean }) {
  const [state, action, pending] = useActionState<ExpenseEditState, FormData>(editExpenseDetails, {});
  return (
    <details className="change-cat edit-expense">
      <summary>Edit date, amount…</summary>
      <form action={action}>
        <input type="hidden" name="id" value={expense.id} />
        {hasPhoto && <p className="muted small-text">Open the bill photo and type the date printed on it.</p>}
        <label htmlFor={`d-${expense.id}`}>Date on the bill</label>
        <input id={`d-${expense.id}`} name="date" type="date" required max={today} defaultValue={expense.date} />
        <label htmlFor={`a-${expense.id}`}>Amount</label>
        <input id={`a-${expense.id}`} name="amount" type="number" inputMode="decimal" min="1" step="0.01" required defaultValue={expense.amount} />
        <label htmlFor={`i-${expense.id}`}>Invoice number</label>
        <input id={`i-${expense.id}`} name="invoiceNo" type="text" maxLength={60} autoComplete="off" defaultValue={expense.invoiceNo ?? ""} />
        <label htmlFor={`n-${expense.id}`}>Note</label>
        <input id={`n-${expense.id}`} name="note" type="text" maxLength={500} autoComplete="off" defaultValue={expense.note} />
        <button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
      </form>
      {state.error && <p className="err">{state.error}</p>}
      {state.ok && <p className="ok">✓ {state.ok}</p>}
    </details>
  );
}
