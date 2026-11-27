# Session handoff — how to continue this project

**If you are a Claude Code session picking this project up cold, read this file
first.** It tells you *what has been done*, *what to do next*, and — most importantly
— *the exact way this project is being built*, so the work continues seamlessly in
the same style. Then read the documents listed in "Orient yourself" below.

This file is kept up to date after every task. If it disagrees with `PROGRESS.md`
about status, `PROGRESS.md` is the source of truth for *what's done*; this file is
the source of truth for *how we work*.

---

## Who the user is, and how they want to work

- The user is **building this to learn** (backtesting engine as a portfolio / resume
  project). Understanding matters more than speed. They are newer to some tooling
  (git, markdown), so **explain in plain language** and don't assume jargon.
- They explicitly asked for **teaching**: for each task there is a from-scratch
  learning guide in `docs/learn/`. Keep writing these.
- **Do not do outward-facing or irreversible things without asking.** Specifically:
  never `git push` or change the GitHub remote unless they ask. Commit only when they say to.
- Recommend, don't overwhelm: give a recommendation with a short "why," not an
  exhaustive survey.

---

## Orient yourself (read in this order)

1. `CLAUDE.md` (repo root) — the house rules. Hard rules override any convenience.
2. `docs/ARCHITECTURE.md` — the **nine seams**. These interfaces are fixed; do not
   modify them without explicitly flagging it and explaining why.
3. `docs/WEEK1.md` — the task-by-task plan (Tasks 0–10) with prompts and acceptance
   tests. This is the spine of the work.
4. `docs/PROGRESS.md` — current status, a file-by-file guide, and a changelog.
5. `docs/decisions.md` — the design decisions made so far and why.
6. `docs/learn/` — the plain-language teaching guide for each completed task.

---

## Current state (update this after each task)

- **Done:** Tasks 0–9 + audit, **Task 10 Parts 1–2**, **Task 11**, and **Task 12**. Full pipeline
  works from the CLI: `tessera run` → run dir, `tessera verify` → OK, `tessera report` → metrics +
  tearsheet. `data/` now holds **real split/dividend-adjusted Stooq bars** (six tickers, 2005–2026),
  validated + all gates pass. Both strategies size by **fixed-fractional notional**. Daily bars are
  stamped at their **16:00 ET session close** (D41), closing the D32 midnight-bar leak; the manifest
  **versions that convention** so `verify` raises a loud `ConventionMismatch` on a mismatch (D42).
  The engine now enforces a **gross-leverage cap** (default 1×) — closing D35's unlimited-leverage
  hole — rejecting over-cap fills and emitting seam-6's `reject` record (D43). A **validation suite**
  (`tests/test_validation.py`, D44) checks the engine against independently computable ground truth:
  buy-and-hold vs pandas on all six symbols (match to machine precision) plus hand-derived analytic
  anchors. A `BuyAndHold` benchmark strategy was added and is now registered as `buy_and_hold`
  (it requires an explicit `target_frac`, D48). **Task 10 Part 3 (README) is done** and committed.
- **Web UI ("Tessera Terminal"), built on branch `frontend`, not pushed, not deployed** (spec:
  `docs/process/WEB_UI_PROMPT.md`; it lives in `web/`). It runs the real engine in the browser with Pyodide
  314.0.8 and opens on **Compare**, which shows several strategies as *independent runs, not a
  combined portfolio*, with an adjustable in-sample / out-of-sample split (D50), warm-up lengths
  and average gross exposure. The other pages are Run detail (metrics, equity vs benchmark, cost
  sweep, monthly mosaic, strategy state at t, integrity checks), Lookahead Lab (Tessera vs a naive
  harness in `web/reference/` that has lookahead on purpose), and What we caught.
  - Engine-side additions: `runner/build.py` (D45), `MemoryRecorder` + `metrics_from_frames`
    (D46), `record_hash` (D47), `buy_and_hold` registered with a required `target_frac` (D48),
    `runner/probe.py`, and in `metrics/`: `monthly_returns`, `period_metrics` and
    `avg_gross_exposure`.
  - Three new strategies, `ts_momentum` (long/flat or `long_short`), `rsi_reversion` and
    `vol_target`, have **fixed defaults that must never be tuned on this data** (D49). vol_target
    uses simple returns: `math.log` broke cross-platform parity (D49 amendment).
    `tests/test_strategy_determinism_rules.py` bans transcendentals, `**` and `pow()` in
    `tessera/strategy`.
  - **Parity:** `cd web && npm run parity` re-runs all 96 exported runs in Pyodide under Node.
    Records must match exactly, and do (96/96).
  - **Run it:** `cd web && npm run export` (writes `public/data` + `public/py`, gitignored), then
    `npm run dev`. Checks: `npm test` (Vitest), `npm run e2e` (Playwright on local Chrome at
    1470px and 390px; it reuses a dev server on port 5199).
- **Scheduled work (don't lose it):** **Task 11 option B** — store *calendar dates* (not raw ns) in
  `RunConfig` so a boundary is convention-stable. D42's guard *detects* the reproducibility break; B
  *cures* it. **Trigger: the next time `RunConfig` is modified, or when intraday bar-splitting lands,
  whichever comes first.** It's a seam-7 change (flag it). See D42 + PROGRESS "Deferred / scheduled".
- **Next:** the preview deploy (`vercel deploy` from `web/` **without `--prod`**; ask the user to
  run `! vercel login` first; Deployment Protection may limit the link to the user's account). The
  deploy folder is about 80 MB, mostly the 96 full-record files only Run detail uses; slim that
  first if size matters. Then the end-of-week "interview me" prompt.
- **Git:** remote `origin` → `https://github.com/Ekagraj/tessera.git`; its `main` is at `607852b`.
  Everything through Task 12, the validation suite and the README is committed on `main`. Web UI
  work is on the local branch `frontend`, which is ahead of `main` and not pushed. Push only when the user asks. Raw source CSVs
  live in `Stooq_csv/` (gitignored, like `data/`); the six installed series in `data/` are also
  gitignored.
- **Total tests passing:** 131 pytest (new files: `test_browser_ready.py` 16, `test_webapi.py` 8,
  `test_new_strategies.py` 16, `test_reference_harness.py` 6, `test_strategy_determinism_rules.py`
  18), 60 Vitest, and 11 Playwright (plus 1 phone-only screenshot test, skipped at desktop width).
  Parity: 96/96 record-identical. ruff check + mypy-strict clean. `ruff format --check` flags two files untouched by recent work
  (`data/sources/csv_bars.py`, `portfolio/accounting.py`); cause not checked, left as is.

---

## The per-task ritual (do this every task, in order)

This is the loop this session has followed. Reproduce it exactly.

1. **Decide if the task is "explain-first" or "just-implement."**
   - **Explain-first** (per CLAUDE.md): anything in `core/`, `execution/`,
     `portfolio/`, and the strategy seam (`strategy/base.py`). For these: present
     **2–3 design options with tradeoffs**, give a recommendation, and **WAIT** for
     the user's decision before writing any code. Using the `AskUserQuestion` tool to
     capture the choice (recommended option first, labelled "(Recommended)") has
     worked well.
   - **Just-implement** (per CLAUDE.md): `data/`, `metrics/`, `runner/cli.py`, tests,
     plotting. Implement directly, then show the result.
2. **Write the code and its test together**, never test-after. Keep modules under
   ~200 lines and follow the style rules below.
3. **Verify before claiming done.** Run all three checks and make them pass:
   ```
   cd /Users/ekagrajain/Desktop/Project
   . .venv/bin/activate
   python -m pytest -q          # all tests green
   ruff check .                 # clean
   mypy tessera/core tessera/execution   # strict; clean
   ```
4. **Append a `docs/decisions.md` entry** — raw material (what/alternatives/why/when
   to revisit), 4–5 sentences, written so the user can rewrite it in their own words.
5. **Write `docs/learn/taskN-<slug>.md`** — a from-scratch teaching guide in the same
   style as the existing ones: Part 0 the problem, then build up the concepts in
   plain language, a "summary you can recite" line per section, an "Answer these
   yourself" section that points to (does not spoon-feed) the answers, and a
   mini-glossary. Match the tone of `docs/learn/task1-events-and-clock.md`. **Every
   guide must include** (a) a **"Worked example with synthetic data"** section that
   hand-traces concrete made-up inputs through the logic step by step, and (b) a
   **"Which file and function did each step"** table mapping each step of that
   example to the actual `.py` file and function/type that performs it, so the guide
   doubles as a map of the codebase.
6. **Update `docs/PROGRESS.md`**: flip the tracker row to ✅, rewrite the file's row
   in the file-by-file guide from "stub" to a real description, add a changelog
   entry, and add the new learn-guide link.
7. **Update this file's "Current state"** section.
8. **Quiz the user.** Ask 3–4 skeptical-quant-interviewer questions about the design
   choices (WEEK1.md lists "You must be able to answer" questions per task — use and
   sharpen them). Offer to tell them where an answer is thin.
9. **Commit only if asked.** See commit conventions below.

---

## Style & rules that must hold (from CLAUDE.md / ARCHITECTURE.md)

- **Timestamps are integer nanoseconds** since the UTC epoch — never floats, never
  `datetime` inside the engine. Convert at the loader boundary only.
- **No look-ahead, structurally**: strategies get one event + a read-only context,
  never a collection containing the future.
- **No wall clock, no unseeded randomness**: simulated time comes from the event
  stream; randomness comes from a generator seeded by `RunConfig.seed`.
- **Strategies emit `Order`s only**; the engine owns fills, PnL, positions.
- **The engine emits records** (to a `Recorder`); it does not return a dataframe.
- **Metrics live outside the engine**, computed from a run directory after the fact.
- Python 3.11+. `dataclass(frozen=True, slots=True)` for events/orders/fills.
  `typing.Protocol` for interfaces, not ABCs. Prefer functions over classes unless
  there's genuine state. No inheritance deeper than one level. Modules under ~200
  lines. Every public function typed; every module has a docstring saying what it
  *owns*.
- **mypy strict applies only to `tessera/core` and `tessera/execution`** (the future
  Rust-port hot loop). Keep those two clean under strict.
- **Do not build speculatively.** Order-book replay, walk-forward, dashboards, the
  agent loop, the Rust core, etc. are scheduled for later — do not add them early.
  If the model starts scope-creeping, stop.
- **Do not edit the nine seams** without explicitly flagging it and justifying it.

---

## Environment specifics

- Working dir: `/Users/ekagrajain/Desktop/Project` (this *is* the repo root).
- A virtualenv exists at `.venv/` (gitignored). Activate with `. .venv/bin/activate`.
  Dev deps installed via `pip install -e ".[dev]"`. Interpreter is Python 3.11+.
- `runs/` and `data/` are gitignored working directories.
- If a tool (`pytest`/`ruff`/`mypy`) is "not found," the venv isn't active — activate
  it first.

---

## Commit conventions

- Commit **only when the user asks**. The repo has a GitHub remote (`origin`); never push,
  open PRs or change the remote unless the user asks.
- Git identity is already configured (`Ekagra <ekagraj2003@gmail.com>`).
- One logical commit per task is fine (Task 0 and Task 1 were split into two initial
  commits because the first commit necessarily included the scaffold).
- Commit message: a short imperative title like `Task N: <thing>` and a body explaining
  what and why.
- **Do NOT add a `Co-Authored-By: Claude ...` trailer.** The user does not want Claude
  listed as a contributor. A local `commit-msg` hook (`.git/hooks/commit-msg`) strips any
  such line automatically on every commit as a backstop — but do not add it in the first
  place. (Note: `.git/hooks/` is not cloned, so if the repo is re-created, reinstall the
  hook.)
- Before committing, sanity-check that `.venv/`, `runs/`, `data/`, `.DS_Store` are
  ignored (they are) and that `git status` is otherwise as expected.

---

## What "done" means for a task

All of: code + test written, `pytest`/`ruff`/`mypy` green, `decisions.md` appended,
`docs/learn/` guide written, `PROGRESS.md` and this file updated, and the user quizzed.
Only then move on (and only commit if asked).
