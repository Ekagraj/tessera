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
