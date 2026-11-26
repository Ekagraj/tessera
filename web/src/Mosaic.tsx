/** Owns the monthly returns mosaic: a year × month tile grid from tessera.metrics'
 * monthly_returns. Tint encodes magnitude (capped at MAX_TINT_ALPHA for text contrast); the
 * printed signed value and ▲/▼ glyph encode direction, so colour is never the only signal. */
import { dateOf, monthStartIndex, tintAlpha, type RunResult } from "./data";
import { glyph, pct } from "./format";
import { MAX_TINT_ALPHA, T } from "./tokens";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function rgba(hex: string, a: number): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${a})`;
}

export function Mosaic({ run, onPick, current }: { run: RunResult; onPick: (i: number) => void; current: string | null }) {
  const m = run.monthly;
  if (!m || !m.year.length) return <section class="panel"><p class="empty">No monthly returns for this run.</p></section>;
  const byKey = new Map(m.year.map((y, k) => [`${y}-${m.month[k]}`, m.ret[k]]));
  const years = [...new Set(m.year)];
  const maxAbs = Math.max(...m.ret.map((r) => Math.abs(r ?? 0)));
  const ts = run.records.portfolio.ts as string[];
  const cur = current?.slice(0, 7);
  return (
    <section class="panel" aria-label="Monthly returns mosaic">
      <div class="ph">
        <span class="tab">Monthly returns</span>
        <span class="muted small">Strategy, month-end over prior month-end equity. Click a month to move the playhead there.</span>
      </div>
      <div class="pb scroll">
        <div class="mosaic" role="grid" aria-label="Monthly returns by year and month">
          <span />
          {MONTHS.map((mo) => <span class="mh">{mo}</span>)}
          {years.map((y) => (
            <>
              <span class="my num">{y}</span>
              {MONTHS.map((mo, k) => {
                const r = byKey.get(`${y}-${k + 1}`);
                if (r === undefined) return <span class="cell empty-cell" />;
                const a = r == null ? 0 : tintAlpha(r, maxAbs, MAX_TINT_ALPHA);
                const bg = r == null || r === 0 ? T.raised : rgba(r > 0 ? T.gain : T.loss, a);
                const key = `${y}-${String(k + 1).padStart(2, "0")}`;
                return (
                  <button class={`cell num ${cur === key ? "here" : ""}`} style={{ background: bg }}
                    aria-label={`${mo} ${y}: ${pct(r, 2, true)}`} title={`${mo} ${y}: ${pct(r, 2, true)}`}
                    onClick={() => { const i = monthStartIndex(ts, y, k + 1); if (i >= 0) onPick(i); }}>
                    {glyph(r)} {pct(r, 2, true).replace("%", "")}
                  </button>
                );
              })}
            </>
          ))}
        </div>
        <p class="muted small">Cells show % with sign; ▲ gain, ▼ loss, ■ flat. Current playhead month: {current ? dateOf(current).slice(0, 7) : "none"}.</p>
      </div>
    </section>
  );
}
