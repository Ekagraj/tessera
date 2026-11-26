/** Owns the Lookahead Lab: the only page that claims to demonstrate no lookahead. It runs the
 * real engine and the naive reference harness live on the same config, and runs a cheating
 * strategy through the real engine to show the error it actually raises. */
import { useMemo, useState } from "preact/hooks";
import type uPlot from "uplot";
import { Chart } from "./Chart";
import { col, tsToSec, type RunResult, type UiConfig } from "./data";
import { dir, glyph, num, pct, usdShort } from "./format";
import { call, pyStatus } from "./py";
import { useSignal } from "./signal";
import { T } from "./tokens";

interface Naive { metrics: Record<string, number | null>; portfolio: Record<string, (string | number)[]> }
const BANNER = "Naive reference harness, not Tessera. Contains lookahead on purpose.";
const ROWS: [string, string, (x: number | null) => string][] = [
  ["total_return", "Total return", (x) => pct(x)],
  ["annualized_return", "CAGR", (x) => pct(x)],
  ["sharpe", "Sharpe", (x) => num(x, 2)],
  ["max_drawdown", "Max DD", (x) => pct(x)],
  ["n_trades", "Fills", (x) => num(x, 0)],
];

export function Lab({ config }: { config: UiConfig }) {
  const py = useSignal(pyStatus);
  const cfg: UiConfig = useMemo(() => ({
    ...config,
    strategy: "ma_crossover",
    params: config.strategy === "ma_crossover" ? config.params : { fast: 10, slow: 50 },
  }), [config]);
  const [res, setRes] = useState<{ t: RunResult; n: Naive } | null>(null);
  const [cheat, setCheat] = useState<{ raised: boolean; type: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const runBoth = async () => {
    setBusy("both"); setErr(null);
    try {
      const t = await call<RunResult>("run", cfg, false);
      const n = await call<Naive>("naive", cfg);
      setRes({ t, n });
    } catch (e) { setErr((e as Error).message); }
    setBusy(null);
  };
  const runCheat = async () => {
    setBusy("cheat"); setErr(null);
    try { setCheat(await call("cheat", cfg)); } catch (e) { setErr((e as Error).message); }
    setBusy(null);
  };

  const chart = useMemo(() => {
    if (!res) return null;
    const x = (res.t.records.portfolio.ts as string[]).map(tsToSec);
    const m = new Map((res.n.portfolio.ts as string[]).map((t, i) => [t, i]));
    const ne = res.n.portfolio.equity as number[];
    const naive = (res.t.records.portfolio.ts as string[]).map((t) => (m.has(t) ? ne[m.get(t)!] : NaN));
    return {
      data: [x, col(res.t.records.portfolio, "equity"), naive] as uPlot.AlignedData,
      series: [
        { label: "Tessera", stroke: T.strat, width: 2 },
        { label: "Naive harness", stroke: T.naive, width: 1.5, dash: [6, 4] },
      ] as uPlot.Series[],
    };
  }, [res]);

  const notReady = py.state !== "ready";
  const p = cfg.params;
  return (
    <>
      <section class="panel"><div class="pb">
        <h1 class="h1">Lookahead Lab</h1>
        <p class="lede">The same moving-average crossover ({p.fast}/{p.slow}) on {cfg.symbol}, {cfg.start} → {cfg.end}, {cfg.cost_bps} bps, run two ways. <b>Tessera</b> hands the strategy one bar and a frozen context, and its orders fill at the <i>next</i> bar's open. The <b>naive harness</b> computes the signal from a bar's close and fills at that <i>same</i> close, a price the decision could not have traded at. Same bars, same sizing, same costs: the only difference is fill timing.</p>
        <button class="btn primary" disabled={notReady || busy != null} onClick={runBoth}>
          {busy === "both" ? "Running…" : notReady ? `Waiting for Python (${py.text})` : "Run both live"}
        </button>
        {err && <p class="warn">{err}</p>}
      </div></section>

      <div class="lab">
        {[["Tessera engine", T.strat, res?.t.metrics] as const, ["Naive reference harness", T.naive, res?.n.metrics] as const].map(([title, color, m], k) => (
          <section class="panel">
            <div class="ph"><span class="tab" style={{ boxShadow: `inset 0 2px 0 ${color}` }}>{title}</span></div>
            {k === 1 && <div class="banner" role="note">⚠ {BANNER}</div>}
            <table class="metrics">
              <tbody>
                {ROWS.map(([key, label, f]) => (
                  <tr><td>{label}</td><td class="num">{m ? f(m[key]) : "[not yet run]"}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>

      {res && (
        <section class="panel">
          <div class="ph"><span class="tab">Equity, both live</span>
            {(["total_return", "annualized_return"] as const).map((k) => (
              <span class="muted small">Δ {k === "total_return" ? "total return" : "CAGR"} (naive − Tessera): <span class={dir(diff(res, k))}>{glyph(diff(res, k))} {pct(diff(res, k), 3, true)}</span></span>
            ))}
          </div>
          <div class="legend"><span><i class="sw" style={{ background: T.strat }} />Tessera</span><span><i class="sw dashed" style={{ borderColor: T.naive }} />{BANNER}</span></div>
          <Chart label="Tessera vs naive harness equity" data={chart!.data} series={chart!.series} height={260} yFormat={usdShort} />
        </section>
      )}

      <section class="panel">
        <div class="ph"><span class="tab">Live cheat run</span>
          {cheat && <span class={`badge ${cheat.raised ? "pass" : "fail"}`}>{cheat.raised ? "✓ PASS" : "✕ FAIL"}</span>}
        </div>
        <div class="pb">
          <p class="lede">This strategy tries to read future bars through its context. The Context has no such channel, so the real engine should raise. PASS requires an AttributeError caught in this session. A run that finishes without raising is a FAIL.</p>
          <pre class="code">{`class CheatByPeekingFuture:            # web/py/cheat.py (copy of tests/test_no_lookahead.py)
    def on_event(self, event, ctx):
        _ = ctx.future_bars             # no such channel exists
        return []`}</pre>
          <button class="btn" disabled={notReady || busy != null} onClick={runCheat}>{busy === "cheat" ? "Running…" : "Run cheating strategy"}</button>
          <div class="console" aria-live="polite">
            {cheat ? <>{cheat.type ?? "no exception"}: {cheat.message}</> : <span class="muted">[not yet run]</span>}
          </div>
        </div>
      </section>
    </>
  );
}

function diff(r: { t: RunResult; n: Naive }, k: string): number | null {
  const a = r.n.metrics[k], b = r.t.metrics[k];
  return a == null || b == null ? null : a - b;
}
