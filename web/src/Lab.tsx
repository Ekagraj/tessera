/** Owns the Lookahead Lab: the only page that claims to demonstrate no lookahead. It runs the
 * real engine and two naive reference-harness variants live on the same config, and runs a
 * cheating strategy through the real engine to show the error it actually raises. Nothing
 * here is tuned: it reports whatever the runs give. */
import { useMemo, useState } from "preact/hooks";
import type uPlot from "uplot";
import { Chart } from "./Chart";
import { col, dateOf, LAB_STRATEGIES, STRATEGY_PARAMS, tsToSec, type RunResult, type UiConfig } from "./data";
import { glyph, num, pct, pp, usdShort } from "./format";
import { call, pyStatus } from "./py";
import { useSignal } from "./signal";
import { T } from "./tokens";

interface Naive { metrics: Record<string, number | null>; portfolio: Record<string, (string | number)[]>; wiped_out_ts: string | null }
const BANNER = "Naive reference harness, not Tessera. Contains lookahead on purpose.";
const MODES = [
  { mode: "same_close", title: "Naive: fills at the signal bar's close", short: "naive, same close", color: T.naive, dash: [6, 4] },
  { mode: "tomorrow_close", title: "Naive: signal uses tomorrow's close", short: "naive, tomorrow's close", color: T.loss, dash: [2, 3] },
] as const;
const ROWS: [string, string, (x: number | null) => string, boolean][] = [
  ["total_return", "Total return", (x) => pct(x), true],
  ["annualized_return", "CAGR", (x) => pct(x), true],
  ["sharpe", "Sharpe", (x) => num(x, 2), false],
  ["max_drawdown", "Max DD", (x) => pct(x), true],
  ["n_trades", "Fills", (x) => num(x, 0), false],
];

export function Lab({ config }: { config: UiConfig }) {
  const py = useSignal(pyStatus);
  const [strategy, setStrategy] = useState(LAB_STRATEGIES.includes(config.strategy) ? config.strategy : "ma_crossover");
  const cfg: UiConfig = useMemo(() => ({
    ...config,
    strategy,
    params: config.strategy === strategy ? config.params : { ...STRATEGY_PARAMS[strategy] },
  }), [config, strategy]);
  const [res, setRes] = useState<{ cfg: UiConfig; t: RunResult; n: Naive[] } | null>(null);
  const [cheat, setCheat] = useState<{ raised: boolean; type: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const runAll = async () => {
    setBusy("all"); setErr(null);
    try {
      const t = await call<RunResult>("run", cfg, false);
      const n = [];
      for (const m of MODES) n.push(await call<Naive>("naive", cfg, m.mode));
      setRes({ cfg, t, n });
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
    const ts = res.t.records.portfolio.ts as string[];
    const align = (n: Naive) => {
      const m = new Map((n.portfolio.ts as string[]).map((t, i) => [t, i]));
      const e = n.portfolio.equity as number[];
      return ts.map((t) => (m.has(t) ? e[m.get(t)!] : NaN));
    };
    return {
      data: [ts.map(tsToSec), col(res.t.records.portfolio, "equity"), ...res.n.map(align)] as uPlot.AlignedData,
      series: [
        { label: "Tessera", stroke: T.strat, width: 2 },
        ...MODES.map((m) => ({ label: m.title, stroke: m.color, width: 1.5, dash: [...m.dash] })),
      ] as uPlot.Series[],
    };
  }, [res]);

  const notReady = py.state !== "ready";
  const desc = strategy === "ma_crossover" ? `moving-average crossover (${cfg.params.fast}/${cfg.params.slow})` : "reversal strategy (long after a down day, short after an up day)";
  const cols: { title: string; color: string; m: Record<string, number | null> | undefined; naive: boolean; wiped: string | null }[] = [
    { title: "Tessera engine", color: T.strat, m: res?.t.metrics, naive: false, wiped: null },
    ...MODES.map((md, k) => ({ title: md.title, color: md.color, m: res?.n[k].metrics, naive: true, wiped: res?.n[k].wiped_out_ts ?? null })),
  ];
  return (
    <>
      <section class="panel"><div class="pb">
        <h1 class="h1">Lookahead Lab</h1>
        <p class="lede">The same {desc} on {cfg.symbol}, {cfg.start} → {cfg.end}, {cfg.cost_bps} bps, run three ways, all live. <b>Tessera</b> hands the strategy one bar and a frozen context, and its orders fill at the <i>next</i> bar's open. The two <b>naive harness</b> variants trade at a bar's close: one computes the signal from that same close, and the other lets the signal see <i>tomorrow's</i> close. Same bars, same sizing, same costs.</p>
        <div class="row-inline">
          <label class="f inline"><span>Strategy</span>
            <select value={strategy} onChange={(e) => setStrategy((e.target as HTMLSelectElement).value)}>
              {LAB_STRATEGIES.map((s) => <option value={s}>{s}</option>)}
            </select></label>
          <button class="btn primary" disabled={notReady || busy != null} onClick={runAll}>
            {busy === "all" ? "Running…" : notReady ? `Waiting for Python (${py.text})` : "Run all three live"}
          </button>
        </div>
        {err && <p class="warn">{err}</p>}
      </div></section>

      <section class="panel">
        <div class="ph"><span class="tab">Results{res ? `: ${res.cfg.strategy}, ${res.cfg.symbol}, ${res.cfg.cost_bps} bps` : ""}</span></div>
        <div class="scroll">
          <table class="metrics">
            <thead>
              <tr><th>Metric</th>{cols.map((c) => <th style={{ boxShadow: `inset 0 2px 0 ${c.color}` }}>{c.title}{c.naive && <div class="naive-tag">{BANNER}</div>}</th>)}</tr>
            </thead>
            <tbody>
              {ROWS.map(([key, label, f, isPct]) => (
                <tr>
                  <td>{label}</td>
                  {cols.map((c) => {
                    const v = c.m ? c.m[key] : undefined;
                    const t = res?.t.metrics[key];
                    const d = c.naive && v != null && t != null ? v - t : null;
                    if (c.wiped && key !== "n_trades") {
                      return <td class="num warn">wiped out on {dateOf(c.wiped)}</td>;
                    }
                    return (
                      <td class="num">
                        {c.m ? f(v ?? null) : "[not yet run]"}
                        {d != null && <div class="muted small">{isPct ? `${glyph(d)} ${pp(d, 3)}` : num(d, key === "n_trades" ? 0 : 2, true)} vs Tessera</div>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="note pad">Lookahead can move results in either direction, and a lookahead bug is a bug either way.</p>
        {res?.cfg.strategy === "reversal" && (
          <p class="note pad">Applied to tomorrow's close, the reversal rule is a perfect anti-signal: it shorts every rise it already knows about and buys every known fall, so it loses on every bar.</p>
        )}
        {res?.n.some((n) => n.wiped_out_ts) && (
          <p class="note pad">A naive run stops when its equity reaches zero ("wiped out"). Tessera's 1× leverage cap would reject the fills that take equity below zero, so continuing would differ from the engine in more than fill timing. Fills are counted up to the wipe-out.</p>
        )}
      </section>

      {res && chart && (
        <section class="panel">
          <div class="ph"><span class="tab">Equity, all live</span></div>
          <div class="legend">
            <span><i class="sw" style={{ background: T.strat }} />Tessera</span>
            {MODES.map((m) => <span><i class="sw dashed" style={{ borderColor: m.color }} />{m.short} (not Tessera; lookahead on purpose)</span>)}
          </div>
          <Chart label="Tessera vs naive harness equity" data={chart.data} series={chart.series} height={280} yFormat={usdShort} />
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
