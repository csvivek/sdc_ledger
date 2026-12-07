// Receipts that cancel each other out in PappyJoe.
//
// Vivek (2026-12-07): the staff sometimes save a receipt with the wrong payment
// type (say UPI when the patient paid cash). They cannot edit it, so they cancel
// it with a negative line and enter the payment again correctly. PappyJoe also
// leaves the Invoice Total blank on those lines. So a negative line is almost
// always a correction of an earlier wrong entry, not money given back, and the
// app should ignore both lines of the pair: counting them would show income
// twice over and leave gaps on Reconcile that nobody can explain.
//
// Lines are grouped by clinic and invoice number (by patient when a line has no
// invoice number), and a group with at least one negative line is read like this:
//
//   1. The whole group adds up to zero -> every line in it is cancelled. This
//      covers one invoice fixed more than once, e.g. +500, -250, -250.
//   2. Otherwise each negative line is cancelled against one positive line of
//      the same amount in the group (same payment type preferred), which is the
//      wrong entry it reverses. Whatever is left stands as normal income.
//
// A negative line with nothing to cancel is left alone: it still shows up on
// Reconcile to ask the doctor about, as before.

import type { LedgerData, PjReceipt } from "./types";

/** The fields the pairing needs; works on parsed rows too, before they are stored. */
export interface CancelLine {
  id: string;
  clinic?: string;
  date: string;
  invoiceNo: string;
  patientId: string;
  patientName: string;
  receiptNo: string;
  amount: number;
  mode: string;
}

export interface CancelGroup<T extends CancelLine = PjReceipt> {
  /** Every line of this cancellation: the negative line(s) and the entries they cancel. */
  rows: T[];
  /** What was cancelled, as a positive number. */
  amount: number;
  how: "net-zero" | "pair";
}

export interface CancelResult<T extends CancelLine = PjReceipt> {
  /** Lines to leave out of income, UPI matching and the negative-line list. */
  ids: Set<string>;
  groups: CancelGroup<T>[];
}

const eq = (a: number, b: number) => Math.abs(a - b) < 0.005;

export function findCancelled<T extends CancelLine>(rows: T[]): CancelResult<T> {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const who = r.invoiceNo ? `i:${r.invoiceNo}` : `p:${r.patientId || r.patientName}`;
    const k = `${r.clinic ?? ""}|${who}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }

  const ids = new Set<string>();
  const out: CancelGroup<T>[] = [];
  for (const g of groups.values()) {
    const negatives = g.filter((r) => r.amount < 0);
    const positives = g.filter((r) => r.amount > 0);
    if (!negatives.length || !positives.length) continue;

    if (eq(g.reduce((s, r) => s + r.amount, 0), 0)) {
      g.forEach((r) => ids.add(r.id));
      out.push({ rows: [...g], amount: positives.reduce((s, r) => s + r.amount, 0), how: "net-zero" });
      continue;
    }

    const used = new Set<string>();
    for (const n of [...negatives].sort((a, b) => a.date.localeCompare(b.date) || a.receiptNo.localeCompare(b.receiptNo))) {
      const same = positives.filter((p) => !used.has(p.id) && eq(p.amount, -n.amount));
      const pick = same.find((p) => p.mode === n.mode) ?? same[0];
      if (!pick) continue;
      used.add(pick.id);
      ids.add(pick.id);
      ids.add(n.id);
      out.push({ rows: [pick, n], amount: pick.amount, how: "pair" });
    }
  }
  return { ids, groups: out };
}

const cache = new WeakMap<LedgerData, { live: PjReceipt[]; cancelled: CancelResult }>();

function view(d: LedgerData) {
  const hit = cache.get(d);
  if (hit) return hit;
  const cancelled = findCancelled(d.pjReceipts);
  const v = { live: d.pjReceipts.filter((r) => !cancelled.ids.has(r.id)), cancelled };
  cache.set(d, v);
  return v;
}

/** The PappyJoe lines that count: everything except cancelled entries and their reversals. */
export function livePj(d: LedgerData): PjReceipt[] {
  return view(d).live;
}

/** The cancelled lines, grouped, for showing what was left out. */
export function cancelledPj(d: LedgerData): CancelResult {
  return view(d).cancelled;
}
