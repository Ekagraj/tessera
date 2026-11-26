/** Owns the main run view (build steps a+b): KPI strip, equity vs benchmark, drawdown,
 * ledger, and the strategy-state playhead. Every number comes from a RunResult. */
import { useMemo, useState } from "preact/hooks";
import type uPlot from "uplot";
import { Chart } from "./Chart";
import { col, dateOf, drawdown, rows, tsToSec, yearEnds, type RunResult } from "./data";
import { dir, glyph, num, pct, usd, usdShort } from "./format";
import { StatePanel } from "./StatePanel";
import { T } from "./tokens";

const KPIS: { key: string; label: string; fmt: (x: number | null, s?: boolean) => string }[] = [
  { key: "annualized_return", label: "CAGR", fmt: (x, s) => pct(x, 2, s) },
  { key: "sharpe", label: "Sharpe", fmt: (x, s) => num(x, 2, s) },
  { key: "max_drawdown", label: "Max DD", fmt: (x, s) => pct(x, 2, s) },
  { key: "annualized_vol", label: "Vol", fmt: (x, s) => pct(x, 2, s) },
  { key: "turnover", label: "Turnover", fmt: (x, s) => (x == null ? "n/a" : num(x, 1, s) + "×") },
  { key: "total_costs", label: "Costs", fmt: (x, s) => usd(x, 0, s) },
  { key: "n_trades", label: "Fills", fmt: (x, s) => num(x, 0, s) },
];

export function Kpis({ run, bench }: { run: RunResult; bench: RunResult | null }) {
  return (
    <div class="kpis" role="list" aria-label="Key metrics">
      {KPIS.map(({ key, label, fmt }) => {
        const a = run.metrics[key];
        const b = bench?.metrics[key];
        const d = a != null && b != null ? a - b : null;
        return (
          <div class="kpi" role="listitem" key={key}>
            <div class="k">{label}</div>
            <div class="v num">{fmt(a)}</div>
            <div class={`d num ${dir(d)}`}>
              {d == null ? "Δ vs bench n/a" : `${glyph(d)} ${fmt(d, true)} vs bench`}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const RANGES: [string, number | null][] = [["1Y", 1], ["5Y", 5], ["10Y", 10], ["All", null]];

export function RunView(p: { run: RunResult; bench: RunResult | null; benchLabel: string; snapshotsReady: number }) {
  const { run, bench } = p;
  const [log, setLog] = useState(false);
  const [range, setRange] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const [playheadX, setPlayheadX] = useState<number | null>(null);

  const ts = run.records.portfolio.ts as string[];
  const x = useMemo(() => ts.map(tsToSec), [run]);
  const eq = useMemo(() => col(run.records.portfolio, "equity"), [run]);
  const beq = useMemo(() => {
    if (!bench) return null;
    const m = new Map((bench.records.portfolio.ts as string[]).map((t, i) => [t, i]));
    const be = col(bench.records.portfolio, "equity");
    return ts.map((t) => (m.has(t) ? be[m.get(t)!] : NaN));
  }, [run, bench]);
  const eqData = useMemo<uPlot.AlignedData>(() => (beq ? [x, eq, beq] : [x, eq]), [x, eq, beq]);
  const eqSeries = useMemo<uPlot.Series[]>(
    () => [
      { label: "Strategy", stroke: T.strat, width: 2 },
      ...(beq ? [{ label: p.benchLabel, stroke: T.bench, width: 1.5 }] : []),
    ],
    [beq, p.benchLabel],
  );
  const ddData = useMemo<uPlot.AlignedData>(
    () => (beq ? [x, drawdown(eq), drawdown(beq)] : [x, drawdown(eq)]),
    [x, eq, beq],
  );
  const ddSeries = useMemo<uPlot.Series[]>(
    () => [
      { label: "Strategy drawdown", stroke: T.loss, fill: "rgba(229,72,77,0.15)", width: 1 },
      ...(beq ? [{ label: "Benchmark drawdown", stroke: T.bench, width: 1, dash: [4, 3] }] : []),
    ],
    [beq],
  );
  const xMin = range == null || !x.length ? null : x[x.length - 1] - range * 365.25 * 86400;
  const rejects = run.record_counts.reject;
  const benchRejects = bench?.record_counts.reject ?? 0;

  return (
    <>
      <Kpis run={run} bench={bench} />
      <section class="panel">
        <div class="ph">
          <span class="tab">Equity vs benchmark</span>
          <div class="chips" role="group" aria-label="Scale">
            {(["Lin", "Log"] as const).map((s) => (
              <button class="chip" aria-pressed={log === (s === "Log")} onClick={() => setLog(s === "Log")}>{s}</button>
            ))}
          </div>
          <div class="chips" role="group" aria-label="Range">
            {RANGES.map(([l, v]) => (
              <button class="chip" aria-pressed={range === v} onClick={() => setRange(v)}>{l}</button>
            ))}
          </div>
          <button class="chip" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>Table</button>
        </div>
        <div class="legend">
          <span><i class="sw" style={{ background: T.strat }} />Strategy ({run.config.strategy})</span>
          {bench && (
            <span>
              <i class="sw" style={{ background: T.bench }} />{p.benchLabel}
              <span class={benchRejects ? "warn" : "muted"}>
                {" "}· entry rejects: {benchRejects}{benchRejects ? " (a rejected entry means the benchmark never entered)" : ""}
              </span>
            </span>
          )}
          <span class={rejects ? "warn" : "muted"}>Strategy rejects: {rejects}</span>
        </div>
        {asTable ? (
          <YearTable ts={ts} eq={eq} beq={beq} />
        ) : (
          <>
            <Chart label="Equity curve" data={eqData} series={eqSeries} height={260} log={log} xMin={xMin}
              playhead={playheadX} syncKey="run" yFormat={usdShort} />
            <Chart label="Drawdown" data={ddData} series={ddSeries} height={110} xMin={xMin}
              playhead={playheadX} syncKey="run" yFormat={(v) => pct(v, 0)} />
          </>
        )}
      </section>
      <StatePanel run={run} snapshots={p.snapshotsReady} onPlayhead={(t) => setPlayheadX(t == null ? null : tsToSec(t))} />
      <Ledger run={run} />
    </>
  );
}

function YearTable({ ts, eq, beq }: { ts: string[]; eq: number[]; beq: number[] | null }) {
  const ye = yearEnds(ts, beq ? [eq, beq] : [eq]);
  return (
    <div class="scroll" style={{ maxHeight: "370px" }}>
      <table>
        <caption class="sr">Year-end equity from portfolio records</caption>
        <thead><tr><th>Year end</th><th>Strategy equity</th>{beq && <th>Benchmark equity</th>}</tr></thead>
        <tbody>
          {ye.map((r) => (
            <tr key={r.year}><td>{r.year}</td>{r.values.map((v) => <td class="num">{"$" + num(v, 2)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const LEDGER: { kind: "fill" | "order" | "reject"; label: string }[] = [
  { kind: "fill", label: "Fills" },
  { kind: "order", label: "Orders" },
  { kind: "reject", label: "Rejects" },
];
const PAGE = 100;

function Ledger({ run }: { run: RunResult }) {
  const [kind, setKind] = useState<"fill" | "order" | "reject">("fill");
  const [page, setPage] = useState(0);
  const all = useMemo(() => rows(run.records[kind]), [run, kind]);
  const cols = Object.keys(run.records[kind]);
  const pages = Math.max(1, Math.ceil(all.length / PAGE));
  const shown = all.slice(page * PAGE, page * PAGE + PAGE);
  return (
    <section class="panel">
      <div class="ph" role="tablist" aria-label="Ledger">
        {LEDGER.map((l) => (
          <button role="tab" class="ltab" aria-selected={kind === l.kind}
            onClick={() => { setKind(l.kind); setPage(0); }}>
            {l.label} <span class="muted num">{run.record_counts[l.kind]}</span>
          </button>
        ))}
        <span class="spacer" />
        <span class="muted num small">page {page + 1}/{pages}</span>
        <button class="chip" disabled={page === 0} onClick={() => setPage(page - 1)}>‹</button>
        <button class="chip" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>›</button>
      </div>
      {all.length === 0 ? (
        <p class="empty">No {kind} records in this run (count from the record stream: {run.record_counts[kind]}).</p>
      ) : (
        <div class="scroll" style={{ maxHeight: "300px" }}>
          <table>
            <thead><tr>{cols.map((c) => <th>{c === "ts" ? "date" : c}</th>)}</tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr>{cols.map((c) => <td class={typeof r[c] === "number" ? "num" : ""}>{cell(c, r[c])}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function cell(c: string, v: number | string | null): string {
  if (v == null) return "—";
  if (c === "ts") return dateOf(String(v));
  if (c === "side") return Number(v) > 0 ? "buy" : "sell";
  if (typeof v === "number") return ["qty", "price", "limit_price"].includes(c) ? num(v, 4) : num(v, 2);
  return v;
}
