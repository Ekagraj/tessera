/** Number formatting. Gain/loss never relies on color: values carry a sign (U+2212 minus)
 * and a glyph (▲ gain, ▼ loss, ■ flat). Missing values render as "n/a", never as 0. */
export const MINUS = "−";
export type Dir = "gain" | "loss" | "flat";

export function dir(x: number | null | undefined): Dir {
  if (x == null || Number.isNaN(x) || x === 0) return "flat";
  return x > 0 ? "gain" : "loss";
}

export function glyph(x: number | null | undefined): string {
  return { gain: "▲", loss: "▼", flat: "■" }[dir(x)];
}

function signed(abs: string, x: number): string {
  return (x > 0 ? "+" : x < 0 ? MINUS : "") + abs;
}

export function pct(x: number | null | undefined, digits = 2, withSign = false): string {
  if (x == null || !Number.isFinite(x)) return "n/a";
  const s = (Math.abs(x) * 100).toFixed(digits) + "%";
  return withSign ? signed(s, x) : (x < 0 ? MINUS : "") + s;
}

/** Dollar amount; sign goes before the $ ("+$657", "−$12"). */
export function usd(x: number | null | undefined, digits = 0, withSign = false): string {
  if (x == null || !Number.isFinite(x)) return "n/a";
  const s = "$" + num(Math.abs(x), digits);
  return withSign ? signed(s, x) : (x < 0 ? MINUS : "") + s;
}

/** Compact axis money: $950k, $1.2M. */
export function usdShort(x: number): string {
  const a = Math.abs(x);
  const s = a >= 1e6 ? `$${(a / 1e6).toFixed(1)}M` : `$${Math.round(a / 1e3)}k`;
  return (x < 0 ? MINUS : "") + s;
}

export function num(x: number | null | undefined, digits = 2, withSign = false): string {
  if (x == null || !Number.isFinite(x)) return "n/a";
  const s = Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return withSign ? signed(s, x) : (x < 0 ? MINUS : "") + s;
}
