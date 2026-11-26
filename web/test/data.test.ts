import { describe, expect, it } from "vitest";
import { benchConfig, DEFAULTS, drawdown, exportedId, rows, strategyFrac, tsToSec, yearEnds, type IndexEntry } from "../src/data";

describe("tsToSec", () => {
  it("converts int-ns strings exactly to the millisecond, beyond 2^53", () => {
    // 2005-01-03 21:00:00 UTC (the 16:00 ET session close) in ns.
    expect(tsToSec("1104786000000000000")).toBe(1104786000);
    expect(tsToSec("1104786000123456789")).toBe(1104786000.123);
  });
});

describe("drawdown", () => {
  it("is 0 at running highs and negative below the peak", () => {
    expect(drawdown([100, 110, 99, 121])).toEqual([0, 0, 99 / 110 - 1, 0]);
  });
});

describe("rows / yearEnds", () => {
  it("turns columns into row objects", () => {
    expect(rows({ a: [1, 2], b: ["x", "y"] })).toEqual([{ a: 1, b: "x" }, { a: 2, b: "y" }]);
  });
  it("keeps the last value of each calendar year", () => {
    const ts = ["1104786000000000000", "1135890000000000000", "1136235600000000000"]; // 2005-01-03, 2005-12-29, 2006-01-02
    expect(yearEnds(ts, [[1, 2, 3]])).toEqual([{ year: "2005", values: [2] }, { year: "2006", values: [3] }]);
  });
});

describe("benchmark config", () => {
  it("always passes target_frac explicitly, defaulting to the strategy's 10%", () => {
    expect(strategyFrac(DEFAULTS)).toBe(0.1);
    expect(benchConfig(DEFAULTS, 0.95).params).toEqual({ target_frac: 0.95 });
    expect(benchConfig(DEFAULTS, strategyFrac(DEFAULTS))).toMatchObject({ strategy: "buy_and_hold", params: { target_frac: 0.1 } });
  });
  it("matches exported runs on the whole config, not just the name", () => {
    const entry = { id: "x", config: { ...DEFAULTS } } as unknown as IndexEntry;
    expect(exportedId(DEFAULTS, [entry])).toBe("x");
    expect(exportedId({ ...DEFAULTS, cost_bps: 7 }, [entry])).toBeNull();
    expect(exportedId({ ...DEFAULTS, params: { fast: 10, slow: 40 } }, [entry])).toBeNull();
  });
});

describe("KPI delta semantics", () => {
  it("only return, CAGR, Sharpe and max drawdown are good/bad coloured", async () => {
    const { KPIS } = await import("../src/kpis");
    expect(KPIS.filter((k) => k.good).map((k) => k.key).sort()).toEqual(["annualized_return", "max_drawdown", "sharpe"]);
  });
});

describe("cost bracket (tested levels only, never interpolated)", async () => {
  const { costBracket, tintAlpha, monthStartIndex } = await import("../src/data");
  it("brackets a sign change between adjacent tested levels", () => {
    expect(costBracket([{ bps: 0, diff: 0.01 }, { bps: 5, diff: 0.002 }, { bps: 10, diff: -0.003 }, { bps: 20, diff: -0.01 }]))
      .toEqual({ kind: "between", lo: 5, hi: 10 });
  });
  it("reports an exact tested level", () => {
    expect(costBracket([{ bps: 0, diff: 0.01 }, { bps: 5, diff: 0 }])).toEqual({ kind: "at", bps: 5 });
  });
  it("says no crossover in range, and which side", () => {
    expect(costBracket([{ bps: 0, diff: -0.1 }, { bps: 20, diff: -0.2 }])).toEqual({ kind: "none", lo: 0, hi: 20, above: false });
  });
  it("skips levels with no result", () => {
    expect(costBracket([{ bps: 0, diff: 0.1 }, { bps: 2, diff: null }, { bps: 5, diff: -0.1 }])).toEqual({ kind: "between", lo: 0, hi: 5 });
    expect(costBracket([])).toEqual({ kind: "unknown" });
  });
  it("tints scale with magnitude and never exceed the cap", () => {
    expect(tintAlpha(0.05, 0.1, 0.5)).toBe(0.25);
    expect(tintAlpha(-0.2, 0.1, 0.5)).toBe(0.5);
    expect(tintAlpha(NaN, 0.1, 0.5)).toBe(0);
  });
  it("finds the first event of a month", () => {
    const ts = ["1135890000000000000", "1136235600000000000"]; // 2005-12-29, 2006-01-02
    expect(monthStartIndex(ts, 2006, 1)).toBe(1);
    expect(monthStartIndex(ts, 2007, 1)).toBe(-1);
  });
});

describe("cost bracket wording", () => {
  it("states a one-sided result plainly", async () => {
    const { bracketText } = await import("../src/bracket");
    expect(bracketText({ kind: "none", lo: 0, hi: 20, above: false })).toBe("Below the benchmark at every tested cost (0–20 bps).");
    expect(bracketText({ kind: "between", lo: 5, hi: 10 })).toContain("between 5 and 10 bps");
  });
  it("total return is in the strip but uncoloured", async () => {
    const { KPIS } = await import("../src/kpis");
    expect(KPIS[0]).toMatchObject({ key: "total_return", good: 0 });
  });
});

describe("rankBy and exported-run matching for the new strategies", async () => {
  const { rankBy, exportedId, STRATEGY_PARAMS, DEFAULTS, strategyLabel } = await import("../src/data");
  it("ranks highest first and puts missing values last", () => {
    const r = rankBy(["a", "b", "c", "d"], (k) => ({ a: 0.5, b: null, c: 1.2, d: NaN })[k]);
    expect([r.get("c"), r.get("a")]).toEqual([1, 2]);
    expect(new Set([r.get("b"), r.get("d")])).toEqual(new Set([3, 4]));
  });
  it("recognises an exported run whose params include a boolean", () => {
    const cfg = { ...DEFAULTS, strategy: "ts_momentum", params: { ...STRATEGY_PARAMS.ts_momentum, long_short: true } };
    const entry = { id: "ts_momentum-ls-AAPL-5", config: { ...cfg, params: { lookback: 252, long_short: true } } } as never;
    expect(exportedId(cfg, [entry])).toBe("ts_momentum-ls-AAPL-5");
    expect(exportedId({ ...cfg, params: { lookback: 252, long_short: false } }, [entry])).toBeNull();
    expect(strategyLabel(cfg)).toBe("ts_momentum (L/S)");
  });
});
