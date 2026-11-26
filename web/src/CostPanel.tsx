/** Owns cost sensitivity: the strategy and its benchmark re-run live at each tested cost
 * level. The crossover is stated only as a bracket between tested levels, never as an
 * interpolated point, and every tested level is shown. */
import { useEffect, useMemo, useState } from "preact/hooks";
import type uPlot from "uplot";
import { Chart } from "./Chart";
import { COST_LEVELS, costBracket, tsToSec, type UiConfig } from "./data";
import { deltaClass, glyph, pct, pp, usdShort } from "./format";
import { call, pyStatus } from "./py";
import { useSignal } from "./signal";
import { T } from "./tokens";

interface Level {
  bps: number;
  metrics: Record<string, number | null>;
  bench_metrics: Record<string, number | null>;
  bench_rejects: number;
  ts: string[];
  equity: number[];
}

export function CostPanel({ config, bench, benchLabel }: { config: UiConfig; bench: UiConfig; benchLabel: string }) {
  const py = useSignal(pyStatus);
  const [levels, setLevels] = useState<Level[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const key = JSON.stringify([config, bench]);
  useEffect(() => { setLevels(null); setErr(null); }, [key]);

  const sweep = async () => {
    setBusy(true); setErr(null);
    try { setLevels(await call<Level[]>("sweep", { ...config }, { ...bench }, COST_LEVELS)); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  const diffs = levels?.map((l) => {
    const a = l.metrics.annualized_return, b = l.bench_metrics.annualized_return;
    return { bps: l.bps, diff: a != null && b != null ? a - b : null };
  });
  const bracket = diffs ? costBracket(diffs) : null;
  const fan = useMemo(() => {
    if (!levels?.length) return null;
    return {
      data: [levels[0].ts.map(tsToSec), ...levels.map((l) => l.equity)] as uPlot.AlignedData,
      series: levels.map((l) => {
        const sel = l.bps === config.cost_bps;
        return { label: `${l.bps} bps`, stroke: sel ? T.strat : T.bench, width: sel ? 2 : 1, alpha: sel ? 1 : 0.55 };
      }) as uPlot.Series[],
    };
  }, [levels]);

  return (
    <section class="panel" aria-label="Cost sensitivity">
      <div class="ph"><span class="tab">Cost sensitivity</span><span class="muted small">tested: {COST_LEVELS.join(", ")} bps</span></div>
      <div class="pb">
        {!levels ? (
          <>
            <p class="muted small">Re-runs this strategy and its benchmark ({benchLabel}) at each tested cost, live. Nothing is pre-computed or interpolated.</p>
            <button class="btn" disabled={py.state !== "ready" || busy} onClick={sweep}>
              {busy ? "Running 10 runs…" : py.state === "ready" ? "Run cost sweep" : `Waiting for Python (${py.text})`}
            </button>
            {err && <p class="warn">{err}</p>}
          </>
        ) : (
          <>
            {fan && <Chart label="Strategy equity at each tested cost level" data={fan.data} series={fan.series} height={150} yFormat={usdShort} />}
            <p class="muted small">Strategy equity at each tested level{COST_LEVELS.includes(config.cost_bps) ? `; ${config.cost_bps} bps (current) highlighted` : ""}.</p>
            <table>
              <thead><tr><th>Tested bps</th><th>Strategy CAGR</th><th>Bench CAGR</th><th>Δ</th></tr></thead>
              <tbody>
                {levels.map((l, k) => {
                  const d = diffs![k].diff;
                  return (
                    <tr>
                      <td class="num">{l.bps}{l.bps === config.cost_bps ? " ●" : ""}</td>
                      <td class="num">{pct(l.metrics.annualized_return)}</td>
                      <td class="num">{pct(l.bench_metrics.annualized_return)}{l.bench_rejects ? <span class="warn"> ({l.bench_rejects} rej.)</span> : null}</td>
                      <td class={`num ${deltaClass(d, 1)}`}>{d == null ? "n/a" : `${glyph(d)} ${pp(d)}`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p class="bracket">{bracketText(bracket!)}</p>
          </>
        )}
      </div>
    </section>
  );
}

function bracketText(b: ReturnType<typeof costBracket>): string {
  if (b.kind === "at") return `Strategy and benchmark CAGR are equal at the tested level ${b.bps} bps.`;
  if (b.kind === "between") return `Strategy CAGR crosses the benchmark's between ${b.lo} and ${b.hi} bps (adjacent tested levels; not interpolated).`;
  if (b.kind === "none") return `No crossover between ${b.lo} and ${b.hi} bps: the strategy's CAGR is ${b.above ? "above" : "below"} the benchmark's at every tested level.`;
  return "No usable results.";
}
