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
  params: Record<string, number | boolean>;
}

export interface RunResult {
  config: UiConfig;
  record_hash: string;
  metrics: Record<string, number | null>;
  record_counts: Record<Kind, number>;
  records: Record<Kind, Cols>;
  monthly?: { year: number[]; month: number[]; ret: (number | null)[] };
  warmup_bars?: number;
  first_order_bar?: number | null;
  first_order_ts?: string | null;
  periods?: Periods;
}

export interface Split { start: string; is_end: string; oos_start: string; end: string }
export interface Periods { split: Split; is: Record<string, number | null>; oos: Record<string, number | null> }
export const DEFAULT_SPLIT = { is_end: "2014-12-31", oos_start: "2015-01-02" };

/** Ranks (1 = best) by a metric, highest first; null/NaN rank last. */
export function rankBy<T>(items: T[], value: (t: T) => number | null | undefined): Map<T, number> {
  const score = (t: T) => { const v = value(t); return v == null || !Number.isFinite(v) ? -Infinity : v; };
  return new Map([...items].sort((a, b) => score(b) - score(a)).map((t, i) => [t, i + 1]));
}

export interface IndexEntry extends Omit<RunResult, "records"> {
  id: string;
  full_records?: boolean; // true only for the deployed default Run detail view
}

/** What produced the exported data (from index.json), so it can be regenerated exactly. */
export interface DataProvenance {
  git_commit: string | null;
  clean: boolean;
  uncommitted_data_affecting_changes: string[];
  data_hash: string;
  data_files: string[];
  export_script: { path: string; format_version: number; sha256: string };
  versions: Record<string, string>;
  regenerate: string;
}
export interface IndexFile { provenance: DataProvenance; runs: IndexEntry[] }

/** Where a Run detail run's records came from, and whether they match the stored native hash. */
export type Provenance =
  | { kind: "native" }
  | { kind: "live"; stored: string; got: string }
  | { kind: "custom" };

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
/** Strategies a user can pick, with their defaults. These must equal the export script's
 * params exactly (so exported runs are recognised), and are fixed a priori (decision D49). */
export const STRATEGY_PARAMS: Record<string, Record<string, number | boolean>> = {
  ma_crossover: { fast: 10, slow: 50 },
  reversal: {},
  ts_momentum: { lookback: 252, long_short: false },
  rsi_reversion: { period: 14, entry: 30, exit: 50 },
  vol_target: { window: 20, target_vol: 0.15, band: 0.1 },
};

/** Strategies the naive reference harness has a version of (Lookahead Lab only). */
export const LAB_STRATEGIES = ["ma_crossover", "reversal"];

/** Short human label for a config's strategy, e.g. "ts_momentum (L/S)" or "buy & hold 10%". */
export function strategyLabel(c: UiConfig): string {
  if (c.strategy === "buy_and_hold") return `buy & hold ${Math.round(Number(c.params.target_frac) * 100)}%`;
  if (c.strategy === "ma_crossover") return `ma_crossover ${c.params.fast}/${c.params.slow}`;
  if (c.strategy === "ts_momentum") return c.params.long_short ? "ts_momentum (L/S)" : "ts_momentum";
  return c.strategy;
}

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
  return Number(c.params.target_frac ?? 0.1);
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
