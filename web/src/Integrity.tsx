/** Owns the integrity rail: three checks, each backed by a real computation in Pyodide.
 * States: PASS, FAIL, RUNNING, or CAN'T RUN HERE (never a static checkmark). */
import { useEffect, useState } from "preact/hooks";
import { dateOf, type DataProvenance, type RunResult } from "./data";
import { DataProvenanceInfo } from "./DataProvenance";
import { num } from "./format";
import { call, pyStatus, ready } from "./py";
import { useSignal } from "./signal";

type State = { s: "cant" | "running" | "pass" | "fail"; detail?: Record<string, string>; note?: string };
const CANT: State = { s: "cant", note: "Python runtime not ready yet" };

export function Integrity(p: { run: RunResult; onSnapshots: (n: number) => void; goLab: () => void; dataProv: DataProvenance | null }) {
  const py = useSignal(pyStatus);
  const [acct, setAcct] = useState<State>(CANT);
  const [replay, setReplay] = useState<State>(CANT);
  const [look, setLook] = useState<State>(CANT);

  const runAll = async (run: RunResult) => {
    p.onSnapshots(0);
    setAcct({ s: "running" });
    setReplay({ s: "running" });
    setLook({ s: "running" });
    try {
      const a = await call<{ max_abs: number | null; at_ts: string | null; tolerance: number; tolerance_text: string; pass: boolean; n: number }>(
        "accounting", run.records.portfolio, run.config.cash);
      setAcct({ s: a.pass ? "pass" : "fail", detail: {
        "max |resid|": a.max_abs == null ? "n/a" : "$" + a.max_abs.toExponential(2),
        "at": a.at_ts ? dateOf(a.at_ts) : "n/a",
        "tolerance": `$${num(a.tolerance, 2)} (${a.tolerance_text})`,
        "timestamps": String(a.n),
      } });
    } catch (e) { setAcct({ s: "fail", note: (e as Error).message }); }
    try {
      const r = await call<RunResult & { n_snapshots: number }>("run", run.config, true);
      const same = r.record_hash === run.record_hash;
      setReplay({ s: same ? "pass" : "fail", detail: { "original run": run.record_hash, replay: r.record_hash } });
      p.onSnapshots(r.n_snapshots);
    } catch (e) { setReplay({ s: "fail", note: (e as Error).message }); }
    try {
      const c = await call<{ raised: boolean; type: string | null; message: string }>("cheat", run.config);
      setLook({ s: c.raised ? "pass" : "fail", detail: { raised: c.type ?? "nothing", message: c.message } });
    } catch (e) { setLook({ s: "fail", note: (e as Error).message }); }
  };

  useEffect(() => {
    let live = true;
    setAcct(CANT); setReplay(CANT); setLook(CANT);
    ready.then(() => { if (live) void runAll(p.run); }, () => {});
    return () => { live = false; };
  }, [p.run.record_hash]);

  const cantNote = py.state === "error" ? py.text : `Python runtime loading: ${py.text}`;
  const withNote = (s: State) => (s.s === "cant" ? { ...s, note: cantNote } : s);
  return (
    <aside class="rail" aria-label="Integrity checks">
      <div class="sect">Integrity</div>
      <Check title="Accounting" what="realized + unrealized − (equity − initial cash), at every timestamp of the portfolio records" st={withNote(acct)} />
      <Check title="Replay" what="Replay produces identical records: re-run this config in the browser and compare record hashes." st={withNote(replay)} hash />
      <Check title="No lookahead" what="Run a strategy that reads ctx.future_bars through the real engine. It must raise AttributeError." st={withNote(look)}>
        <button class="btn small" onClick={p.goLab}>Open Lookahead Lab →</button>
      </Check>
      <button class="btn small" disabled={py.state !== "ready"} onClick={() => runAll(p.run)}>Re-run all checks</button>
      <div class="sect">Run identity</div>
      <div class="check">
        <div class="ev">
          <span>record hash</span><span class="num" title={p.run.record_hash}>{p.run.record_hash.slice(0, 16)}…</span>
          <span>seed</span><span class="num">{p.run.config.seed}</span>
          <span>window</span><span class="num">{p.run.config.start} → {p.run.config.end}</span>
        </div>
        <p class="muted small">The record hash is <b>new (UI only)</b>: SHA-256 of the canonical record serialization. It is not a manifest.json field.</p>
        <button class="btn small" onClick={() => navigator.clipboard?.writeText(p.run.record_hash)}>Copy record hash</button>
      </div>
      <div class="sect">Data provenance</div>
      <div class="check"><DataProvenanceInfo p={p.dataProv} /></div>
    </aside>
  );
}

const LABEL = { cant: "CAN'T RUN HERE", running: "RUNNING", pass: "PASS", fail: "FAIL" } as const;

function Check(p: { title: string; what: string; st: State; hash?: boolean; children?: preact.ComponentChildren }) {
  return (
    <div class="check">
      <div class="row"><h3>{p.title}</h3><span class={`badge ${p.st.s}`}>{p.st.s === "pass" ? "✓ " : p.st.s === "fail" ? "✕ " : ""}{LABEL[p.st.s]}</span></div>
      <p class="muted small">{p.what}</p>
      {p.st.note && <p class="small">{p.st.note}</p>}
      {p.st.detail && (
        <div class="ev">
          {Object.entries(p.st.detail).map(([k, v]) => (
            <><span>{k}</span><span class={`num ${p.hash ? "trunc" : ""}`} title={v}>{v}</span></>
          ))}
        </div>
      )}
      {p.children}
    </div>
  );
}
