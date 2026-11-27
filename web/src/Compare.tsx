/** Owns the Compare page (the site's primary page): several strategies run independently on
 * the same symbol(s), dates, sizing and costs, overlaid, with an in-sample / out-of-sample split
 * ranked by in-sample Sharpe and a full-period metrics table. Every run is its own backtest with
 * its own cash: independent runs, not a combined portfolio. Nothing here touches the engine. */
import { useEffect, useMemo, useState } from "preact/hooks";
import type uPlot from "uplot";
import { Chart } from "./Chart";
import { DataProvenanceInfo } from "./DataProvenance";
import {
  benchConfig, col, dateOf, DEFAULT_SPLIT, exportedId, fetchJson, rankBy, STRATEGY_PARAMS, strategyLabel,
  SYMBOLS, tsToSec, type DataProvenance, type IndexEntry, type Periods, type RunResult, type Split, type UiConfig,
} from "./data";

/** What Compare needs per run: the index entry (metrics, periods, warm-up, counts) and the
 * compact equity series. Full records are never downloaded here. */
interface Summary { entry: Omit<IndexEntry, "id">; eq: { t: number[]; e: (number | null)[] } }

function fromLiveRun(r: RunResult): Summary {
  const { records, ...entry } = r;
  return { entry, eq: { t: (records.portfolio.ts as string[]).map(tsToSec), e: col(records.portfolio, "equity") } };
}
import { num, pct } from "./format";
import { call, pyStatus, ready } from "./py";
import { useSignal } from "./signal";
import { T } from "./tokens";

interface Slot { key: string; cfg: UiConfig; color: string; bench: boolean; dash?: number[] }
type Mode = "strategies" | "symbols";
// ma_crossover, reversal, ts_momentum, ts_momentum (L/S), rsi_reversion, vol_target (or the six
// symbols). The L/S variant and the benchmarks are also dashed, so colour is never the only cue.
const PALETTE = [T.okOrange, T.okSky, T.okGreen, T.okPurple, T.okVermillion, T.okYellow];

function strategySlots(base: UiConfig): Slot[] {
  const variants: UiConfig[] = [
    { ...base, strategy: "ma_crossover", params: { ...STRATEGY_PARAMS.ma_crossover } },
    { ...base, strategy: "reversal", params: {} },
    { ...base, strategy: "ts_momentum", params: { ...STRATEGY_PARAMS.ts_momentum } },
    { ...base, strategy: "ts_momentum", params: { ...STRATEGY_PARAMS.ts_momentum, long_short: true } },
    { ...base, strategy: "rsi_reversion", params: { ...STRATEGY_PARAMS.rsi_reversion } },
    { ...base, strategy: "vol_target", params: { ...STRATEGY_PARAMS.vol_target } },
  ];
  return [
    ...variants.map((cfg, i) => ({ key: strategyLabel(cfg), cfg, color: PALETTE[i], bench: false, dash: cfg.params.long_short ? [6, 4] : undefined })),
    { key: "bh10", cfg: benchConfig(base, 0.1), color: T.bench, bench: true, dash: [2, 3] },
    { key: "bh95", cfg: benchConfig(base, 0.95), color: T.pale, bench: true, dash: [2, 3] },
  ];
}

function symbolSlots(base: UiConfig, strategy: string): Slot[] {
  return SYMBOLS.map((symbol, i) => {
    const params: Record<string, number | boolean> = strategy === "buy_and_hold" ? { target_frac: 0.1 } : strategy === "ts_momentum_ls"
      ? { ...STRATEGY_PARAMS.ts_momentum, long_short: true } : { ...STRATEGY_PARAMS[strategy] };
    const name = strategy === "ts_momentum_ls" ? "ts_momentum" : strategy;
    return { key: symbol, cfg: { ...base, symbol, strategy: name, params }, color: PALETTE[i], bench: false };
  });
}

const label = (s: Slot, mode: Mode) => (mode === "symbols" ? s.cfg.symbol : strategyLabel(s.cfg));

export function Compare({ config, index, onSummary, dataProv }: { config: UiConfig; index: IndexEntry[] | null; onSummary: (s: string) => void; dataProv: DataProvenance | null }) {
  const py = useSignal(pyStatus);
  const [mode, setMode] = useState<Mode>("strategies");
  const [oneStrategy, setOneStrategy] = useState("vol_target");
  const base = { ...config, strategy: "", params: {} } as UiConfig;
  const baseKey = JSON.stringify([config.symbol, config.start, config.end, config.cash, config.seed, config.cost_bps]);
  const slots = useMemo(() => (mode === "strategies" ? strategySlots(base) : symbolSlots(base, oneStrategy)), [baseKey, mode, oneStrategy]);
  // Benchmarks are opt-in: a buy & hold at full size dwarfs the 10%-sized strategies on the chart.
  const [off, setOff] = useState<Record<string, boolean>>({ bh10: true, bh95: true });
  // Checkboxes control the chart only; both tables always show every slot, benchmarks included.
  const active = slots;
  const onChart = (s: Slot) => mode === "symbols" || !off[s.key];
  useEffect(() => {
    onSummary(mode === "strategies"
      ? `Compare · ${config.symbol} · 6 strategies + 2 benchmarks · ${config.cost_bps} bps`
      : `Compare · ${oneStrategy === "ts_momentum_ls" ? "ts_momentum (L/S)" : oneStrategy} · 6 symbols · ${config.cost_bps} bps`);
  }, [mode, oneStrategy, config.symbol, config.cost_bps]);

  const [runs, setRuns] = useState<Record<string, Summary>>({});
  const [status, setStatus] = useState("");
  const runKey = (s: Slot) => JSON.stringify(s.cfg);
  useEffect(() => {
    if (!index) return;
    const missing = active.filter((s) => !runs[runKey(s)]);
    if (!missing.length) return;
    let live = true;
    setStatus(`Loading ${missing.length} run(s)…`);
    Promise.all(missing.map(async (s) => {
      const id = exportedId(s.cfg, index);
      if (id) {
        const entry = index.find((e) => e.id === id)!;
        return [runKey(s), { entry, eq: await fetchJson<Summary["eq"]>(`/data/equity/${id}.json`) }, false] as const;
      }
      await ready;
      return [runKey(s), fromLiveRun(await call<RunResult>("run", s.cfg, false)), true] as const;
    })).then((got) => {
      if (!live) return;
      setRuns((r) => ({ ...r, ...Object.fromEntries(got.map(([k, v]) => [k, v])) }));
      const liveN = got.filter((g) => g[2]).length;
      setStatus(liveN ? `${liveN} run(s) computed live in your browser; the rest are exported native runs.` : "");
    }, (e: Error) => live && setStatus(`Failed: ${e.message}`));
    return () => { live = false; };
  }, [index, active.map(runKey).join("|"), runs]);

  // In-sample / out-of-sample split.
  const [split, setSplit] = useState(DEFAULT_SPLIT);
  const fullSplit: Split = { start: config.start, end: config.end, ...split };
  const splitOk = config.start <= split.is_end && split.is_end < split.oos_start && split.oos_start <= config.end;
  const isDefault = split.is_end === DEFAULT_SPLIT.is_end && split.oos_start === DEFAULT_SPLIT.oos_start;
  const [custom, setCustom] = useState<Record<string, Periods>>({});
  const splitKey = JSON.stringify(fullSplit);
  useEffect(() => { setCustom({}); }, [splitKey]);
  useEffect(() => {
    if (isDefault || !splitOk || py.state !== "ready") return;
    const todo = active.filter((s) => runs[runKey(s)] && !custom[runKey(s) + splitKey]);
    if (!todo.length) return;
    let live = true;
    Promise.all(todo.map(async (s) => {
      const p = await call<Periods>("periods_run", s.cfg, fullSplit);
      return [runKey(s) + splitKey, p] as const;
    })).then((got) => live && setCustom((c) => ({ ...c, ...Object.fromEntries(got) })));
    return () => { live = false; };
  }, [splitKey, py.state, active.map(runKey).join("|"), Object.keys(runs).length]);
  const periodsOf = (s: Slot): Periods | null => {
    const r = runs[runKey(s)];
    if (!r || !splitOk) return null;
    return isDefault ? r.entry.periods ?? null : custom[runKey(s) + splitKey] ?? null;
  };

  const shown = active.filter((s) => runs[runKey(s)]);
  const plotted = shown.filter(onChart);
  const chart = useMemo(() => {
    if (!plotted.length) return null;
    const t0 = runs[runKey(plotted[0])].eq.t;
    const series = plotted.map((s) => {
      const { t, e } = runs[runKey(s)].eq;
      const m = new Map(t.map((x, i) => [x, i]));
      return t0.map((x) => (m.has(x) && e[m.get(x)!] != null ? e[m.get(x)!]! / e[0]! - 1 : NaN));
    });
    return {
      data: [t0, ...series] as uPlot.AlignedData,
      series: plotted.map((s) => ({ label: label(s, mode), stroke: s.color, width: s.bench ? 1.5 : 2, dash: s.dash })) as uPlot.Series[],
      boundary: new Date(`${split.oos_start}T21:00:00Z`).getTime() / 1000,
    };
  }, [plotted.map(runKey).join("|"), runs, split.oos_start]);

  return (
    <>
      <section class="panel"><div class="pb">
        <h1 class="h1">Compare strategies <span class="tag doc">independent runs, not a combined portfolio</span></h1>
        <p class="lede">Each line is its own backtest starting with ${num(config.cash, 0)}, over {config.start} → {config.end} at {config.cost_bps} bps. Nothing is combined, rebalanced or netted across runs. Strategies size positions to 10% of initial cash, and their parameters are fixed a priori (decision D49), never tuned on this data.</p>
        <div class="modes" role="tablist" aria-label="Comparison mode">
          <button role="tab" class="ltab" aria-selected={mode === "strategies"} onClick={() => setMode("strategies")}>Strategies on {config.symbol}</button>
          <button role="tab" class="ltab" aria-selected={mode === "symbols"} onClick={() => setMode("symbols")}>One strategy, all six symbols</button>
        </div>
        {mode === "strategies" ? (
          <div class="toggles" role="group" aria-label="Runs shown on the chart (tables always show all)">
            {slots.map((s) => (
              <label class="toggle"><input type="checkbox" checked={!off[s.key]} onChange={() => setOff({ ...off, [s.key]: !off[s.key] })} />
                <i class={`sw ${s.dash ? "dashed" : ""}`} style={s.dash ? { borderColor: s.color } : { background: s.color }} />{strategyLabel(s.cfg)}{s.bench ? " (benchmark)" : ""}</label>
            ))}
            <span class="muted small">Chart only; the tables always list every run.</span>
          </div>
        ) : (
          <label class="f inline"><span>Strategy</span>
            <select value={oneStrategy} onChange={(e) => setOneStrategy((e.target as HTMLSelectElement).value)}>
              {["ma_crossover", "reversal", "ts_momentum", "ts_momentum_ls", "rsi_reversion", "vol_target", "buy_and_hold"].map((s) => (
                <option value={s}>{s === "ts_momentum_ls" ? "ts_momentum (L/S)" : s === "buy_and_hold" ? "buy & hold 10%" : s}</option>
              ))}
            </select></label>
        )}
        <div class="split" role="group" aria-label="In-sample / out-of-sample split">
          <span class="muted small">In-sample</span><span class="num">{config.start}</span><span class="muted">→</span>
          <input type="date" value={split.is_end} aria-label="In-sample end" onChange={(e) => setSplit({ ...split, is_end: (e.target as HTMLInputElement).value })} />
          <span class="muted small">Out-of-sample</span>
          <input type="date" value={split.oos_start} aria-label="Out-of-sample start" onChange={(e) => setSplit({ ...split, oos_start: (e.target as HTMLInputElement).value })} />
          <span class="muted">→</span><span class="num">{config.end}</span>
          {!isDefault && <button class="chip" onClick={() => setSplit(DEFAULT_SPLIT)}>Reset</button>}
        </div>
        {!splitOk && <p class="warn small">The split needs start ≤ in-sample end &lt; out-of-sample start ≤ end.</p>}
        {!isDefault && splitOk && py.state !== "ready" && <p class="muted small">Re-splitting runs in Python: waiting for it to load ({py.text}).</p>}
        {status && <p class="muted small">{status}</p>}
      </div></section>

      {chart && (
        <section class="panel">
          <div class="ph"><span class="tab">Return since start</span><span class="muted small">equity ÷ starting equity − 1 · dashed line: out-of-sample starts · tags: final value</span></div>
          <Chart label="Return since start, independent runs" data={chart.data} series={chart.series} height={340}
            yFormat={(v) => pct(v, 0)} edgeLabels={(v) => pct(v, 1)} playhead={chart.boundary} />
        </section>
      )}

      {shown.length > 0 && <SplitTable slots={shown} mode={mode} runs={runs} periodsOf={periodsOf} runKey={runKey} />}
      {shown.length > 0 && <FullTable slots={shown} mode={mode} runs={runs} runKey={runKey} />}
      <section class="panel" aria-label="Data provenance">
        <div class="ph"><span class="tab">Where this data came from</span><span class="muted small">pre-computed runs are native exports; anything you change runs live in your browser</span></div>
        <div class="pb"><DataProvenanceInfo p={dataProv} compact /></div>
      </section>
    </>
  );
}

const PERIOD_COLS: [string, string, (x: number | null) => string][] = [
  ["total_return", "Total", (x) => pct(x)],
  ["sharpe", "Sharpe", (x) => num(x, 2)],
  ["max_drawdown", "Max DD", (x) => pct(x)],
  ["avg_gross_exposure", "Avg exposure", (x) => pct(x, 1)],
  ["n_trades", "Fills", (x) => num(x, 0)],
  ["turnover", "Turnover", (x) => (x == null ? "n/a" : num(x, 1) + "×")],
  ["total_costs", "Costs", (x) => (x == null ? "n/a" : "$" + num(x, 0))],
];

function SplitTable(p: { slots: Slot[]; mode: Mode; runs: Record<string, Summary>; periodsOf: (s: Slot) => Periods | null; runKey: (s: Slot) => string }) {
  const ranked = p.slots.filter((s) => !s.bench);
  const per = new Map(p.slots.map((s) => [s, p.periodsOf(s)]));
  if ([...per.values()].some((x) => !x)) return <section class="panel"><p class="empty">In-sample / out-of-sample: computing…</p></section>;
  const isRank = rankBy(ranked, (s) => per.get(s)!.is.sharpe);
  const oosRank = rankBy(ranked, (s) => per.get(s)!.oos.sharpe);
  const order = [...ranked].sort((a, b) => isRank.get(a)! - isRank.get(b)!);
  const top = order[0];
  const oosTop = [...ranked].sort((a, b) => oosRank.get(a)! - oosRank.get(b)!)[0];
  const split = per.get(p.slots[0])!.split;
  const warm = (s: Slot) => {
    const r = p.runs[p.runKey(s)].entry;
    const n = r.warmup_bars ?? 0;
    const flat = n === 0 ? "none" : `${n} bar${n === 1 ? "" : "s"}`;
    return `${flat} · 1st order ${r.first_order_ts ? dateOf(r.first_order_ts) : "none"}`;
  };
  return (
    <section class="panel">
      <div class="ph"><span class="tab">In-sample vs out-of-sample</span>
        <span class="muted small">ranked by in-sample Sharpe · in-sample {split.start} → {split.is_end} · out-of-sample {split.oos_start} → {split.end}, rebased at the boundary equity (D50)</span></div>
      {top && (
        <p class="verdict">
          In-sample #1 by Sharpe: <b>{label(top, p.mode)}</b> ({num(per.get(top)!.is.sharpe, 2)}). Out-of-sample it ranks <b>{oosRank.get(top)} of {ranked.length}</b> ({num(per.get(top)!.oos.sharpe, 2)})
          {oosTop !== top ? <>; the out-of-sample #1 is <b>{label(oosTop, p.mode)}</b> ({num(per.get(oosTop)!.oos.sharpe, 2)}).</> : "."}
        </p>
      )}
      <div class="scroll">
        <table class="split-table">
          <thead>
            <tr><th rowSpan={2} class="stick1">IS rank</th><th rowSpan={2} class="stick2">Run (independent)</th><th rowSpan={2}>Warm-up</th>
              <th colSpan={PERIOD_COLS.length} class="grp">In-sample</th><th colSpan={PERIOD_COLS.length} class="grp">Out-of-sample</th><th rowSpan={2}>OOS rank</th></tr>
            <tr>{[...PERIOD_COLS, ...PERIOD_COLS].map(([, l], i) => <th class={i === PERIOD_COLS.length ? "gstart" : ""}>{l}</th>)}</tr>
          </thead>
          <tbody>
            {[...order, ...p.slots.filter((s) => s.bench)].map((s) => {
              const pr = per.get(s)!;
              return (
                <tr class={s.bench ? "bench" : ""}>
                  <td class="num stick1">{s.bench ? "–" : isRank.get(s)}</td>
                  <td class="runname stick2"><i class="sw" style={{ background: s.color }} />{label(s, p.mode)}{s.bench ? " (benchmark)" : ""}</td>
                  <td class="muted small warmup">{warm(s)}</td>
                  {PERIOD_COLS.map(([k, , f]) => <td class="num">{f(pr.is[k])}</td>)}
                  {PERIOD_COLS.map(([k, , f], i) => <td class={`num ${i === 0 ? "gstart" : ""}`}>{f(pr.oos[k])}</td>)}
                  <td class="num">{s.bench ? "–" : oosRank.get(s)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p class="note pad">Warm-up: bars the strategy is flat while its own rolling state fills; in-sample numbers include them. Avg exposure is the time-averaged |position value| ÷ equity, from the records and bars. A high Sharpe at low exposure means a small, steady sleeve, not a large return. Benchmarks are shown but not ranked. Positions carry across the boundary, so out-of-sample includes trades opened in-sample.</p>
    </section>
  );
}

const FULL_COLS: [string, string, (x: number | null) => string][] = [
  ["total_return", "Total return", (x) => pct(x)],
  ["annualized_return", "CAGR", (x) => pct(x)],
  ["sharpe", "Sharpe", (x) => num(x, 2)],
  ["max_drawdown", "Max DD", (x) => pct(x)],
  ["annualized_vol", "Vol", (x) => pct(x)],
  ["avg_gross_exposure", "Avg exposure", (x) => pct(x, 1)],
  ["turnover", "Turnover", (x) => (x == null ? "n/a" : num(x, 1) + "×")],
  ["n_trades", "Fills", (x) => num(x, 0)],
];

function FullTable(p: { slots: Slot[]; mode: Mode; runs: Record<string, Summary>; runKey: (s: Slot) => string }) {
  const [sort, setSort] = useState({ key: "sharpe", desc: true });
  const m = (s: Slot) => p.runs[p.runKey(s)].entry.metrics;
  const sorted = p.slots.filter((s) => !s.bench).sort((a, b) => {
    const x = m(a)[sort.key] ?? -Infinity, y = m(b)[sort.key] ?? -Infinity;
    return sort.desc ? y - x : x - y;
  });
  const rows = [...sorted, ...p.slots.filter((s) => s.bench)]; // benchmarks: always shown, never sorted in
  return (
    <section class="panel">
      <div class="ph"><span class="tab">Full period</span><span class="muted small">click a column to sort</span></div>
      <div class="scroll">
        <table>
          <thead><tr>
            <th>Run (independent)</th>
            {FULL_COLS.map(([k, l]) => (
              <th aria-sort={sort.key === k ? (sort.desc ? "descending" : "ascending") : "none"}>
                <button class="sortbtn" onClick={() => setSort({ key: k, desc: sort.key === k ? !sort.desc : true })}>{l}{sort.key === k ? (sort.desc ? " ↓" : " ↑") : ""}</button>
              </th>
            ))}
            <th>Rejects</th><th>Equity</th>
          </tr></thead>
          <tbody>
            {rows.map((s) => {
              const { entry: r, eq } = p.runs[p.runKey(s)];
              return (
                <tr class={s.bench ? "bench" : ""}>
                  <td class="runname"><i class="sw" style={{ background: s.color }} />{label(s, p.mode)}{s.bench ? " (benchmark)" : ""}</td>
                  {FULL_COLS.map(([k, , f]) => <td class="num">{f(r.metrics[k])}</td>)}
                  <td class="num">{r.record_counts.reject}</td>
                  <td><Spark values={eq.e.map((x) => x ?? NaN)} color={s.color} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Spark({ values, color }: { values: number[]; color: string }) {
  const step = Math.max(1, Math.floor(values.length / 120));
  const v = values.filter((_, i) => i % step === 0);
  const lo = Math.min(...v), hi = Math.max(...v);
  const pts = v.map((y, i) => `${(i / Math.max(v.length - 1, 1)) * 100},${hi === lo ? 10 : 19 - ((y - lo) / (hi - lo)) * 18}`).join(" ");
  return (
    <svg viewBox="0 0 100 20" preserveAspectRatio="none" class="spark-cell" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} stroke-width="1.5" vector-effect="non-scaling-stroke" />
    </svg>
  );
}
