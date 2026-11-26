/** Owns the wording of a cost-sensitivity result (kept separate so it is testable). */
import type { costBracket } from "./data";

export function bracketText(b: ReturnType<typeof costBracket>): string {
  if (b.kind === "at") return `Strategy and benchmark CAGR are equal at the tested level ${b.bps} bps.`;
  if (b.kind === "between") return `Strategy CAGR crosses the benchmark's between ${b.lo} and ${b.hi} bps (adjacent tested levels; not interpolated).`;
  if (b.kind === "none") return `${b.above ? "Above" : "Below"} the benchmark at every tested cost (${b.lo}–${b.hi} bps).`;
  return "No usable results.";
}
