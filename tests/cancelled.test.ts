import { describe, expect, it } from "vitest";
import { findCancelled, livePj, cancelledPj } from "@/lib/cancelled";
import { reconcileMonth } from "@/lib/recon";
import { pappyJoeMonths } from "@/lib/calc";
import { collectGaps } from "@/lib/gaps";
import type { LedgerData, PayMode, PjReceipt } from "@/lib/types";

let n = 0;
function rec(x: Partial<PjReceipt> & { amount: number; invoiceNo: string }): PjReceipt {
  n += 1;
  return {
    id: `r${n}`,
    clinic: "SDC1",
    date: "2026-03-21",
    patientName: "GRACE G",
    patientId: "SDCCP2809",
    receiptNo: `${5900 + n}`,
    invoiceTotal: 0,
    mode: "UPI" as PayMode,
    paymentInfo: "UPI PAYMENT",
    receiptBy: "Front desk",
    ...x,
  };
}

/** A ledger that holds nothing but these PappyJoe lines. */
const data = (receipts: PjReceipt[]): LedgerData => ({
  users: [],
  categories: [],
  categoryPayeeKind: {},
  invoiceCategories: [],
  payees: [],
  expenses: [],
  pettyCashTransfers: [],
  pettyCashOpening: { SDC1: 0, SDC2: 0 },
  pappyJoe: [],
  bankDeposits: [],
  reconReasons: [],
  cardPayments: [],
  bankTxns: [],
  bankRules: [],
  pjReceipts: receipts,
  reconNotes: [],
  gapReasons: [],
  gapAnswers: [],
  gapRules: [],
  pettyCounts: [],
  pettyCountReasons: [],
});

describe("spotting cancelled PappyJoe entries", () => {
  it("cancels a wrong entry against its negative line, and keeps the corrected one", () => {
    // Vivek's case: saved as UPI, cancelled, entered again as cash.
    const wrong = rec({ amount: 1000, invoiceNo: "6101" });
    const reversal = rec({ amount: -1000, invoiceNo: "6101" });
    const right = rec({ amount: 1000, invoiceNo: "6101", mode: "CASH", paymentInfo: "cash" });
    const { ids, groups } = findCancelled([wrong, reversal, right]);
    expect([...ids].sort()).toEqual([reversal.id, wrong.id].sort());
    expect(groups).toHaveLength(1);
    expect(groups[0].how).toBe("pair");
    expect(groups[0].amount).toBe(1000);
  });

  it("cancels a whole invoice whose lines add up to zero (+500, -250, -250)", () => {
    const rows = [
      rec({ amount: 500, invoiceNo: "5804", mode: "CASH", paymentInfo: "cash" }),
      rec({ amount: -250, invoiceNo: "5804", mode: "CASH", paymentInfo: "cash" }),
      rec({ amount: -250, invoiceNo: "5804", mode: "CASH", paymentInfo: "cash" }),
    ];
    const { ids, groups } = findCancelled(rows);
    expect(ids.size).toBe(3);
    expect(groups[0].how).toBe("net-zero");
  });

  it("leaves a negative line with nothing to cancel alone", () => {
    const rows = [rec({ amount: 2000, invoiceNo: "7001" }), rec({ amount: -300, invoiceNo: "7001" })];
    expect(findCancelled(rows).ids.size).toBe(0);
  });

  it("does not pair lines of different invoices or different clinics", () => {
    const rows = [
      rec({ amount: 700, invoiceNo: "8001" }),
      rec({ amount: -700, invoiceNo: "8002" }),
      rec({ amount: 700, invoiceNo: "8003", clinic: "SDC2" }),
      rec({ amount: -700, invoiceNo: "8003", clinic: "SDC1" }),
    ];
    expect(findCancelled(rows).ids.size).toBe(0);
  });

  it("prefers the entry of the same payment type when two could be cancelled", () => {
    const upi = rec({ amount: 900, invoiceNo: "9001" });
    const cash = rec({ amount: 900, invoiceNo: "9001", mode: "CASH", paymentInfo: "cash" });
    const reversal = rec({ amount: -900, invoiceNo: "9001", mode: "CASH", paymentInfo: "cash" });
    const { ids } = findCancelled([upi, cash, reversal]);
    expect(ids.has(cash.id)).toBe(true);
    expect(ids.has(upi.id)).toBe(false);
  });
});

describe("cancelled entries are left out of the books", () => {
  const wrong = rec({ amount: 1000, invoiceNo: "6101", date: "2026-03-21" });
  const reversal = rec({ amount: -1000, invoiceNo: "6101", date: "2026-03-21" });
  const right = rec({ amount: 1000, invoiceNo: "6101", date: "2026-03-21", mode: "CASH", paymentInfo: "cash" });
  const d = data([wrong, reversal, right]);

  it("counts the corrected payment once, in the right mode", () => {
    expect(livePj(d).map((r) => r.id)).toEqual([right.id]);
    expect(pappyJoeMonths(d)).toEqual([{ month: "2026-03", clinic: "SDC1", cash: 1000, upi: 0, card: 0 }]);
  });

  it("keeps the cancelled lines out of UPI matching, the totals and the negative-line list", () => {
    const r = reconcileMonth(d, "2026-03");
    expect(r.upi.pjTotal).toBe(0);
    expect(r.upi.pjOnly).toEqual([]);
    expect(r.cash.pjTotal).toBe(1000);
    expect(r.reversals).toEqual([]);
    expect(collectGaps(d, r).filter((g) => g.type === "PJ_NEGATIVE")).toEqual([]);
  });

  it("still shows what was cancelled, for checking", () => {
    expect(cancelledPj(d).groups).toHaveLength(1);
    expect(reconcileMonth(d, "2026-03").cancelled).toHaveLength(1);
    expect(reconcileMonth(d, "2026-04").cancelled).toHaveLength(0);
  });

  it("an unpaired negative line is still asked about", () => {
    const only = rec({ amount: -450, invoiceNo: "7777", date: "2026-03-10" });
    const r = reconcileMonth(data([only]), "2026-03");
    expect(r.reversals.map((x) => x.amount)).toEqual([-450]);
    expect(r.cancelled).toEqual([]);
  });
});
