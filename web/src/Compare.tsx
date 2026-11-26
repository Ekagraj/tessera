/** Owns the Compare view: independent runs of different strategies on the same symbol,
 * dates, cash and cost, overlaid as return since start, with a sortable metrics table. Each
 * run is its own backtest with its own cash; this is not a combined portfolio, and nothing
 * here touches the engine. */
import { useEffect, useMemo, useState } from "preact/hooks";
import type uPlot from "uplot";
import { Chart } from "./Chart";
import { benchConfig, col, exportedId, fetchJson, tsToSec, type IndexEntry, type RunResult, type UiConfig } from "./data";
import { num, pct } from "./format";
import { call, ready } from "./py";
import { T } from "./tokens";

interface Slot { key: string; label: string; color: string; cfg: UiConfig }

export function Compare({ config, index }: { config: UiConfig; index: IndexEntry[] | null }) {
  const base = { ...config };
  const slots: Slot[] = useMemo(() => [
    { key: "ma", label: `ma_crossover ${config.strategy === "ma_crossover" ? `${config.params.fast}/${config.params.slow}` : "10/50"}`, color: T.strat,
      cfg: { ...base, strategy: "ma_crossover", params: config.strategy === "ma_crossover" ? config.params : { fast: 10, slow: 50 } } },
    { key: "rev", label: "reversal", color: T.cyan, cfg: { ...base, strategy: "reversal", params: {} } },
    { key: "bh10", label: "buy & hold, same initial exposure (10%)", color: T.bench, cfg: benchConfig(base, 0.1) },
    { key: "bh95", label: "buy & hold 95% (cap headroom)", color: T.pale, cfg: benchConfig(base, 0.95) },
  ], [JSON.stringify(config)]);
  const [on, setOn] = useState<Record<string, boolean>>({ ma: true, rev: true, bh10: true, bh95: false });
  const [runs, setRuns] = useState<Record<string, RunResult>>({});
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: "annualized_return", desc: true });

  useEffect(() => { setRuns({}); }, [JSON.stringify(config)]);
  useEffect(() => {
    if (!index) return;
    const missing = slots.filter((s) => on[s.key] && !runs[s.key]);
    if (!missing.length) return;
    let live = true;
    setStatus(`Loading ${missing.length} run(s)`);
    Promise.all(missing.map(async (s) => {
      const id = exportedId(s.cfg, index);
      if (id) return [s.key, await fetchJson<RunResult>(`/data/runs/${id}.json`), "exported"] as const;
      await ready;
      return [s.key, await call<RunResult>("run", s.cfg, false), "live"] as const;
    })).then((got) => {
      if (!live) return;
      setRuns((r) => ({ ...r, ...Object.fromEntries(got.map(([k, v]) => [k, v])) }));
      const liveN = got.filter((g) => g[2] === "live").length;
      setStatus(liveN ? `${liveN} run(s) computed live in the browser; the rest are exported native runs.` : "All exported native runs.");
    }, (e: Error) => live && setStatus(`Failed: ${e.message}`));
    return () => { live = false; };
  }, [index, on, slots, runs]);

  const shown = slots.filter((s) => on[s.key] && runs[s.key]);
  const chart = useMemo(() => {
    if (!shown.length) return null;
    const ts = runs[shown[0].key].records.portfolio.ts as string[];
    const series = shown.map((s) => {
      const r = runs[s.key];
      const m = new Map((r.records.portfolio.ts as string[]).map((t, i) => [t, i]));
      const e = col(r.records.portfolio, "equity");
      const e0 = e[0];
      return ts.map((t) => (m.has(t) ? e[m.get(t)!] / e0 - 1 : NaN));
    });
    return {
      data: [ts.map(tsToSec), ...series] as uPlot.AlignedData,
      series: shown.map((s) => ({ label: s.label, stroke: s.color, width: s.key === "ma" ? 2 : 1.5 })) as uPlot.Series[],
    };
  }, [shown.map((s) => s.key).join(), runs]);

  const COLS: [string, string, (x: number | null) => string][] = [
    ["total_return", "Total return", (x) => pct(x)],
    ["annualized_return", "CAGR", (x) => pct(x)],
    ["sharpe", "Sharpe", (x) => num(x, 2)],
    ["max_drawdown", "Max DD", (x) => pct(x)],
    ["annualized_vol", "Vol", (x) => pct(x)],
    ["turnover", "Turnover", (x) => (x == null ? "n/a" : num(x, 1) + "×")],
    ["n_trades", "Fills", (x) => num(x, 0)],
  ];
  const rowsSorted = [...shown].sort((a, b) => {
    const x = runs[a.key].metrics[sort.key] ?? -Infinity, y = runs[b.key].metrics[sort.key] ?? -Infinity;
    return sort.desc ? y - x : x - y;
  });

  return (
    <>
      <section class="panel"><div class="pb">
        <h1 class="h1">Compare <span class="tag doc">independent runs, not a combined portfolio</span></h1>
        <p class="lede">Each line is a separate backtest of {config.symbol}, {config.start} → {config.end}, {config.cost_bps} bps, each starting with its own ${num(config.cash, 0)}. Nothing is combined, rebalanced or netted across them. The strategies size to 10% of initial cash per position.</p>
        <div class="toggles" role="group" aria-label="Runs to compare">
          {slots.map((s) => (
            <label class="toggle"><input type="checkbox" checked={on[s.key]} onChange={() => setOn({ ...on, [s.key]: !on[s.key] })} />
              <i class="sw" style={{ background: s.color }} />{s.label}</label>
          ))}
        </div>
        {status && <p class="muted small">{status}</p>}
      </div></section>

      {chart && (
        <section class="panel">
          <div class="ph"><span class="tab">Return since start</span><span class="muted small">equity ÷ starting equity − 1; tags show each run's final value</span></div>
          <Chart label="Return since start, independent runs" data={chart.data} series={chart.series} height={320} yFormat={(v) => pct(v, 0)} edgeLabels={(v) => pct(v, 1)} />
        </section>
      )}

      {shown.length > 0 && (
        <section class="panel">
          <div class="ph"><span class="tab">Metrics</span><span class="muted small">click a column to sort</span></div>
          <div class="scroll">
            <table>
              <thead><tr>
                <th>Run (independent)</th>
                {COLS.map(([k, l]) => (
                  <th aria-sort={sort.key === k ? (sort.desc ? "descending" : "ascending") : "none"}>
                    <button class="sortbtn" onClick={() => setSort({ key: k, desc: sort.key === k ? !sort.desc : true })}>{l}{sort.key === k ? (sort.desc ? " ↓" : " ↑") : ""}</button>
                  </th>
                ))}
                <th>Rejects</th><th>Equity</th>
              </tr></thead>
              <tbody>
                {rowsSorted.map((s) => {
                  const r = runs[s.key];
                  return (
                    <tr>
                      <td><i class="sw" style={{ background: s.color }} />{s.label}</td>
                      {COLS.map(([k, , f]) => <td class="num">{f(r.metrics[k])}</td>)}
                      <td class="num">{r.record_counts.reject}</td>
                      <td><Spark values={col(r.records.portfolio, "equity")} color={s.color} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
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
