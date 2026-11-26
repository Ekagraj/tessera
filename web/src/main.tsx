/** Owns the app shell: routing, the run config, loading exported or in-browser runs, and
 * the layout (config panel, main view, integrity rail). */
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Caught } from "./Caught";
import { Compare } from "./Compare";
import {
  benchConfig, DEFAULTS, strategyLabel, exportedId, fetchJson, STRATEGY_PARAMS, strategyFrac, SYMBOLS,
  type IndexEntry, type RunResult, type UiConfig,
} from "./data";
import { Integrity } from "./Integrity";
import { Lab } from "./Lab";
import { call, pyStatus, ready } from "./py";
import { RunView } from "./RunView";
import { useSignal } from "./signal";
// Self-hosted fonts, latin subset only (bundled by Vite; no third-party font requests).
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "./styles.css";
import { applyTokens } from "./tokens";

type Route = "run" | "compare" | "lab" | "caught";
// Compare is the primary page: it is where an empty or unknown hash lands.
const route = (): Route => (["run", "compare", "lab", "caught"].includes(location.hash.slice(1)) ? (location.hash.slice(1) as Route) : "compare");

function App() {
  const [page, setPage] = useState<Route>(route());
  const [index, setIndex] = useState<IndexEntry[] | null>(null);
  const [config, setConfig] = useState<UiConfig>(DEFAULTS);
  const [benchOpt, setBenchOpt] = useState<"same" | "headroom">("same");
  const [run, setRun] = useState<RunResult | null>(null);
  const [bench, setBench] = useState<RunResult | null>(null);
  const [status, setStatus] = useState<string>("Loading runs");
  const [snapshots, setSnapshots] = useState(0);
  const py = useSignal(pyStatus);
  const [compareSummary, setCompareSummary] = useState("Compare");

  useEffect(() => {
    const f = () => setPage(route());
    addEventListener("hashchange", f);
    fetchJson<IndexEntry[]>("/data/index.json").then(setIndex, (e: Error) => setStatus(e.message));
    return () => removeEventListener("hashchange", f);
  }, []);

  const frac = benchOpt === "same" ? strategyFrac(config) : 0.95;
  const benchLabel = benchOpt === "same" ? `Buy & hold, same initial exposure (${Math.round(frac * 100)}%)` : "Buy & hold 95% (cap headroom)";
  const benchNote = `The hold buys ${Math.round(frac * 100)}% of initial cash once and then compounds; the strategy re-sizes to ${Math.round(strategyFrac(config) * 100)}% of initial cash on each entry.`;
  const bcfg = benchConfig(config, frac);
  const id = index && exportedId(config, index);
  const bid = index && exportedId(bcfg, index);

  useEffect(() => {
    if (!index) return;
    setSnapshots(0);
    if (id && bid) {
      setStatus("Loading exported run");
      Promise.all([fetchJson<RunResult>(`/data/runs/${id}.json`), fetchJson<RunResult>(`/data/runs/${bid}.json`)]).then(
        ([r, b]) => { setRun(r); setBench(b); setStatus(""); },
        (e: Error) => setStatus(e.message),
      );
    } else {
      setStatus("custom");
    }
  }, [index, id, bid]);

  const runInBrowser = async () => {
    setStatus("Running in browser…");
    try {
      await ready;
      const r = await call<RunResult>("run", config, false);
      const b = await call<RunResult>("run", bcfg, false);
      setRun(r); setBench(b); setStatus("");
    } catch (e) { setStatus(`Run failed: ${(e as Error).message}`); }
  };

  const go = (r: Route) => { location.hash = r; };
  const source = status === "custom" ? null : id ? "exported native run" : "in-browser run";
  return (
    <>
      <header class="top">
        <div class="brand"><span class="glyph" aria-hidden="true"><i /><i /><i /><i /></span>tessera</div>
        <nav class="pages" aria-label="Pages">
          {([["compare", "Compare"], ["run", "Run detail"], ["lab", "Lookahead Lab"], ["caught", "What we caught"]] as const).map(([r, l]) => (
            <a href={`#${r}`} aria-current={page === r ? "page" : undefined}>{l}</a>
          ))}
        </nav>
        <span class="spacer" />
        <span class="runchip num">{page === "compare" ? compareSummary : `${config.symbol} · ${strategyLabel(config)} · ${config.cost_bps} bps`}</span>
        <span class={`pill ${py.state}`} role="status" title="Python runtime (Pyodide) status">
          {py.state === "ready" ? `Python ready${py.bootMs ? ` · ${(py.bootMs / 1000).toFixed(1)}s` : ""}` : py.state === "error" ? "Python failed" : `⧗ ${py.text}`}
        </span>
      </header>
      <div class={`shell ${page === "run" ? "" : page === "lab" || page === "compare" ? "norail" : "solo"}`}>
        {page !== "caught" && <ConfigPanel config={config} setConfig={setConfig} benchOpt={benchOpt} setBenchOpt={setBenchOpt} compare={page === "compare"} />}
        <main>
          {page === "caught" && <Caught />}
          {page === "lab" && <Lab config={config} />}
          {page === "compare" && <Compare config={config} index={index} onSummary={setCompareSummary} />}
          {page === "run" && (
            <>
              {status === "custom" ? (
                <section class="panel"><div class="pb">
                  <p>This config isn't one of the pre-computed runs. Run it, and its benchmark, live in your browser.</p>
                  <button class="btn primary" onClick={runInBrowser} disabled={py.state === "error"}>
                    {py.state === "ready" ? "Run in browser" : `Run in browser (waits for Python: ${py.text})`}
                  </button>
                  {run && <p class="muted small">Showing the previous run below until you run this one.</p>}
                </div></section>
              ) : status ? <p class="muted">{status}</p> : null}
              {run && (
                <>
                  <p class="muted small">Showing {run.config.symbol} · {run.config.strategy} · {run.config.cost_bps} bps · {run.config.start} → {run.config.end}{source ? ` · ${source}` : ""}.</p>
                  <RunView run={run} bench={bench} benchLabel={benchLabel} benchNote={benchNote} benchCfg={bcfg} snapshotsReady={snapshots} />
                </>
              )}
            </>
          )}
        </main>
        {page === "run" && run && <Integrity run={run} onSnapshots={setSnapshots} goLab={() => go("lab")} />}
      </div>
    </>
  );
}

function ConfigPanel(p: { config: UiConfig; setConfig: (c: UiConfig) => void; benchOpt: string; setBenchOpt: (v: "same" | "headroom") => void; compare: boolean }) {
  const c = p.config;
  const set = (patch: Partial<UiConfig>) => p.setConfig({ ...c, ...patch });
  const n = (v: string) => Number(v);
  return (
    <aside class="left" aria-label="Run configuration">
      <div class="sect">{p.compare ? "Shared by every run" : "Config"}</div>
      {!p.compare && <label class="f"><span>Strategy</span>
        <select value={c.strategy} onChange={(e) => { const s = (e.target as HTMLSelectElement).value; set({ strategy: s, params: { ...STRATEGY_PARAMS[s] } }); }}>
          {Object.keys(STRATEGY_PARAMS).map((s) => <option value={s}>{s}</option>)}
        </select></label>}
      <label class="f"><span>Symbol</span>
        <select value={c.symbol} onChange={(e) => set({ symbol: (e.target as HTMLSelectElement).value })}>
          {SYMBOLS.map((s) => <option>{s}</option>)}
        </select></label>
      {!p.compare && Object.keys(c.params).map((k) =>
        typeof c.params[k] === "boolean" ? (
          <label class="toggle f"><input type="checkbox" checked={Boolean(c.params[k])} onChange={() => set({ params: { ...c.params, [k]: !c.params[k] } })} /> {k}</label>
        ) : (
          <label class="f"><span>{k}</span>
            <input type="number" step="any" value={Number(c.params[k])} onChange={(e) => set({ params: { ...c.params, [k]: n((e.target as HTMLInputElement).value) } })} /></label>
        ))}
      {!p.compare && JSON.stringify(c.params) !== JSON.stringify(STRATEGY_PARAMS[c.strategy]) && (
        <p class="muted small warn">Changed from the fixed defaults (D49). This runs live, and its in/out-of-sample split is no longer a clean out-of-sample test.</p>
      )}
      <label class="f"><span>Cost (bps)</span>
        <input type="number" min={0} step="0.5" value={c.cost_bps} onChange={(e) => set({ cost_bps: n((e.target as HTMLInputElement).value) })} /></label>
      <label class="f"><span>Start</span>
        <input type="date" value={c.start} onChange={(e) => set({ start: (e.target as HTMLInputElement).value })} /></label>
      <label class="f"><span>End</span>
        <input type="date" value={c.end} onChange={(e) => set({ end: (e.target as HTMLInputElement).value })} /></label>
      <label class="f"><span>Cash</span>
        <input type="number" min={1} value={c.cash} onChange={(e) => set({ cash: n((e.target as HTMLInputElement).value) })} /></label>
      {!p.compare && <>
      <label class="f"><span>Seed</span>
        <input type="number" value={c.seed} onChange={(e) => set({ seed: n((e.target as HTMLInputElement).value) })} /></label>
      <div class="sect">Benchmark</div>
      <label class="f"><span>Buy &amp; hold exposure</span>
        <select value={p.benchOpt} onChange={(e) => p.setBenchOpt((e.target as HTMLSelectElement).value as "same" | "headroom")}>
          <option value="same">Same initial exposure ({Math.round(strategyFrac(c) * 100)}%)</option>
          <option value="headroom">95% (cap headroom)</option>
        </select></label>
      <p class="muted small" title="Sized at the prior close, filled at the next open: if that open is more than 1/0.95 − 1 above the prior close (less with costs), the entry exceeds the 1× leverage cap and is rejected.">
        95% can still be rejected by the 1× cap on a gap-up first open. The reject count is read from every benchmark run.
      </p>
      </>}
      <p class="muted small">Pre-computed: all six strategy variants and both benchmarks × six symbols × 0/5 bps over the default window, at their fixed defaults. Anything else runs live in your browser.</p>
    </aside>
  );
}

applyTokens(document.documentElement);
render(<App />, document.getElementById("app")!);
