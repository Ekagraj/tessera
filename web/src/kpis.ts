/** Owns the KPI strip's definitions: which metric, how it is formatted, and whether a
 * difference vs the benchmark has a good/bad direction. */
import { num, pct, pp, usd } from "./format";

export type Fmt = (x: number | null) => string;
// good: 1 = higher is better (coloured green/red); 0 = no inherent direction (neutral, sign only).
export const KPIS: { key: string; label: string; fmt: Fmt; dfmt: Fmt; good: 1 | 0; formula: string; kinds: ("portfolio" | "fill")[] }[] = [
  { key: "total_return", label: "Total return", fmt: (x) => pct(x), dfmt: (x) => pp(x), good: 0, formula: "E_last / E_first − 1", kinds: ["portfolio"] },
  { key: "annualized_return", label: "CAGR", fmt: (x) => pct(x), dfmt: (x) => pp(x), good: 1 , formula: "(E_last / E_first)^(252 / n) − 1, n = daily returns", kinds: ["portfolio"] },
  { key: "sharpe", label: "Sharpe", fmt: (x) => num(x, 2), dfmt: (x) => num(x, 2, true), good: 1 , formula: "mean(r) / std(r, ddof=1) × √252, r = daily equity returns", kinds: ["portfolio"] },
  { key: "max_drawdown", label: "Max DD", fmt: (x) => pct(x), dfmt: (x) => pp(x), good: 1 , formula: "min(E / running max(E) − 1)", kinds: ["portfolio"] },
  { key: "annualized_vol", label: "Vol", fmt: (x) => pct(x), dfmt: (x) => pp(x), good: 0 , formula: "std(r, ddof=1) × √252", kinds: ["portfolio"] },
  { key: "turnover", label: "Turnover", fmt: (x) => (x == null ? "n/a" : num(x, 1) + "×"), dfmt: (x) => (x == null ? "n/a" : num(x, 1, true) + "×"), good: 0 , formula: "Σ(fill price × qty) / mean(E)", kinds: ["fill", "portfolio"] },
  { key: "total_costs", label: "Costs", fmt: (x) => usd(x), dfmt: (x) => usd(x, 0, true), good: 0 , formula: "Σ fill.cost", kinds: ["fill"] },
  { key: "n_trades", label: "Fills", fmt: (x) => num(x, 0), dfmt: (x) => num(x, 0, true), good: 0 , formula: "count of fill records", kinds: ["fill"] },
];
