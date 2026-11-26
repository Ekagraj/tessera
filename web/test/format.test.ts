import { describe, expect, it } from "vitest";
import { glyph, MINUS, num, pct } from "../src/format";

describe("gain/loss never relies on color alone", () => {
  it("signs and glyphs", () => {
    expect(pct(0.0123, 2, true)).toBe("+1.23%");
    expect(pct(-0.0123, 2, true)).toBe(`${MINUS}1.23%`);
    expect([glyph(1), glyph(-1), glyph(0)]).toEqual(["▲", "▼", "■"]);
  });
  it("uses U+2212 for negatives and n/a for missing values (never 0)", () => {
    expect(num(-2.5, 1)).toBe(`${MINUS}2.5`);
    expect(pct(null)).toBe("n/a");
    expect(num(NaN)).toBe("n/a");
  });
});

describe("money", () => {
  it("puts the sign before the dollar sign", async () => {
    const { usd, usdShort } = await import("../src/format");
    expect(usd(657, 0, true)).toBe("+$657");
    expect(usd(-12.5, 2, true)).toBe(`${MINUS}$12.50`);
    expect(usdShort(2_700_000)).toBe("$2.7M");
    expect(usdShort(950_000)).toBe("$950k");
  });
});

describe("deltas", () => {
  it("differences between percentages are in pp", async () => {
    const { pp } = await import("../src/format");
    expect(pp(-0.1584)).toBe(`${MINUS}15.84 pp`);
    expect(pp(0.00144, 3)).toBe("+0.144 pp");
  });
  it("colours good/bad only where direction means something", async () => {
    const { deltaClass } = await import("../src/format");
    expect(deltaClass(0.02, 1)).toBe("gain");
    expect(deltaClass(-0.02, 1)).toBe("loss");
    expect(deltaClass(-0.02, 0)).toBe("flat"); // e.g. lower vol: neutral, not red
    expect(deltaClass(500, 0)).toBe("flat"); // e.g. higher costs: neutral, not green
  });
});
