import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getStore } from "@/lib/data/store";
import { inr, monthLabel, monthsIn, monthsWithData } from "@/lib/calc";
import { monthRange, statement, type Breakdown, type Money, type PersonLine } from "@/lib/statement";
import { CLINIC_LABEL } from "@/lib/types";
import { PrintButton } from "@/components/PrintButton";

export const dynamic = "force-dynamic";

type Search = { from?: string; to?: string };

const COLS = ["SDC1", "SDC2", "ALL"] as const;
type Col = (typeof COLS)[number];

const valid = (months: string[], m: string | undefined) => (m && months.includes(m) ? m : undefined);

export default async function StatementPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAdmin();
  const d = await getStore().read();
  const params = await searchParams;
  const months = monthsIn(d);
  const withData = monthsWithData(d);
  const latest = withData[withData.length - 1] ?? months[months.length - 1];
  const yearStart = months.find((m) => m.startsWith(latest.slice(0, 4))) ?? months[0];
  let from = valid(months, params.from) ?? yearStart;
  let to = valid(months, params.to) ?? latest;
  if (from > to) [from, to] = [to, from];
  const s = statement(d, from, to);

  const idx = months.indexOf(latest);
  const presets: [string, string, string][] = [
    ["Year to date", yearStart, latest],
    ["Last month", latest, latest],
    ["Last 3 months", months[Math.max(0, idx - 2)], latest],
  ];
  const label = from === to ? monthLabel(from) : `${monthLabel(from)} to ${monthLabel(to)}`;

  return (
    <>
      <h1>Profit and loss statement</h1>
      <p className="muted">
        {label} · {monthRange(from, to).length} month{from === to ? "" : "s"}. Income is PappyJoe. Costs are portal entries plus
        categorised bank payments. ROUNDANA works are CAPEX and sit below the operating profit. Shared costs are split 50/50.
      </p>

      <form className="st-period no-print" method="get">
        <label>
          From
          <select name="from" defaultValue={from}>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </label>
        <label>
          To
          <select name="to" defaultValue={to}>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </label>
        <button type="submit">Show</button>
        <span className="st-presets">
          {presets.map(([name, f, t]) => (
            <Link key={name} href={`/reports/statement?from=${f}&to=${t}`} className={f === from && t === to ? "active" : ""}>{name}</Link>
          ))}
        </span>
        <PrintButton />
      </form>

      {s.unknown.count > 0 && (
        <p className="mock-note">
          <strong>{s.unknown.count} bank payment{s.unknown.count === 1 ? "" : "s"} ({inr(s.unknown.total)}) still need a category</strong> and are
          not in these costs yet. <Link href="/reconciliation">Answer them on Reconcile</Link>
        </p>
      )}

      <div className="card st">
        <div className="st-row st-head">
          <div className="st-label" />
          <div>{CLINIC_LABEL.SDC1}</div>
          <div>{CLINIC_LABEL.SDC2}</div>
          <div>Both clinics</div>
        </div>

        <Accordion label="Income" money={s.income.total} strong>
          <Row label="Cash" money={s.income.cash} sub />
          <Row label="UPI" money={s.income.upi} sub />
          <Row label="Card" money={s.income.card} sub />
        </Accordion>

        <div className="st-group">Operating expenses</div>
        <Row label="Staff salaries" money={s.staff.money} people={s.staff.people} hint="Hover or tap for names" />
        <Row label="Rent" money={s.rent.money} people={s.rent.people} hint="Hover or tap for landlord" />
        <Accordion label="Running costs tagged to the clinic" money={s.tagged.money}>
          <Categories rows={s.tagged.categories} empty="Nothing is tagged to one clinic in this period." />
        </Accordion>
        <Accordion label="Shared costs, split 50/50" money={s.shared.money}>
          <Categories rows={s.shared.categories} empty="No shared costs in this period." />
        </Accordion>
        <Row label="Operating expenses" money={s.opex} strong />

        <Row label="Operating profit" money={s.profit} strong total />

        <Accordion label="CAPEX, split 50/50" money={s.capex.money}>
          <Categories rows={s.capex.projects} empty="No CAPEX in this period." />
        </Accordion>
        <Row label="Net after CAPEX" money={s.net} strong total />
      </div>

      <h2>Month by month, both clinics</h2>
      <div className="table-wrap">
        <table className="num">
          <thead>
            <tr>
              <th>Month</th><th>Income</th><th>Salaries</th><th>Rent</th><th>Other costs</th>
              <th>Operating expenses</th><th>Operating profit</th><th>CAPEX</th><th>Net after CAPEX</th>
            </tr>
          </thead>
          <tbody>
            {s.monthly.map((m) => (
              <tr key={m.month}>
                <td>{monthLabel(m.month)}</td>
                <td>{inr(m.income)}</td><td>{inr(m.salaries)}</td><td>{inr(m.rent)}</td><td>{inr(m.other)}</td>
                <td>{inr(m.opex)}</td><td className={m.profit < 0 ? "neg" : ""}>{inr(m.profit)}</td>
                <td>{m.capex ? inr(m.capex) : "–"}</td><td className={m.net < 0 ? "neg" : ""}>{inr(m.net)}</td>
              </tr>
            ))}
            {s.monthly.length > 1 && (
              <tr className="st-total-row">
                <td>Total</td>
                <td>{inr(sum(s.monthly.map((m) => m.income)))}</td>
                <td>{inr(sum(s.monthly.map((m) => m.salaries)))}</td>
                <td>{inr(sum(s.monthly.map((m) => m.rent)))}</td>
                <td>{inr(sum(s.monthly.map((m) => m.other)))}</td>
                <td>{inr(s.opex.ALL)}</td>
                <td className={s.profit.ALL < 0 ? "neg" : ""}>{inr(s.profit.ALL)}</td>
                <td>{s.capex.money.ALL ? inr(s.capex.money.ALL) : "–"}</td>
                <td className={s.net.ALL < 0 ? "neg" : ""}>{inr(s.net.ALL)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Staff or landlords behind a clinic's figure: shown when the mouse is over it, or the figure is focused. */
function Cell({ value, people, col }: { value: number; people?: PersonLine[]; col: Col }) {
  const who = (people ?? []).filter((p) => col === "ALL" || p.clinic === col);
  const text = value ? inr(value) : "–";
  const cls = value < 0 ? "st-val neg" : "st-val";
  if (!who.length) return <div className={cls}>{text}</div>;
  return (
    <div className={`${cls} tip`} tabIndex={0}>
      <span className="tip-target">{text}</span>
      <span className="tip-box" role="tooltip">
        {who.map((p) => (
          <span key={`${p.clinic}${p.name}`} className="tip-line">
            <span>{p.name}</span>
            <span>{inr(p.amount)}</span>
          </span>
        ))}
      </span>
    </div>
  );
}

function Row({ label, money, strong, total, sub, people, hint }: { label: string; money: Money; strong?: boolean; total?: boolean; sub?: boolean; people?: PersonLine[]; hint?: string }) {
  return (
    <div className={`st-row${strong ? " strong" : ""}${total ? " total" : ""}${sub ? " sub" : ""}`}>
      <div className="st-label">
        {label}
        {hint && <span className="st-hint"> · {hint}</span>}
      </div>
      {COLS.map((c) => <Cell key={c} value={money[c]} people={people} col={c} />)}
    </div>
  );
}

function Accordion({ label, money, strong, children }: { label: string; money: Money; strong?: boolean; children: React.ReactNode }) {
  return (
    <details className="st-acc">
      <summary className={`st-row${strong ? " strong" : ""}`}>
        <div className="st-label"><span className="st-chev" aria-hidden="true" />{label}</div>
        {COLS.map((c) => <Cell key={c} value={money[c]} col={c} />)}
      </summary>
      <div className="st-body">{children}</div>
    </details>
  );
}

function Categories({ rows, empty }: { rows: Breakdown[]; empty: string }) {
  if (!rows.length) return <p className="muted st-empty">{empty}</p>;
  return (
    <>
      {rows.map((r) => (
        <details key={r.name} className="st-acc inner">
          <summary className="st-row sub">
            <div className="st-label"><span className="st-chev" aria-hidden="true" />{r.name} <span className="st-hint">· {r.count} payment{r.count === 1 ? "" : "s"}</span></div>
            {COLS.map((c) => <Cell key={c} value={r.money[c]} col={c} />)}
          </summary>
          <div className="st-body">
            {r.items.map((i) => (
              <div key={i.name} className="st-row item">
                <div className="st-label">{i.name} <span className="st-hint">· {i.count}</span></div>
                {COLS.map((c) => <Cell key={c} value={i.money[c]} col={c} />)}
              </div>
            ))}
          </div>
        </details>
      ))}
    </>
  );
}
