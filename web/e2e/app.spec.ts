/** End-to-end checks of every page, run at desktop (1470px) and phone (390px) widths. */
import { expect, test, type Page } from "@playwright/test";

const PY_READY = 120_000; // Pyodide downloads ~14 MB on a cold profile

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  return errors;
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "page should not scroll sideways (tables scroll inside their own panel)").toBeLessThanOrEqual(1);
}

test("each page loads without errors", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Compare strategies/ })).toBeVisible();
  await noHorizontalOverflow(page);
  for (const [hash, check] of [
    ["#run", page.getByText("Total return", { exact: true }).first()],
    ["#lab", page.getByRole("heading", { name: "Lookahead Lab" })],
    ["#caught", page.getByRole("heading", { name: "What we caught" })],
  ] as const) {
    await page.goto(`/${hash}`);
    await expect(check).toBeVisible();
    await noHorizontalOverflow(page);
  }
  expect(errors).toEqual([]);
});

test("Compare: strategies on AAPL, benchmarks always in both tables", async ({ page }) => {
  await page.goto("/#compare");
  await expect(page.getByRole("tab", { name: "Strategies on AAPL" })).toHaveAttribute("aria-selected", "true");
  const split = page.locator("table.split-table tbody tr");
  await expect(split).toHaveCount(8); // 6 strategies + 2 benchmarks
  await expect(page.locator("table.split-table tbody tr.bench")).toHaveCount(2);
  await expect(page.locator(".verdict")).toContainText("In-sample #1 by Sharpe");
  // Chart checkboxes must not remove table rows: benchmarks are unchecked by default, and
  // unchecking a strategy keeps its rows too.
  await page.getByLabel("vol_target").uncheck();
  await expect(split).toHaveCount(8);
  await expect(page.locator("section:has-text('Full period') table tbody tr")).toHaveCount(8);
  await expect(page.locator("section:has-text('Full period') table tbody tr.bench")).toHaveCount(2);
});

test("Compare: one strategy across all six symbols", async ({ page }) => {
  await page.goto("/#compare");
  await page.getByRole("tab", { name: "One strategy, all six symbols" }).click();
  const rows = page.locator("table.split-table tbody tr");
  await expect(rows).toHaveCount(6);
  for (const sym of ["AAPL", "MSFT", "JPM", "XOM", "KO", "NVDA"]) {
    await expect(rows.filter({ hasText: sym })).toHaveCount(1);
  }
});

test("Run detail: replay produces identical records (PASS)", async ({ page }) => {
  await page.goto("/#run");
  const replay = page.locator(".check", { has: page.getByRole("heading", { name: "Replay" }) });
  await expect(replay.locator(".badge")).toHaveText(/PASS/, { timeout: PY_READY });
  await expect(page.locator(".check", { has: page.getByRole("heading", { name: "Accounting" }) }).locator(".badge")).toHaveText(/PASS/);
});

test("Lookahead Lab: the cheat run raises AttributeError (PASS)", async ({ page }) => {
  await page.goto("/#lab");
  const run = page.getByRole("button", { name: "Run cheating strategy" });
  await expect(run).toBeEnabled({ timeout: PY_READY });
  await run.click();
  await expect(page.locator(".console")).toContainText("AttributeError");
  await expect(page.locator("section:has-text('Live cheat run') .badge")).toHaveText(/PASS/);
});

test("Compare landing page never downloads full-record files", async ({ page }) => {
  const runFiles: string[] = [];
  page.on("request", (r) => r.url().includes("/data/runs/") && runFiles.push(r.url()));
  await page.goto("/");
  await expect(page.locator("table.split-table tbody tr")).toHaveCount(8);
  await page.waitForTimeout(1000);
  expect(runFiles).toEqual([]);
});

test("Run detail: default view uses native records; any other view is replayed live and hash-checked", async ({ page }) => {
  await page.goto("/#run");
  await expect(page.locator(".prov")).toContainText("Strategy: exported native records", { timeout: 30_000 });
  await page.getByLabel("Symbol").selectOption("MSFT");
  await expect(page.locator(".computing")).toContainText("Computing this run live");
  const prov = page.locator(".prov");
  await expect(prov).toContainText("Strategy: ✓ replayed live, hash matches", { timeout: PY_READY });
  await expect(prov).toContainText("Benchmark: ✓ replayed live, hash matches");
  await expect(prov).not.toContainText("FAIL");
});

test("phone screenshots for review", async ({ page }, info) => {
  test.skip(info.project.name !== "phone-390", "phone only");
  for (const hash of ["compare", "run", "lab", "caught"]) {
    await page.goto(`/#${hash}`);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `test-results/phone-${hash}.png`, fullPage: false });
  }
});
