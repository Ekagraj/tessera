# Prompt: Tessera web UI ("Tessera Terminal")

Paste everything below the line into a fresh Claude Code session at the repo root.

---

## Task

Build a browser UI for Tessera that runs the real engine client-side (Pyodide) and presents
results like a professional research terminal (reference: Koyfin dashboards, QuantConnect
backtest results, Portfolio Visualizer; screenshots in `ImagesUI/`). Take layout ideas from them,
not their branding. The UI's differentiator is **provenance**: every number on screen can show
where it came from, and the engine's three invariants are visible checks backed by real
computation.

Read first, in order: `CLAUDE.md`, `docs/process/SESSION_HANDOFF.md`, `docs/ARCHITECTURE.md`,
`docs/PROGRESS.md`, `docs/AUDIT_FINDINGS.md`, `docs/decisions.md` (D32–D44).

## What this task overrides in CLAUDE.md (and what it does not)

| CLAUDE.md rule | This task |
|---|---|
| "The dashboard" is on the don't-build list | **Overridden.** This task authorizes it, in `web/` only. |
| One component per session | **Overridden** for this scope only: `web/`, plus the small `runner/` and `metrics/` changes listed below, plus wiring `BuyAndHold` into `runner/cli.py`. Nothing else. |
| Ask before adding dependencies | **Pre-approved, frontend only:** Vite, TypeScript, Preact, uPlot, Pyodide, Vitest, Playwright. No new Python deps. Anything else: ask. |
| Explain before implementing in `core/`, `execution/`, `portfolio/` | **Not overridden.** Do not touch those directories. If you find you need to, stop and explain why. |
| Quiz me at the end | **Kept.** End with 3–4 skeptical-interviewer questions on the browser architecture and parity design. |
| Decision log | **Kept.** Give me raw material for `docs/decisions.md` entries (Pyodide vs server, parity tolerance, benchmark exposure, record hash, strategy probe). I write the final wording. |
| Hard rule 8 (no fabricated numbers) | **Kept, and it applies to the UI.** Every number on screen is computed from records at runtime or loaded from files a script generated from real runs. No hardcoded example figures in UI copy, README or tests' expected values. Where a number isn't available yet, show `[not yet run]`. |

## Allowed refactors for running in the browser

Pyodide's pyarrow support is unreliable, and `tessera/runner/manifest.py` imports `pyarrow` at
module load. You may make **small** changes in `tessera/runner/` and `tessera/metrics/` so the
engine runs without pyarrow in the browser, for example:

- move the `pyarrow` import in `manifest.py` inside the functions that need it;
- add an in-memory recorder that implements the existing `Recorder` protocol;
- let metrics accept records from memory as well as from a run directory.

Conditions: no seam interface changes (if one seems necessary, stop and flag it); all existing
tests pass unchanged; a new test shows the native run produces identical records and metrics
before and after your refactor.

## Benchmark

- Wire `BuyAndHold` into the CLI's strategy registry as `buy_and_hold`.
- **Default benchmark = matched exposure:** buy-and-hold at the same `target_frac` as the
  strategy under test (0.10 for the shipped strategies). Label it
  "Buy & hold, same exposure (10%)" using the actual value.
- Optional toggle labeled **"Buy & hold 95% (cap headroom)"** at `target_frac=0.95`. Never label
  it "fully invested". Do not relax the leverage cap.
- 95% does **not** guarantee the entry fill is admitted. The order is sized at the prior close
  and fills at the next open, so with zero cost it is rejected whenever the first fill's open
  exceeds the prior close by more than `1/0.95 − 1` (about 5.3%); costs lower that threshold
  slightly. The UI must read the `reject` records for every benchmark run and show the reject
  count next to the benchmark label whenever it's non-zero, with a note that a rejected entry
  means the benchmark never entered. Never assume the count is zero.

## The no-lookahead comparison

Tessera has **no unsafe mode** and must not gain one. Do not add a lookahead path, flag, or
switch anywhere in `tessera/`. The "unprotected" side is a small, separate reference harness at
`web/reference/naive_backtest.py`: a vectorized pandas backtest that fills on the same bar's
close it computed the signal from. Its header and every UI surface showing it must say
**"Naive reference harness, not Tessera. Contains lookahead on purpose."** Its numbers are
computed live, never hardcoded.

The Lookahead Lab is the **only** UI surface that claims to demonstrate no lookahead.

## The "What we caught" page

Use `docs/AUDIT_FINDINGS.md` and `docs/PROGRESS.md` as the source of truth, not this prompt and
not any summary you've seen. Label each issue by what it actually was. The audit found **0 code
bugs**. As I understand it, the history is as follows (check each against the docs and correct me
if I'm wrong):

1. **Sharpe "bug"**: not a code bug. The formula was correct; the numbers in a Task-9 doc were
   made up. Label: *documentation defect (fabricated figures)*.
2. **Midnight-bar stamping**: latent leak flagged by the audit (WATCH, D32), fixed later in
   Task 11 (D41, D42). Label: *latent risk, fixed later*.
3. **No margin check**: limitation flagged by the audit (D35), fixed later in Task 12 (D43).
   Label: *known limitation, fixed later*.
4. **Fixed-share sizing**: found during real-data runs in Task 10 Part 2, **not by the audit**.
   Label: *bug found in real-data runs*.

Never call this "four defects found by the audit."

## Parity: what "match" means

- **Records: exact.** For the canonical grid (both strategies × six symbols × 0 and 5 bps,
  2005-01-03 to 2024-12-31), the Pyodide run's records must equal the native CPython run's
  row for row, column for column, with floats bit-identical. Compare via the record hash below.
  A mismatch is a failure: stop and report it.
- **Metrics: tolerance.** Pyodide ships different numpy/pandas builds, so derived metrics may
  differ in the last bits. Pass if `|a − b| ≤ 1e-12 + 1e-9·|b|`. Report every metric's max
  absolute difference in a table, even when all pass. Exceeding the tolerance is a failure.
- Don't stop over sub-tolerance metric noise. Do stop over any record difference.

## Record hash (new; not part of the existing manifest)

`manifest.json` today has `data_hash` (input data) and `git_commit`, but **no hash of a run's
output**. This task defines a new one, `record_hash`. Label it **"record hash (new, UI only)"**
wherever it appears, and don't present it as a manifest field. Do not add it to
`manifest.json` in this task.

Definition: SHA-256 (lowercase hex) of the UTF-8 bytes of this canonical serialization:

1. Take the records **as emitted to the recorder** (the payload dicts, captured by the in-memory
   recorder), not re-read from parquet, because parquet round-trips can turn `None` into NaN and
   ints into floats.
2. Group by record kind. Emit kinds in sorted order (`fill`, `order`, `portfolio`, `reject`);
   include a kind with zero records as just its header line.
3. For each kind, write a header line `#<kind>\n`, then one line per record, in emission order.
4. Each record line is a JSON object with keys sorted, separators `,` and `:`, no whitespace,
   `ensure_ascii=False`, then `\n`. Value encoding: `float` → the string from `float.hex()`
   (exact, platform-independent; NaN → `"nan"`, infinities → `"inf"`/`"-inf"`); `int` → JSON
   integer; `bool` → JSON `true`/`false`; `None` → `null`; `str` → JSON string.

Implement it once in Python (`web/py/record_hash.py` or the runner, your choice) and use the
same function natively and in Pyodide. Test it on a tiny hand-built record list whose expected
serialization is written out in the test.

## Replay wording

`verify` compares output records, not library versions (D34). UI copy says **"Replay produces
identical records"**, never "bit-for-bit reproducible environment" or similar.

## Defaults

- Date range: **2005-01-03 to 2024-12-31**, so the UI matches the README tables.
- Symbol AAPL, strategy `ma_crossover` (fast=10, slow=50), cost 5 bps, seed 0, cash 100,000.

## Design references (`ImagesUI/`)

The Portfolio Visualizer and Koyfin web pages weren't fetched. Design input came from these five
screenshots:

- `backtest-result-page-top.png` (QuantConnect backtest): the KPI strip across the top; panels
  with time-range chips (1m/3m/1y/All); an equity pane stacked over a drawdown pane; the
  "Research Guide" side panel, which became the Integrity rail.
- `view-live-results-1.png` (QuantConnect live results): the bottom ledger tabs
  (Holdings/Orders/Logs/Code), which became Fills/Orders/Rejects/Positions/Records/Manifest;
  event markers on the equity timeline, which became fill and reject markers.
- `dahboard-table.png` (Koyfin dashboard): the dark shell; the left nav with keyboard-shortcut
  chips; panel titles as tabs on the panel's top edge; the dense table with sparklines, which
  became the Compare table; the `/` search, which became the command palette.
- `Start_Here_Left_bar.png` (Koyfin Today's Markets): normalized performance with range chips and
  colored right-edge value labels; the Value/Core/Growth factor grid with numbers printed inside
  tinted cells, which became the monthly mosaic cell style.
- `145294_after.png` (TradingView-style chart): a near-black chart canvas and stacked panes
  sharing one x-axis with a linked crosshair. The counter-example is its saturated multi-color
  indicators, which this design avoids.

## Design direction: "Tessera Terminal"

The look is dark, dense, and calm: a research terminal, not a crypto app. The name means a mosaic
tile, so the visual motif is the **tile**: a square hairline grid, square heatmap cells and a 2×2 tile
glyph as the logo.

**Tokens**
- Background `#0A0C10`, panel `#11151C`, raised `#161B24`, hairline `#1F2632`.
- Text `#E6E9EF`, muted `#8A93A3`.
- One accent, used only for "the strategy": saffron `#F5B841`. Benchmark: slate `#7C8DA6`.
  Naive harness: dashed, muted violet `#A78BFA`.
- Gain `#3FB68B`, loss `#E5484D`.
- Type: Inter for UI, JetBrains Mono for every number, `font-variant-numeric: tabular-nums`.
  Self-host the fonts.
- 8px grid, 4px radius, 1px borders, no shadows, no gradients. Panel headers are small-caps tabs
  on the panel's top edge (Koyfin-style).

**Gain/loss encoding (accessibility)**
- Color is never the only signal. Every gain/loss value carries an explicit sign (`+`/`−`, using
  U+2212 for minus) **and** a glyph (`▲` gain, `▼` loss, `■` flat), in tables, KPIs, tooltips
  and mosaic cells alike.
- Mosaic cells: the tint encodes magnitude, and the printed signed value encodes direction. Cell
  text is always the primary text color `#E6E9EF`, never muted. Tints are the gain/loss color
  over the panel at **alpha ≤ 0.5**. Pre-check (WCAG formula, run while writing this prompt):
  primary text on the gain tint is 5.57:1 at alpha 0.5 but 4.49:1 at 0.6, which fails. Muted
  text fails on tints from alpha 0.3. Loss `#E5484D` on the panel is 4.67:1, which passes, but
  only just.
- Contrast: body text and every number at least 4.5:1 against its actual background (including
  tinted cells); chart lines and markers at least 3:1 against the panel. Add a Vitest test that
  computes WCAG contrast ratios for the token pairs and mosaic tint steps and fails below these
  thresholds. Also check the mosaic with a deuteranopia simulation and report what you saw.

**Layout (1440px wide; collapses to a single column under 900px)**

```
┌ ▦ tessera │ / command palette │ AAPL · ma_crossover 10/50 · 5bps │ ▶ Run │ record hash (new) ┐
├──────────┬───────────────────────────────────────────────────────────────┬──────────────┤
│ CONFIG   │ KPI STRIP: CAGR · Sharpe · Max DD · Vol · Turnover · Costs ·   │ INTEGRITY    │
│ symbol   │ Trades (each: strategy value, Δ vs benchmark, hover = receipt) │ each check is│
│ strategy ├───────────────────────────────────────────────┬───────────────┤ a computation│
│ params   │ EQUITY vs BENCHMARK  [lin|log] [1Y 5Y 10Y All]│ COST          │ with result: │
│ cost bps │ right-edge labels, fill/reject markers        │ SENSITIVITY   │ PASS / FAIL /│
│ dates    ├───────────────────────────────────────────────┤ real runs only│ CAN'T RUN    │
│ seed     │ UNDERWATER (drawdown), shared crosshair       │ bracketed     │ HERE         │
│ cash     ├───────────────────────────────────────────────┴───────────────┤ ──────────── │
│          │ MONTHLY RETURNS MOSAIC: year × month tiles, signed values     │ MANIFEST     │
│ g r  run │ in cells, click a tile to move the playhead there             │ data hash    │
│ g c  cmp │                                                               │ seed, commit │
│ g l  lab ├───────────────────────────────────────────────────────────────┤ convention   │
│          │ STRATEGY STATE AT t: ▶ ━━━━━━●──── playhead                    │              │
│          │ frozen ctx · rolling buffers · pending orders (fill next open)│              │
│          ├───────────────────────────────────────────────────────────────┤              │
│          │ [Fills] [Orders] [Rejects] [Positions] [Records] [Manifest]    │              │
│          │ dense ledger, sticky header, mono numerals, CSV export        │              │
└──────────┴───────────────────────────────────────────────────────────────┴──────────────┘
```

**Signature features (each one has to be useful, not decorative)**
1. **Receipts.** Hover or focus any KPI to see its formula, the record kinds and row count it came
   from, and the record hash (labeled new). This is where the provenance differentiator shows up.
2. **Strategy state at t (playhead).** Scrubbing precomputed charts proves nothing, because a
   leaky backtest's charts scrub the same way. So the playhead shows **what the strategy actually
   knew at time t**, captured during the run:
   - the frozen `Context` it received (`ts`, `cash`, `positions`);
   - its rolling state (for `MaCrossover`, the `_fast`/`_slow` buffers and the two averages;
     for `Reversal`, `_prev_close`);
   - the orders it returned at t, shown as **pending**, to fill at the next event's open.

   Capture it with a **probe wrapper** that implements the existing `Strategy` protocol outside
   `core/`: it delegates to the real strategy and snapshots the event, ctx, the strategy's
   instance state (deques copied to lists) and the returned orders into a separate probe
   stream, never into the run's records. Required test: a run with the probe produces the same
   record hash as a run without it. If memory is a concern, snapshot every N events and re-run
   forward deterministically to t.

   Copy must describe this as "what the strategy knew at t". It must **not** claim the panel
   demonstrates no lookahead; the Lookahead Lab carries that claim. If the probe turns out to be
   infeasible, rename the panel **"Timeline"**, show only records up to t, and drop any
   strategy-knowledge language.
3. **Cost sensitivity.** Never show a single interpolated "breakeven bps". Two allowed forms,
   both built only from runs that actually happened:
   - **Bracket:** run a fixed grid (0, 2, 5, 10, 20 bps). Show every tested level's result, and
     state the crossover as "between X and Y bps", where X and Y are adjacent tested levels with
     the strategy-minus-benchmark CAGR changing sign. If no sign change happens: "no crossover
     between 0 and 20 bps".
   - **Bisection:** start from a bracket and bisect with real runs to a stated width (e.g. 0.5
     bps). Show every tested level in a table and on the chart, and report the final bracket,
     not a point.

   The fan of equity curves shows only tested levels.
4. **Monthly returns mosaic.** A year × month tile heatmap, which is also the brand visual. Signed
   values are printed in the cells (see accessibility). Clicking a tile moves the playhead to that
   month.
5. **Integrity rail.** Each check has three states: **PASS**, **FAIL** or **CAN'T RUN HERE**.
   Each one shows its computed evidence, and nothing is a static checkmark. If a check can't run
   in the current environment (e.g. Pyodide not loaded yet), it says so rather than showing a
   pass.
   - **Accounting:** from the portfolio records, compute at every timestamp
     `realized_pnl + unrealized_pnl − (equity − initial_cash)`. Show the max absolute residual,
     the timestamp where it occurs, and the tolerance (state it, e.g. `1e-6 · initial_cash`).
     PASS only if the max is within tolerance.
   - **Determinism:** re-run the config in-browser, compute the record hash, and compare it to
     the stored hash for that run (from the native export). Show both hashes, truncated, with
     copy buttons. Copy: "Replay produces identical records."
   - **No lookahead:** run the repo's cheating strategy (`CheatByPeekingFuture` from
     `tests/test_no_lookahead.py`, or an identical copy in `web/py/`) live through the real
     engine and show the actual `AttributeError` type and message it raised. PASS only if
     that exception was actually caught in this session; if it ran without raising, FAIL.
     Link to the Lookahead Lab.
6. **Lookahead Lab** (second page). Tessera vs the naive reference harness side by side, both
   computed live, with the harness clearly labeled as above. It also hosts the live cheating
   strategy run and its traceback.
7. **Compare** (third page). Pick up to 4 runs (e.g. the canonical grid) and view normalized
   equity with Koyfin-style right-edge labels plus a sortable metrics table with sparklines.
8. **Command palette** (`/`). Jump to symbol, strategy, page or panel. Every action reachable by
   keyboard.

**Loading**
- First paint uses records exported by `web/scripts/export_web_data.py` from **native** runs of
  the canonical grid, with each run's record hash. These are real program output, so rule 8
  holds, and the page is useful before Pyodide boots. Integrity checks that need Pyodide show
  CAN'T RUN HERE until it's ready.
- Pyodide boots in the background with a visible progress state. Once ready, reruns with new
  config happen in-browser. The first in-browser run of a canonical config is compared against
  the exported record hash, which doubles as the parity check.
- Accessibility: see the gain/loss encoding above. Also: visible focus rings, every chart has a
  table view, and respect `prefers-reduced-motion`.

Not in scope: light theme, accounts, server backend, saving runs, mobile-first design, any strategy
beyond the three that exist.

## Build order (Phase 3 follows it strictly)

Build each step completely, with its tests, before starting the next:

- **(a)** Main run view: KPI strip, equity vs benchmark (including the reject count), drawdown,
  and the fills/orders/rejects ledger.
- **(b)** Replay/verify: the record hash, the determinism check, the accounting check and the
  strategy-state playhead.
- **(c)** Lookahead Lab: the naive harness and the live cheating-strategy run.
- **(d)** "What we caught" page.
- **STOP.** Show me (a)–(d) running locally and wait for my approval.
- **(e)** Only after approval: cost sensitivity, monthly mosaic and receipts. Compare and the
  command palette come after that, only if I ask.

## Phases

1. **Plan.** Read the docs, then reply with the file list you'll touch and any seam you think you
   need to change (expected: none). Wait for my go-ahead.
2. **Browser-ready engine.** Make the `runner/`/`metrics/` refactors, the record hash and the
   probe wrapper, and wire `buy_and_hold` into the CLI, with tests written alongside the code.
   The full Python suite passes, and ruff and mypy-strict are clean.
3. **UI in `web/`**, built in the build order above, including the stop after (d).
4. **Verification, Python and frontend:**
   - full pytest suite (`test_no_lookahead`, `test_determinism` and `test_accounting` must
     not be weakened);
   - native-vs-Pyodide parity test on the canonical grid, as defined above;
   - probe test: the record hash is identical with and without the probe;
   - Vitest unit tests for the frontend's data transforms (record parsing, drawdown, monthly
     mosaic bucketing, cost-bracket detection from tested levels) and the contrast test;
   - Playwright: load the page, run a backtest, scrub the playhead, run each integrity check,
     run the Lookahead Lab, then check that no number in the DOM is a hardcoded literal in
     source.
5. **Preview deploy.**
   - Git: this repo has a remote, `origin` → `https://github.com/Ekagraj/tessera.git`, whose
     `main` is at `607852b`. **Do not push, commit or open PRs** unless I ask. The deploy does
     not need git.
   - Before deploying, ask me to run `! vercel login` myself. Don't try to authenticate.
   - Deploy with `vercel deploy` from `web/`, **without `--prod`**, and give me the preview URL.
   - Vercel Deployment Protection may block the preview link for anyone not logged in to my
     Vercel account. The preview is for my review only; don't change protection settings or
     describe the link as public.

## Report back

- What changed in `runner/`/`metrics/`, and the test that proves results are identical.
- The parity table: records equal yes/no (record hashes), and the max abs diff for each metric.
- **First-load size** (app JS/CSS gzipped, Pyodide + wheels downloaded) and **cold-start time**
  (page load until the first in-browser run completes), measured, with the method and machine
  stated. If you didn't measure something, say `[not yet run]`.
- Contrast test results and the deuteranopia check.
- Anything skipped or not verified.
- Decision-log raw material, then the quiz.
