/** Owns "Strategy state at t": what the strategy knew at the playhead, read from the probe
 * snapshots of an in-browser run of this exact config. It shows knowledge; it does not
 * claim to prove no lookahead (the Lookahead Lab carries that claim). */
import { useEffect, useMemo, useState } from "preact/hooks";
import { dateOf, type RunResult } from "./data";
import { num } from "./format";
import { call } from "./py";

interface Snapshot {
  i: number;
  ts: string;
  event: Record<string, number | string>;
  ctx: { ts: string; cash: number; positions: Record<string, number> };
  state: Record<string, number | boolean | null | number[]>;
  orders: { symbol: string; side: number; qty: number; type: string; tag: string }[];
}

export function StatePanel(p: { run: RunResult; snapshots: number; i: number; setI: (i: number) => void; onPlayhead: (ts: string | null) => void }) {
  const ts = p.run.records.portfolio.ts as string[];
  const { i, setI } = p;
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const orderIdx = useMemo(() => {
    const pos = new Map(ts.map((t, k) => [t, k]));
    return [...new Set((p.run.records.order.ts as string[]).map((t) => pos.get(t)!))].sort((a, b) => a - b);
  }, [p.run]);

  useEffect(() => {
    setSnap(null);
    if (!p.snapshots) return p.onPlayhead(null);
    const k = Math.min(i, p.snapshots - 1);
    p.onPlayhead(ts[k]);
    const h = setTimeout(() => {
      call<Snapshot>("snapshot", k).then(setSnap, (e: Error) => setErr(e.message));
    }, 60);
    return () => clearTimeout(h);
  }, [i, p.snapshots, p.run]);

  const jump = (d: 1 | -1) => {
    const next = d > 0 ? orderIdx.find((k) => k > i) : [...orderIdx].reverse().find((k) => k < i);
    if (next != null) setI(next);
  };

  return (
    <section class="panel" aria-label="Strategy state at t">
      <div class="ph">
        <span class="tab">Strategy state at t</span>
        <span class="muted small">What the strategy knew at t, captured by the probe wrapper during an in-browser run</span>
      </div>
      {!p.snapshots ? (
        <p class="empty"><span class="badge cant">CAN'T RUN HERE</span> Needs the in-browser replay of this run (Integrity → Replay). It starts automatically once Python is ready.</p>
      ) : (
        <div class="pb">
          <div class="play">
            <button class="chip" onClick={() => jump(-1)} aria-label="Previous order">◀ order</button>
            <input type="range" min={0} max={p.snapshots - 1} value={i} aria-label="Playhead (event index)"
              onInput={(e) => setI(Number((e.target as HTMLInputElement).value))} />
            <button class="chip" onClick={() => jump(1)} aria-label="Next order">order ▶</button>
            <span class="num">{dateOf(ts[Math.min(i, ts.length - 1)])}</span>
            <span class="muted small num">event {i + 1}/{p.snapshots}</span>
          </div>
          {err && <p class="warn">{err}</p>}
          {snap && (
            <div class="state">
              <div class="box">
                <h4>Event at t</h4>
                <div class="kv">
                  {Object.entries(snap.event).map(([k, v]) => (
                    <><span class="kk">{k}</span><span class="num">{typeof v === "number" ? num(v, 4) : v}</span></>
                  ))}
                </div>
                <h4 style={{ marginTop: "12px" }}>Frozen ctx</h4>
                <div class="kv">
                  <span class="kk">ts</span><span class="num">{dateOf(snap.ctx.ts)}</span>
                  <span class="kk">cash</span><span class="num">${num(snap.ctx.cash, 2)}</span>
                  <span class="kk">positions</span>
                  <span class="num">{Object.keys(snap.ctx.positions).length ? Object.entries(snap.ctx.positions).map(([s, q]) => `${s} ${num(q, 4)}`).join(", ") : "flat"}</span>
                </div>
              </div>
              <div class="box">
                <h4>Strategy's own state (copied after this event)</h4>
                {Object.entries(snap.state).map(([k, v]) =>
                  Array.isArray(v) ? <Buffer name={k} values={v} /> : (
                    <div class="kv"><span class="kk">{k}</span><span class="num">{v == null ? "None" : typeof v === "number" ? num(v, 4) : String(v)}</span></div>
                  ),
                )}
              </div>
              <div class="box">
                <h4>Orders returned at t (pending)</h4>
                {snap.orders.length === 0 ? <p class="muted small">None. Nothing pending from this event.</p> : snap.orders.map((o) => (
                  <div class="kv"><span class="kk">{o.side > 0 ? "buy" : "sell"}</span><span class="num">{num(o.qty, 4)} {o.symbol} · {o.type} · {o.tag}</span></div>
                ))}
                <p class="muted small">Orders fill at the next event's open, never at t.</p>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Buffer({ name, values }: { name: string; values: number[] }) {
  const lo = Math.min(...values), hi = Math.max(...values);
  const pts = values.map((v, k) => `${(k / Math.max(values.length - 1, 1)) * 200},${hi === lo ? 12 : 22 - ((v - lo) / (hi - lo)) * 20}`).join(" ");
  return (
    <div class="buf">
      <div class="kv"><span class="kk">{name}</span><span class="num">{values.length} values · last {num(values[values.length - 1], 4)}</span></div>
      {values.length > 1 && (
        <svg viewBox="0 0 200 24" preserveAspectRatio="none" class="spark" role="img" aria-label={`${name} buffer contents`}>
          <polyline points={pts} fill="none" stroke="var(--strat)" stroke-width="1.5" vector-effect="non-scaling-stroke" />
        </svg>
      )}
    </div>
  );
}
