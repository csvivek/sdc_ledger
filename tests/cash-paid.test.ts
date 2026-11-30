import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, form, resetStore } from "./helpers";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireAdmin: vi.fn(async () => ADMIN), requireUser: vi.fn(async () => ADMIN), SESSION_COOKIE: "t" }));
vi.mock("@/lib/calc", async (orig) => ({ ...(await orig<typeof import("@/lib/calc")>()), todayInIndia: () => "2026-11-28" }));

const { getStore } = await import("@/lib/data/store");
const { addExpense } = await import("@/app/actions");
const { pettyCashMonth } = await import("@/lib/calc");
const { reconcileMonth } = await import("@/lib/recon");
const { checkTemplate } = await import("@/lib/recurring");
import type { Expense } from "@/lib/types";

beforeEach(resetStore);

const cashExpense = (id: string, date: string, amount: number): Expense => ({
  id, date, amount, category: "Flowers", clinic: "SDC1", paidBy: "CASH", note: "consultant", enteredBy: "t", enteredAt: `${date}T10:00:00Z`,
});

describe("expenses paid in cash (from cash collected)", () => {
  it("can be saved from the Add expense form", async () => {
    const r = await addExpense({}, form({ amount: "2500", category: "Flowers", clinic: "SDC2", paidBy: "CASH", date: "2026-11-20", note: "", inPappyJoe: "NA" }));
    expect(r.error).toBeUndefined();
    const saved = (await getStore().read()).expenses.find((e) => e.amount === 2500 && e.date === "2026-11-20");
    expect(saved).toMatchObject({ paidBy: "CASH", clinic: "SDC2" });
    expect(saved?.pettyCashClinic).toBeUndefined();
  });

  it("still rejects an unknown Paid by", async () => {
    const r = await addExpense({}, form({ amount: "10", category: "Flowers", clinic: "SDC1", paidBy: "CHEQUE", date: "2026-11-20", note: "", inPappyJoe: "NA" }));
    expect(r.error).toBe("Pick how it was paid.");
  });

  it("is taken off cash not yet deposited, and leaves petty cash and bank matching alone", async () => {
    const d = await getStore().read();
    const month = "2026-10";
    const before = reconcileMonth(d, month);
    const pettyBefore = pettyCashMonth(d, "SDC1", month);
    const withCash = { ...d, expenses: [...d.expenses, cashExpense("cash1", "2026-10-15", 3000)] };
    const after = reconcileMonth(withCash, month);

    expect(after.cash.paidOutTotal).toBe(before.cash.paidOutTotal + 3000);
    expect(after.cash.paidOut.map((e) => e.id)).toContain("cash1");
    expect(after.cash.unexplained).toBe(before.cash.unexplained - 3000);
    expect(after.expenses.portalOnly.map((e) => e.id)).not.toContain("cash1");
    expect(pettyCashMonth(withCash, "SDC1", month)).toEqual(pettyBefore);
    // Another month is not touched.
    expect(reconcileMonth(withCash, "2026-09").cash.unexplained).toBe(reconcileMonth(d, "2026-09").cash.unexplained);
  });

  it("is allowed on a recurring expense", () => {
    const opts = { categories: ["Rent"], payees: [], categoryPayeeKind: {}, invoiceCategories: [] } as unknown as Parameters<typeof checkTemplate>[1];
    const t = checkTemplate({ label: "Consultant", category: "Rent", clinic: "SDC1", paidBy: "CASH", amount: "4000", dayOfMonth: "5", note: "" }, opts, []);
    expect(typeof t).toBe("object");
    expect(t).toMatchObject({ paidBy: "CASH", pettyCashClinic: undefined });
  });
});
