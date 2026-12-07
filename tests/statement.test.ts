import { describe, expect, it } from "vitest";
import { capexProject, coversMonth, monthRange, payeeFromNarration, statement } from "@/lib/statement";
import type { BankTxn, LedgerData, PjReceipt } from "@/lib/types";

let n = 0;
const bank = (date: string, narration: string, withdrawal: number, category: string, clinic: BankTxn["clinic"]): BankTxn => ({
  id: `b${++n}`,
  date,
  narration,
  refNo: "",
  valueDate: date,
  withdrawal,
  deposit: 0,
  balance: 0,
  kind: "EXPENSE",
  category,
  clinic,
  fingerprint: `f${n}`,
});
const receipt = (date: string, clinic: "SDC1" | "SDC2", amount: number, mode: PjReceipt["mode"]): PjReceipt => ({
  id: `r${++n}`,
  clinic,
  date,
  patientName: "P",
  patientId: `P${n}`,
  receiptNo: `${n}`,
  invoiceNo: `${n}`,
  invoiceTotal: amount,
  amount,
  mode,
  paymentInfo: "",
  receiptBy: "",
});

const neft = (name: string, note: string) => `NEFT DR-SBIN0015017-${name}-NETBANK, MUM-HDFCH0000000000-${note}`;

function data(): LedgerData {
  return {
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
    bankRules: [],
    reconNotes: [],
    gapReasons: [],
    gapAnswers: [],
    gapRules: [],
    pettyCounts: [],
    pettyCountReasons: [],
    pjReceipts: [
      receipt("2026-01-05", "SDC1", 100000, "CASH"),
      receipt("2026-01-06", "SDC1", 50000, "UPI"),
      receipt("2026-01-07", "SDC2", 30000, "UPI"),
      receipt("2026-02-07", "SDC2", 20000, "CARD"),
    ],
    bankTxns: [
      // Salaries: Anitha is tagged SDC2 twice and SHARED once, Shajitha SDC1; the doctor and a bonus are shared.
      bank("2026-01-02", neft("ANITHA", "SAL"), 4500, "Salary", "SDC2"),
      bank("2026-02-02", neft("ANITHA", "SAL"), 4500, "Salary", "SDC2"),
      bank("2026-02-03", neft("ANITHA", "SDC SAL"), 4500, "Salary", "SHARED"),
      bank("2026-01-02", neft("SHAJITHA", "SAL"), 27000, "Salary", "SDC1"),
      bank("2026-01-04", "50200018147135-TPT-SAL-HEMA P", 50000, "Salary", "SHARED"),
      bank("2026-02-03", "50200018147135-TPT-STAFF DIWALI B0NUS-HEMA P", 16000, "Salary", "SHARED"),
      // Rent: two landlords; the January "DECEMBER RENT" payment is last year's.
      bank("2026-01-14", neft("RAMVIJAYAKUMAR", "RENT"), 30000, "Rent", "SDC1"),
      bank("2026-01-25", "00311000215865-TPT-DECEMBER RENT SDC1-RAM VIJAYAKUMAR", 30000, "Rent", "SDC1"),
      bank("2026-01-14", neft("PANNEERSELVI R", "RENT"), 30000, "Rent", "SDC2"),
      // Running costs, one tagged and one shared.
      bank("2026-01-10", neft("VIJAYAN J", "SDC1 CHAIR"), 2600, "Dental chair service", "SDC1"),
      bank("2026-01-11", "50200120957992-TPT-KIT-GENESIS SCIENTIFIC", 10000, "Dental materials", "SHARED"),
      // CAPEX before its category is moved, and after.
      bank("2026-01-12", neft("MS BUILDERS", "ROUNDANA WORK"), 100000, "Marketing", "SHARED"),
      bank("2026-02-12", "00311000215865-TPT-WATERMAN-RAM VIJAYAKUMAR", 1000, "Marketing", "SHARED"),
      bank("2026-02-13", neft("MS BUILDERS", "WALL"), 5000, "Capital works", "SHARED"),
      // Not in range.
      bank("2026-03-01", neft("ANITHA", "SAL"), 4500, "Salary", "SDC2"),
      { ...bank("2026-01-20", neft("SOMEONE", "?"), 999, "Miscellaneous", undefined), kind: "UNKNOWN_OUT", category: undefined },
    ],
  };
}

describe("reading bank text", () => {
  it("finds who was paid", () => {
    expect(payeeFromNarration(neft("AHALYA R", "SAL"))).toBe("AHALYA R");
    expect(payeeFromNarration("50200018147135-TPT-SDC SAL-HEMA P")).toBe("HEMA P");
    expect(payeeFromNarration("HGAKP0BB630649181163-TNPDCL-BILLPAY-50200026202917")).toBe("TNPDCL");
  });
  it("spots ROUNDANA CAPEX before and after the category is moved", () => {
    expect(capexProject("Marketing", "NEFT-ROUNDANA WORK")).toBe("ROUNDANA");
    expect(capexProject("Marketing", "TPT-WATERMAN-RAM")).toBe("ROUNDANA");
    expect(capexProject("Capital works", "NEFT-WALL")).toBe("Capital works");
    expect(capexProject("Marketing", "DEWEEDING GARDEN")).toBeUndefined();
  });
  it("dates a late December rent to December", () => {
    expect(coversMonth("Rent", "2026-01-25", "DECEMBER RENT SDC1")).toBe("2025-12");
    expect(coversMonth("Rent", "2026-02-25", "DECEMBER RENT SDC1")).toBe("2026-02");
    expect(coversMonth("Salary", "2026-01-25", "DECEMBER RENT")).toBe("2026-01");
  });
  it("lists the months of a range", () => {
    expect(monthRange("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });
});

describe("statement", () => {
  const s = statement(data(), "2026-01", "2026-02");

  it("adds up income by clinic and way of payment", () => {
    expect(s.income.total).toEqual({ SDC1: 150000, SDC2: 50000, ALL: 200000 });
    expect(s.income.cash.SDC1).toBe(100000);
    expect(s.income.card.SDC2).toBe(20000);
  });

  it("puts staff against their clinic and names them", () => {
    expect(s.staff.money).toEqual({ SDC1: 27000, SDC2: 13500, ALL: 40500 });
    expect(s.staff.people.map((p) => [p.name, p.clinic, p.amount])).toEqual([
      ["Shajitha", "SDC1", 27000],
      ["Anitha", "SDC2", 13500],
    ]);
  });

  it("counts rent per landlord and leaves last year's rent out", () => {
    expect(s.rent.money).toEqual({ SDC1: 30000, SDC2: 30000, ALL: 60000 });
    expect(s.rent.people.map((p) => p.name).sort()).toEqual(["Panneerselvi R", "Ram Vijayakumar"]);
  });

  it("splits shared costs and shows the doctor's pay and the bonus by name", () => {
    // 50,000 + 16,000 + 10,000 shared.
    expect(s.shared.money).toEqual({ SDC1: 38000, SDC2: 38000, ALL: 76000 });
    const names = s.shared.categories.map((c) => c.name);
    expect(names).toContain("Dr Hema (doctor's pay)");
    expect(names).toContain("Dental materials");
    expect(s.shared.categories.find((c) => c.name === "Dental materials")!.items[0].name).toBe("Genesis Scientific");
  });

  it("breaks the clinic's own running costs down by category and payee", () => {
    expect(s.tagged.money).toEqual({ SDC1: 2600, SDC2: 0, ALL: 2600 });
    expect(s.tagged.categories).toHaveLength(1);
    expect(s.tagged.categories[0].items[0]).toMatchObject({ name: "Vijayan J", count: 1 });
  });

  it("keeps CAPEX out of running costs and shows it per project", () => {
    expect(s.capex.money).toEqual({ SDC1: 53000, SDC2: 53000, ALL: 106000 });
    expect(s.capex.projects.map((p) => [p.name, p.money.ALL]).sort()).toEqual([
      ["Capital works", 5000],
      ["ROUNDANA", 101000],
    ]);
    expect(s.opex.ALL).toBe(40500 + 60000 + 2600 + 76000);
  });

  it("works out profit and net so the clinics add up to the total", () => {
    expect(s.profit.ALL).toBe(200000 - s.opex.ALL);
    expect(s.net.ALL).toBe(s.profit.ALL - 106000);
    expect(s.profit.SDC1 + s.profit.SDC2).toBeCloseTo(s.profit.ALL);
    expect(s.net.SDC1 + s.net.SDC2).toBeCloseTo(s.net.ALL);
  });

  it("counts payments still waiting for a category", () => {
    expect(s.unknown).toEqual({ count: 1, total: 999 });
  });

  it("gives a month by month grid that ties to the totals", () => {
    expect(s.monthly.map((m) => m.month)).toEqual(["2026-01", "2026-02"]);
    expect(s.monthly.reduce((a, m) => a + m.opex, 0)).toBe(s.opex.ALL);
    expect(s.monthly.reduce((a, m) => a + m.capex, 0)).toBe(s.capex.money.ALL);
    expect(s.monthly.reduce((a, m) => a + m.net, 0)).toBe(s.net.ALL);
  });

  it("leaves out months outside the range", () => {
    const only = statement(data(), "2026-03", "2026-03");
    expect(only.staff.money.ALL).toBe(4500);
    expect(only.capex.money.ALL).toBe(0);
  });
});
