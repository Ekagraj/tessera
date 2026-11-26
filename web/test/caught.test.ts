import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ITEMS } from "../src/Caught";

describe("What we caught: every guarding test exists at its file:line", () => {
  for (const item of ITEMS) {
    for (const t of item.tests) {
      it(`${item.title}: ${t.file}:${t.line} ${t.name}`, () => {
        const lines = readFileSync(new URL(`../../${t.file}`, import.meta.url), "utf8").split("\n");
        expect(lines[t.line - 1]).toMatch(new RegExp(`^def ${t.name}\\(`));
      });
    }
  }
});
