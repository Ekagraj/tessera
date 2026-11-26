/** Owns the UI's data shapes and the pure transforms over records (no metrics math here:
 * metrics come from tessera.metrics, natively or in Pyodide). */
export type Cols = Record<string, (number | string | null)[]>;
export type Kind = "fill" | "order" | "portfolio" | "reject";

export interface UiConfig {
  strategy: string;
  symbol: string;
  start: string;
  end: string;
  cash: number;
  seed: number;
  cost_bps: number;
  params: Record<string, number>;
}

export interface RunResult {
  config: UiConfig;
  record_hash: string;
  metrics: Record<string, number | null>;
  record_counts: Record<Kind, number>;
  records: Record<Kind, Cols>;
  monthly?: { year: number[]; month: number[]; ret: (number | null)[] };
}

export interface IndexEntry extends Omit<RunResult, "records"> {
  id: string;
}

export const SYMBOLS = ["AAPL", "MSFT", "JPM", "XOM", "KO", "NVDA"];
export const DEFAULTS: UiConfig = {
  strategy: "ma_crossover",
  symbol: "AAPL",
  start: "2005-01-03",
  end: "2024-12-31",
  cash: 100_000,
  seed: 0,
  cost_bps: 5,
  params: { fast: 10, slow: 50 },
};
export const STRATEGY_PARAMS: Record<string, Record<string, number>> = {
  ma_crossover: { fast: 10, slow: 50 },
  reversal: {},
};

/** Exported run id for a config, or null if it isn't one of the exported runs. */
export function exportedId(c: UiConfig, index: IndexEntry[]): string | null {
  const key = JSON.stringify(canon(c));
  return index.find((e) => JSON.stringify(canon(e.config)) === key)?.id ?? null;
}

function canon(c: UiConfig) {
  const params = Object.keys(c.params).sort().map((k) => [k, Number(c.params[k])]);
  return [c.strategy, c.symbol, c.start, c.end, Number(c.cash), Number(c.seed), Number(c.cost_bps), params];
}

/** The benchmark config: buy-and-hold on the same symbol/dates/cash/cost, explicit target_frac. */
export function benchConfig(c: UiConfig, targetFrac: number): UiConfig {
  return { ...c, strategy: "buy_and_hold", params: { target_frac: targetFrac } };
}

/** Exposure the strategy targets (its explicit target_frac, else the shipped default 0.10). */
export function strategyFrac(c: UiConfig): number {
  return c.params.target_frac ?? 0.1;
}

/** int-ns timestamp string -> epoch seconds (exact to the ms via BigInt; ns ts exceed 2^53). */
export function tsToSec(ts: string): number {
  return Number(BigInt(ts) / 1_000_000n) / 1000;
}

export function dateOf(ts: string): string {
  return new Date(tsToSec(ts) * 1000).toISOString().slice(0, 10);
}

export function col(c: Cols, name: string): number[] {
  return (c[name] ?? []).map((v) => (v == null ? NaN : Number(v)));
}

/** Fractional drawdown from the running peak: 0 at highs, negative below. */
export function drawdown(equity: number[]): number[] {
  let peak = -Infinity;
  return equity.map((e) => {
    peak = Math.max(peak, e);
    return e / peak - 1;
  });
}

/** Columns -> row objects (for tables). */
export function rows(c: Cols): Record<string, number | string | null>[] {
  const keys = Object.keys(c);
  const n = keys.length ? c[keys[0]].length : 0;
  return Array.from({ length: n }, (_, i) => Object.fromEntries(keys.map((k) => [k, c[k][i]])));
}

/** Last portfolio row of each calendar year (the chart's table view). */
export function yearEnds(ts: string[], values: number[][]): { year: string; values: number[] }[] {
  const out = new Map<string, number[]>();
  ts.forEach((t, i) => out.set(dateOf(t).slice(0, 4), values.map((v) => v[i])));
  return [...out].map(([year, v]) => ({ year, values: v }));
}

export async function fetchJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

export const COST_LEVELS = [0, 2, 5, 10, 20];

export type Bracket =
  | { kind: "at"; bps: number }
  | { kind: "between"; lo: number; hi: number }
  | { kind: "none"; lo: number; hi: number; above: boolean }
  | { kind: "unknown" };

/** Where strategy-minus-benchmark CAGR changes sign, stated only in terms of tested levels:
 * exactly at a tested level, between two adjacent tested levels, or nowhere in the tested
 * range. Never interpolated. `levels` must be sorted by bps. */
export function costBracket(levels: { bps: number; diff: number | null }[]): Bracket {
  const known = levels.filter((l) => l.diff != null && Number.isFinite(l.diff)) as { bps: number; diff: number }[];
  if (!known.length) return { kind: "unknown" };
  const exact = known.find((l) => l.diff === 0);
  if (exact) return { kind: "at", bps: exact.bps };
  for (let i = 1; i < known.length; i++) {
    if (Math.sign(known[i - 1].diff) !== Math.sign(known[i].diff)) return { kind: "between", lo: known[i - 1].bps, hi: known[i].bps };
  }
  return { kind: "none", lo: known[0].bps, hi: known[known.length - 1].bps, above: known[0].diff > 0 };
}

/** Index of the first portfolio row in (year, month), or -1. */
export function monthStartIndex(ts: string[], year: number, month: number): number {
  const key = `${year}-${String(month).padStart(2, "0")}`;
  return ts.findIndex((t) => dateOf(t).slice(0, 7) === key);
}

/** Tint alpha for a mosaic cell: proportional to |ret| / max |ret|, capped at maxAlpha. */
export function tintAlpha(ret: number, maxAbs: number, maxAlpha: number): number {
  if (!Number.isFinite(ret) || !maxAbs) return 0;
  return Math.min(maxAlpha, (Math.abs(ret) / maxAbs) * maxAlpha);
}
