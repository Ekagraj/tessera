import { describe, expect, it } from "vitest";
import { MAX_TINT_ALPHA, T } from "../src/tokens";

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (c: number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a: number[], b: number[]) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const mix = (fg: string, bg: string, a: number) => rgb(fg).map((f, i) => a * f + (1 - a) * rgb(bg)[i]);

describe("WCAG contrast of the design tokens", () => {
  it.each(["text", "muted", "gain", "loss", "strat"] as const)("%s text >= 4.5:1 on panel and bg", (k) => {
    expect(ratio(rgb(T[k]), rgb(T.panel))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb(T[k]), rgb(T.bg))).toBeGreaterThanOrEqual(4.5);
  });
  it.each(["strat", "bench", "naive", "gain", "loss", "pale", "okOrange", "okSky", "okGreen", "okPurple", "okVermillion", "okYellow"] as const)("%s chart line >= 3:1 on panel", (k) => {
    expect(ratio(rgb(T[k]), rgb(T.panel))).toBeGreaterThanOrEqual(3);
  });
  it("primary text stays >= 4.5:1 on every gain/loss tint up to the max alpha", () => {
    for (const c of [T.gain, T.loss]) {
      for (let a = 0.05; a <= MAX_TINT_ALPHA + 1e-9; a += 0.05) {
        expect(ratio(rgb(T.text), mix(c, T.panel, a))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it.each(["okOrange", "okSky", "okGreen", "okPurple", "okVermillion", "okYellow", "bench", "pale"] as const)(
    "edge-tag text (bg colour) on %s >= 4.5:1", (k) => {
      expect(ratio(rgb(T.bg), rgb(T[k]))).toBeGreaterThanOrEqual(4.5);
    });
  it("the tint cap is load-bearing: gain at alpha 0.6 would fail", () => {
    expect(ratio(rgb(T.text), mix(T.gain, T.panel, 0.6))).toBeLessThan(4.5);
  });
});
