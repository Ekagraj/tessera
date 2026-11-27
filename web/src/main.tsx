/** Owns the app shell: routing, the run config, loading exported or in-browser runs, and
 * the layout (config panel, main view, integrity rail). */
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Caught } from "./Caught";
import { Compare } from "./Compare";
import {
  benchConfig, DEFAULTS, strategyLabel, exportedId, fetchJson, STRATEGY_PARAMS, strategyFrac, SYMBOLS,
  type DataProvenance, type IndexEntry, type IndexFile, type Provenance, type RunResult, type UiConfig,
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
  const [dataProv, setDataProv] = useState<DataProvenance | null>(null);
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
    fetchJson<IndexFile>("/data/index.json").then(
      (f) => { setIndex(f.runs); setDataProv(f.provenance); },
      (e: Error) => setStatus(e.message),
    );
    return () => removeEventListener("hashchange", f);
  }, []);

  const frac = benchOpt === "same" ? strategyFrac(config) : 0.95;
  const benchLabel = benchOpt === "same" ? `Buy & hold, same initial exposure (${Math.round(frac * 100)}%)` : "Buy & hold 95% (cap headroom)";
  const benchNote = `The hold buys ${Math.round(frac * 100)}% of initial cash once and then compounds; the strategy re-sizes to ${Math.round(strategyFrac(config) * 100)}% of initial cash on each entry.`;
  const bcfg = benchConfig(config, frac);
  const id = index && exportedId(config, index);
  const bid = index && exportedId(bcfg, index);

  const [prov, setProv] = useState<{ run: Provenance; bench: Provenance } | null>(null);
  const loaded = useRef<string | null>(null);

  // Full records are fetched only when Run detail opens, never on the Compare landing page.
  // Only the default view's records are deployed; any other pre-computed view is computed live
  // in Pyodide and must reproduce the record hash stored in index.json.
  useEffect(() => {
    if (!index || page !== "run") return;
    const key = JSON.stringify([id, bid, id ? null : config]);
    if (loaded.current === key) return;
    loaded.current = key;
    setSnapshots(0);
    if (!(id && bid)) {
      setStatus("custom");
      return;
    }
    const load = async (entryId: string): Promise<[RunResult, Provenance]> => {
      const entry = index.find((e) => e.id === entryId)!;
      if (entry.full_records) return [await fetchJson<RunResult>(`/data/runs/${entryId}.json`), { kind: "native" }];
      await ready;
      const r = await call<RunResult>("run", entry.config, false);
      return [r, { kind: "live", stored: entry.record_hash, got: r.record_hash }];
    };
    const needsPython = !index.find((e) => e.id === id)?.full_records || !index.find((e) => e.id === bid)?.full_records;
    setStatus(needsPython ? "computing" : "Loading exported run");
    let live = true;
    Promise.all([load(id), load(bid)]).then(
      ([[r, pr], [b, pb]]) => { if (!live) return; setRun(r); setBench(b); setProv({ run: pr, bench: pb }); setStatus(""); },
      (e: Error) => live && setStatus(`Run failed: ${e.message}`),
    );
    return () => { live = false; };
  }, [index, id, bid, page]);

  const runInBrowser = async () => {
    setStatus("Running in browser…");
    try {
      await ready;
      const r = await call<RunResult>("run", config, false);
      const b = await call<RunResult>("run", bcfg, false);
      setRun(r); setBench(b); setProv({ run: { kind: "custom" }, bench: { kind: "custom" } }); setStatus("");
    } catch (e) { setStatus(`Run failed: ${(e as Error).message}`); }
  };

  const go = (r: Route) => { location.hash = r; };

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
          {page === "compare" && <Compare config={config} index={index} onSummary={setCompareSummary} dataProv={dataProv} />}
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
              ) : status === "computing" ? (
                <section class="panel computing" aria-live="polite"><div class="pb">
                  <p><span class="spin" aria-hidden="true">◐</span> Computing this run live in your browser.</p>
                  <p class="muted small">The site stores full records only for the default view; every other view is re-run with the real engine and checked against the record hash stored for it. Python: {py.state === "ready" ? "ready, running…" : py.text}.</p>
                </div></section>
              ) : status ? <p class="muted">{status}</p> : null}
              {run && (
                <>
                  <p class="muted small">Showing {run.config.symbol} · {strategyLabel(run.config)} · {run.config.cost_bps} bps · {run.config.start} → {run.config.end}.</p>
                  {prov && <ProvenanceLine prov={prov} />}
                  <RunView run={run} bench={bench} benchLabel={benchLabel} benchNote={benchNote} benchCfg={bcfg} snapshotsReady={snapshots} />
                </>
              )}
            </>
          )}
        </main>
        {page === "run" && run && <Integrity run={run} onSnapshots={setSnapshots} goLab={() => go("lab")} dataProv={dataProv} />}
      </div>
    </>
  );
}

function ProvenanceLine({ prov }: { prov: { run: Provenance; bench: Provenance } }) {
  const one = (label: string, p: Provenance) => {
    if (p.kind === "native") return <span>{label}: exported native records</span>;
    if (p.kind === "custom") return <span>{label}: computed live (custom config, no stored hash)</span>;
    return p.got === p.stored
      ? <span class="gain">{label}: ✓ replayed live, hash matches ({p.got.slice(0, 12)}…)</span>
      : <span class="loss">{label}: ✕ FAIL, live hash {p.got.slice(0, 12)}… ≠ stored {p.stored.slice(0, 12)}…</span>;
  };
  return <p class="prov small" role="status">{one("Strategy", prov.run)} · {one("Benchmark", prov.bench)}</p>;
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
