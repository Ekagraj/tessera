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
