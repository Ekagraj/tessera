/** Owns the KPI strip's definitions: which metric, how it is formatted, and whether a
 * difference vs the benchmark has a good/bad direction. */
import { num, pct, pp, usd } from "./format";

export type Fmt = (x: number | null) => string;
// good: 1 = higher is better (coloured green/red); 0 = no inherent direction (neutral, sign only).
export const KPIS: { key: string; label: string; fmt: Fmt; dfmt: Fmt; good: 1 | 0 }[] = [
  { key: "annualized_return", label: "CAGR", fmt: (x) => pct(x), dfmt: (x) => pp(x), good: 1 },
  { key: "sharpe", label: "Sharpe", fmt: (x) => num(x, 2), dfmt: (x) => num(x, 2, true), good: 1 },
  { key: "max_drawdown", label: "Max DD", fmt: (x) => pct(x), dfmt: (x) => pp(x), good: 1 },
  { key: "annualized_vol", label: "Vol", fmt: (x) => pct(x), dfmt: (x) => pp(x), good: 0 },
  { key: "turnover", label: "Turnover", fmt: (x) => (x == null ? "n/a" : num(x, 1) + "×"), dfmt: (x) => (x == null ? "n/a" : num(x, 1, true) + "×"), good: 0 },
  { key: "total_costs", label: "Costs", fmt: (x) => usd(x), dfmt: (x) => usd(x, 0, true), good: 0 },
  { key: "n_trades", label: "Fills", fmt: (x) => num(x, 0), dfmt: (x) => num(x, 0, true), good: 0 },
];
