// The profit and loss statement: income, running costs, CAPEX and the net result,
// per clinic and combined, for any run of months. Pure functions, no I/O.
//
// It follows the same rules as the app's P&L (lib/calc.ts): income is every PappyJoe
// payment line (cancelled pairs left out), costs are portal expenses plus categorised
// bank debits with no portal entry, and petty cash transfers are not costs. Differences:
//
//   * CAPEX (the ROUNDANA works) is taken out of running costs and shown on its own.
//   * Shared costs (Dr Hema's pay, costs tagged "Shared") are split 50/50 between the
//     clinics, like the rest of the app; a shared line shows who it was paid to.
//   * A staff salary or a rent payment counts against the clinic its payee usually works
//     for or rents, not against the "Shared" tag the bank text sometimes ended up with.
//   * A rent payment for last year paid late is dated to the month it covers.

import { monthOf, pappyJoeMonths, SHARED_SPLIT } from "./calc";
import { bankOnlyExpenses } from "./recon";
import type { ClinicId, ClinicOrShared, LedgerData, MonthKey } from "./types";

export const CAPEX_CATEGORY = "Capital works";

export interface Money {
  SDC1: number;
  SDC2: number;
  ALL: number;
}

const zero = (): Money => ({ SDC1: 0, SDC2: 0, ALL: 0 });
const add = (a: Money, b: Money): Money => ({ SDC1: a.SDC1 + b.SDC1, SDC2: a.SDC2 + b.SDC2, ALL: a.ALL + b.ALL });
const sub = (a: Money, b: Money): Money => ({ SDC1: a.SDC1 - b.SDC1, SDC2: a.SDC2 - b.SDC2, ALL: a.ALL - b.ALL });
const clinicMoney = (clinic: ClinicOrShared, amount: number): Money => {
  if (clinic === "SDC1") return { SDC1: amount, SDC2: 0, ALL: amount };
  if (clinic === "SDC2") return { SDC1: 0, SDC2: amount, ALL: amount };
  return { SDC1: amount * SHARED_SPLIT.SDC1, SDC2: amount * SHARED_SPLIT.SDC2, ALL: amount };
};

// ---- Who was paid -------------------------------------------------------

/** The beneficiary in an HDFC narration, e.g. "NEFT DR-SBIN0015017-AHALYA R-NETBANK, MUM-..." gives "AHALYA R". */
export function payeeFromNarration(narration: string): string {
  const neft = /^NEFT DR-[A-Z0-9]+-(.+?)-NETBANK/i.exec(narration);
  if (neft) return neft[1].trim();
  const tpt = /-TPT-.+-([^-]+)$/i.exec(narration);
  if (tpt) return tpt[1].trim();
  const bill = /-BILLPAY-/i.test(narration) ? /-([A-Z]+)-BILLPAY-/i.exec(narration)?.[1] : undefined;
  if (bill) return bill;
  return narration.slice(0, 30).trim();
}

const keyOf = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]/g, "");
const title = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** The doctor's own account; her pay is shown by name and shared between the clinics. */
const DOCTOR_KEY = "HEMAP";

export const DOCTOR_LABEL = "Dr Hema (doctor's pay)";
export const BONUS_LABEL = "Staff Diwali bonus (paid via the doctor's account)";

// ---- Cost lines ---------------------------------------------------------

export interface CostLine {
  id: string;
  date: string;
  /** The month the cost belongs to (a late December rent paid in January belongs to December). */
  month: MonthKey;
  amount: number;
  category: string;
  clinic: ClinicOrShared;
  payee: string;
  note: string;
  capex: boolean;
  /** CAPEX only: the project it belongs to. */
  project?: string;
}

/** Bank text that marks CAPEX before the category has been moved to "Capital works". */
const CAPEX_TEXT = /ROUNDAN|WATERMAN/i;

export function capexProject(category: string, narration: string): string | undefined {
  if (CAPEX_TEXT.test(narration) && (category === "Marketing" || category === CAPEX_CATEGORY)) return "ROUNDANA";
  if (category === CAPEX_CATEGORY) return CAPEX_CATEGORY;
  return undefined;
}

/** Rent paid in January with "DECEMBER RENT" in the text covers December of the year before. */
export function coversMonth(category: string, date: string, narration: string): MonthKey {
  if (category === "Rent" && date.slice(5, 7) === "01" && /DECEMBER RENT/i.test(narration)) {
    return `${Number(date.slice(0, 4)) - 1}-12`;
  }
  return monthOf(date);
}

function rawLines(d: LedgerData): CostLine[] {
  const payeeName = new Map(d.payees.map((p) => [p.id, p.name]));
  const portal = d.expenses.map((e) => ({
    id: e.id,
    date: e.date,
    month: monthOf(e.date),
    amount: e.amount,
    category: e.category,
    clinic: e.clinic,
    payee: (e.payeeId && payeeName.get(e.payeeId)) || "",
    note: e.note,
    capex: false as boolean,
    project: undefined as string | undefined,
  }));
  const bank = bankOnlyExpenses(d).map((t) => {
    const category = t.category ?? "Miscellaneous";
    const project = capexProject(category, t.narration);
    return {
      id: t.id,
      date: t.date,
      month: coversMonth(category, t.date, t.narration),
      amount: t.withdrawal,
      category: project && project !== CAPEX_CATEGORY ? CAPEX_CATEGORY : category,
      clinic: (t.clinic ?? "SHARED") as ClinicOrShared,
      payee: payeeFromNarration(t.narration),
      note: /B[O0]NUS/i.test(t.narration) ? "bonus" : "",
      capex: Boolean(project),
      project,
    };
  });
  return [...portal, ...bank];
}

/** The clinic each Salary or Rent payee usually belongs to, from how their payments were tagged. */
export function homeClinics(lines: CostLine[]): Map<string, ClinicId> {
  const counts = new Map<string, { SDC1: number; SDC2: number }>();
  for (const l of lines) {
    if ((l.category !== "Salary" && l.category !== "Rent") || (l.clinic !== "SDC1" && l.clinic !== "SDC2") || !l.payee) continue;
    const k = keyOf(l.payee);
    const c = counts.get(k) ?? { SDC1: 0, SDC2: 0 };
    c[l.clinic]++;
    counts.set(k, c);
  }
  const out = new Map<string, ClinicId>();
  for (const [k, c] of counts) if (c.SDC1 !== c.SDC2) out.set(k, c.SDC1 > c.SDC2 ? "SDC1" : "SDC2");
  return out;
}

/** The same person can appear as "RAMVIJAYAKUMAR" and "RAM VIJAYAKUMAR"; use the spelling with the most spaces for all. */
function unifyNames(lines: CostLine[]): CostLine[] {
  const best = new Map<string, string>();
  for (const l of lines) {
    const k = keyOf(l.payee);
    if (!k) continue;
    const cur = best.get(k);
    if (!cur || l.payee.split(" ").length > cur.split(" ").length) best.set(k, l.payee);
  }
  return lines.map((l) => (best.has(keyOf(l.payee)) ? { ...l, payee: best.get(keyOf(l.payee))! } : l));
}

export function costLines(d: LedgerData): CostLine[] {
  const lines = unifyNames(rawLines(d));
  const home = homeClinics(lines);
  return lines.map((l) => {
    if (l.category !== "Salary" && l.category !== "Rent") return l;
    const k = keyOf(l.payee);
    if (k === DOCTOR_KEY) return { ...l, clinic: "SHARED" as const };
    if (!k) return l;
    const h = home.get(k);
    return h ? { ...l, clinic: h } : l;
  });
}

// ---- The statement ------------------------------------------------------

export interface PersonLine {
  name: string;
  clinic: ClinicOrShared;
  amount: number;
}

export interface Breakdown {
  name: string;
  money: Money;
  count: number;
  /** The payees (or items) behind it. */
  items: { name: string; money: Money; count: number }[];
}

export interface MonthRow {
  month: MonthKey;
  income: number;
  salaries: number;
  rent: number;
  other: number;
  opex: number;
  profit: number;
  capex: number;
  net: number;
}

export interface Statement {
  from: MonthKey;
  to: MonthKey;
  months: MonthKey[];
  income: { cash: Money; upi: Money; card: Money; total: Money };
  /** Staff paid to the clinic they work for. */
  staff: { money: Money; people: PersonLine[] };
  rent: { money: Money; people: PersonLine[] };
  /** Running costs that are tagged to one clinic, by category. */
  tagged: { money: Money; categories: Breakdown[] };
  /** Shared running costs (the doctor's pay, shared categories), split between the clinics. */
  shared: { money: Money; categories: Breakdown[] };
  opex: Money;
  profit: Money;
  capex: { money: Money; projects: Breakdown[] };
  net: Money;
  /** Bank payments in the period still waiting for a category. */
  unknown: { count: number; total: number };
  monthly: MonthRow[];
}

export function monthRange(from: MonthKey, to: MonthKey): MonthKey[] {
  const out: MonthKey[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

function breakdown(lines: CostLine[], by: (l: CostLine) => string, item: (l: CostLine) => string): Breakdown[] {
  const groups = new Map<string, { money: Money; count: number; items: Map<string, { money: Money; count: number }> }>();
  for (const l of lines) {
    const g = groups.get(by(l)) ?? { money: zero(), count: 0, items: new Map() };
    const m = clinicMoney(l.clinic, l.amount);
    g.money = add(g.money, m);
    g.count++;
    const it = g.items.get(item(l)) ?? { money: zero(), count: 0 };
    it.money = add(it.money, m);
    it.count++;
    g.items.set(item(l), it);
    groups.set(by(l), g);
  }
  return [...groups.entries()]
    .map(([name, g]) => ({
      name,
      money: g.money,
      count: g.count,
      items: [...g.items.entries()].map(([n, v]) => ({ name: n, ...v })).sort((a, b) => b.money.ALL - a.money.ALL),
    }))
    .sort((a, b) => b.money.ALL - a.money.ALL);
}

const payeeOf = (l: CostLine) => (l.payee ? title(l.payee) : "No payee recorded");

function people(lines: CostLine[]): PersonLine[] {
  const m = new Map<string, PersonLine>();
  for (const l of lines) {
    const k = `${l.clinic}|${keyOf(l.payee) || l.payee}`;
    const p = m.get(k) ?? { name: title(l.payee || "No payee recorded"), clinic: l.clinic, amount: 0 };
    p.amount += l.amount;
    m.set(k, p);
  }
  return [...m.values()].sort((a, b) => b.amount - a.amount);
}

const sumMoney = (lines: CostLine[]) => lines.reduce((s, l) => add(s, clinicMoney(l.clinic, l.amount)), zero());

export function statement(d: LedgerData, from: MonthKey, to: MonthKey): Statement {
  const months = monthRange(from, to);
  const inRange = new Set(months);
  const lines = costLines(d).filter((l) => inRange.has(l.month));
  const running = lines.filter((l) => !l.capex);
  const capexLines = lines.filter((l) => l.capex);

  // Income, from the same monthly totals the P&L uses.
  const pj = pappyJoeMonths(d).filter((p) => inRange.has(p.month));
  const incomeOf = (f: (p: (typeof pj)[number]) => number): Money => {
    const m = zero();
    for (const p of pj) {
      m[p.clinic] += f(p);
      m.ALL += f(p);
    }
    return m;
  };
  const income = {
    cash: incomeOf((p) => p.cash),
    upi: incomeOf((p) => p.upi),
    card: incomeOf((p) => p.card),
    total: incomeOf((p) => p.cash + p.upi + p.card),
  };

  const salary = running.filter((l) => l.category === "Salary");
  const staffLines = salary.filter((l) => l.clinic !== "SHARED");
  const rentLines = running.filter((l) => l.category === "Rent");
  const rest = running.filter((l) => l.category !== "Rent" && !(l.category === "Salary" && l.clinic !== "SHARED"));
  const tagged = rest.filter((l) => l.clinic !== "SHARED");
  const shared = rest.filter((l) => l.clinic === "SHARED");

  // Shared salary lines read better by who was paid; other shared costs by category.
  const sharedCategories = [
    ...breakdown(
      shared.filter((l) => l.category === "Salary"),
      (l) => (l.note === "bonus" ? BONUS_LABEL : DOCTOR_LABEL),
      payeeOf,
    ),
    ...breakdown(shared.filter((l) => l.category !== "Salary"), (l) => l.category, payeeOf),
  ].sort((a, b) => b.money.ALL - a.money.ALL);

  const staffMoney = sumMoney(staffLines);
  const rentMoney = sumMoney(rentLines);
  const taggedMoney = sumMoney(tagged);
  const sharedMoney = sumMoney(shared);
  const opex = add(add(staffMoney, rentMoney), add(taggedMoney, sharedMoney));
  const profit = sub(income.total, opex);
  const capexMoney = sumMoney(capexLines);
  const net = sub(profit, capexMoney);

  const unknownTxns = d.bankTxns.filter((t) => t.kind === "UNKNOWN_OUT" && inRange.has(monthOf(t.date)));

  const monthly = months.map((month): MonthRow => {
    const ml = running.filter((l) => l.month === month);
    const sum = (xs: CostLine[]) => xs.reduce((s, l) => s + l.amount, 0);
    const salaries = sum(ml.filter((l) => l.category === "Salary"));
    const rent = sum(ml.filter((l) => l.category === "Rent"));
    const other = sum(ml.filter((l) => l.category !== "Salary" && l.category !== "Rent"));
    const inc = pj.filter((p) => p.month === month).reduce((s, p) => s + p.cash + p.upi + p.card, 0);
    const capex = sum(capexLines.filter((l) => l.month === month));
    const opexM = salaries + rent + other;
    return { month, income: inc, salaries, rent, other, opex: opexM, profit: inc - opexM, capex, net: inc - opexM - capex };
  });

  return {
    from,
    to,
    months,
    income,
    staff: { money: staffMoney, people: people(staffLines) },
    rent: { money: rentMoney, people: people(rentLines) },
    tagged: { money: taggedMoney, categories: breakdown(tagged, (l) => l.category, payeeOf) },
    shared: { money: sharedMoney, categories: sharedCategories },
    opex,
    profit,
    capex: { money: capexMoney, projects: breakdown(capexLines, (l) => l.project ?? l.category, payeeOf) },
    net,
    unknown: { count: unknownTxns.length, total: unknownTxns.reduce((s, t) => s + t.withdrawal, 0) },
    monthly,
  };
}
