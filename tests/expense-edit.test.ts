import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, form, resetStore } from "./helpers";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
let who: { id: string; name: string; role: "admin" | "staff" } = ADMIN;
vi.mock("@/lib/auth", () => ({ requireAdmin: vi.fn(async () => who), requireUser: vi.fn(async () => who), SESSION_COOKIE: "t" }));
const closed = new Set<string>();
vi.mock("@/lib/closed-months", () => ({
  closedMonths: async () => closed,
  closedError: async (date: string) => (closed.has(date.slice(0, 7)) ? `${date.slice(0, 7)} is closed.` : undefined),
}));

const { getStore } = await import("@/lib/data/store");
const { editExpenseDetails } = await import("@/app/actions");

beforeEach(async () => {
  await resetStore();
  closed.clear();
  who = ADMIN;
});

const first = async () => (await getStore().read()).expenses[0];

describe("editExpenseDetails", () => {
  it("corrects the date (and moves the entry to that month), amount, invoice and note", async () => {
    const e = await first();
    const res = await editExpenseDetails({}, form({ id: e.id, date: "2026-10-05", amount: "1234", invoiceNo: "INV-9", note: "date from the bill" }));
    expect(res.error).toBeUndefined();
    const after = (await getStore().read()).expenses.find((x) => x.id === e.id)!;
    expect(after).toMatchObject({ date: "2026-10-05", amount: 1234, invoiceNo: "INV-9", note: "date from the bill", category: e.category, clinic: e.clinic });
    if (e.date.slice(0, 7) !== "2026-10") expect(res.ok).toMatch(/now counts in Oct 2026/);
  });

  it("refuses bad input and future dates", async () => {
    const e = await first();
    expect((await editExpenseDetails({}, form({ id: e.id, date: "", amount: "10", note: "" }))).error).toMatch(/Pick a date/);
    expect((await editExpenseDetails({}, form({ id: e.id, date: "2999-01-01", amount: "10", note: "" }))).error).toMatch(/future/);
    expect((await editExpenseDetails({}, form({ id: e.id, date: "2026-10-05", amount: "0", note: "" }))).error).toMatch(/above zero/);
    expect((await editExpenseDetails({}, form({ id: "nope", date: "2026-10-05", amount: "10", note: "" }))).error).toMatch(/not found/);
  });

  it("refuses to move an entry out of, or into, a closed month", async () => {
    const e = await first();
    closed.add(e.date.slice(0, 7));
    expect((await editExpenseDetails({}, form({ id: e.id, date: "2026-10-05", amount: "10", note: "" }))).error).toMatch(/closed/);
    closed.clear();
    closed.add("2026-10");
    expect((await editExpenseDetails({}, form({ id: e.id, date: "2026-10-05", amount: "10", note: "" }))).error).toMatch(/closed/);
    expect((await first()).date).toBe(e.date);
  });

  it("lets the staff member who entered it edit it, and nobody else", async () => {
    const e = await first();
    who = { id: "someone_else", name: "Other staff", role: "staff" };
    expect((await editExpenseDetails({}, form({ id: e.id, date: "2026-10-05", amount: "10", invoiceNo: "X", note: "" }))).error).toMatch(/Only the admin or the person who entered/);
    expect((await first()).date).toBe(e.date);
    who = { id: e.enteredBy, name: "Owner", role: "staff" };
    const ok = await editExpenseDetails({}, form({ id: e.id, date: "2026-10-06", amount: "11", invoiceNo: "X", note: "fixed" }));
    expect(ok.error).toBeUndefined();
    expect((await first()).date).toBe("2026-10-06");
  });
});
