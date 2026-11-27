# Tessera

An event-driven backtesting engine for research on daily-bar strategies, built so that
**look-ahead is structurally impossible**, runs are **deterministic and reproducible**, and every
feature is an *addition* rather than a rewrite. It comes with a browser front end that runs the
**real engine** client-side and compares strategies as independent runs, with an in-sample /
out-of-sample split.

**Live demo:** https://tessera-ekagra.vercel.app

![Compare page: six strategies on AAPL as independent runs, with an in-sample / out-of-sample split](docs/images/compare.png)

The claim the project makes, and tests, is not that its example strategies make money. It is
that **the instrument reads the market correctly** and that its results are honest about
transaction costs, exposure and overfitting.

## Architecture

```mermaid
flowchart LR
  CSV[CSV daily bars] --> LOADER[CsvBarSource<br/>date to int-ns at session close]
  LOADER --> QUEUE[merge: heap k-way<br/>ordered event stream]
  CFG[RunConfig] --> ENGINE
  QUEUE --> ENGINE

  subgraph ENGINE[Engine loop — one event at a time]
    direction TB
    CLK[Clock<br/>monotonic] --> FILL[fill PAST orders<br/>at next open]
    FILL --> CAP{leverage<br/>cap ok?}
    CAP -- yes --> BOOK[Book + accounting<br/>apply fill, mark]
    CAP -- no --> REJ[reject record]
    BOOK --> STRAT[Strategy.on_event<br/>event + read-only Context]
    STRAT --> SUB[submit new orders<br/>fill on a LATER event]
  end

  ENGINE --> REC[Recorder]
  REC --> PQ[(fills / orders / portfolio / reject<br/>.parquet + manifest.json)]
  ENGINE --> MAN[Manifest: config, git commit,<br/>data hash, convention, counts]
  PQ --> MET[metrics + tearsheet<br/>computed offline]
```

### The nine seams

1. **Everything is a timestamped event** — data flows as events through a queue, never a dataframe.
2. **Strategy never touches the data store** — it gets one event plus a read-only context.
3. **Strategies emit intent (`Order`), never outcomes** — no fill prices or PnL in strategy code.
4. **Execution is a swappable interface** — `FillModel` / `CostModel` protocols.
5. **Latency exists from day one, even at zero** — orders pass through a pending queue.
6. **The engine emits a stream, it does not return a result** — it pushes to a `Recorder`.
7. **A run is a `RunConfig` in, a `Manifest` out** — the engine knows nothing about where configs come from.
8. **Metrics are computed offline** from the record stream, never inside the engine.
9. **One clock, owned by the engine** — no wall clock, no unseeded randomness.

## How it works

- **The event loop.** Each event moves a monotonic clock, fills orders submitted on *earlier*
  events (at this bar's open), applies the 1× gross-leverage check (over-cap fills become `reject`
  records), marks the book, then hands the event to the strategy. New orders can only fill on a
  later event, so same-bar look-ahead cannot happen.
- **The no-lookahead Context.** A strategy receives `on_event(event, ctx)` and nothing else. The
  context is a fresh, frozen snapshot of `ts`, `cash` and read-only `positions`, with no channel to
  the data source. History is the strategy's own rolling state. `tests/test_no_lookahead.py` proves
  a strategy that reaches for `ctx.future_bars` fails with `AttributeError`, and the web UI runs
  that same cheat live.
- **Manifest and replay.** Every CLI run writes `manifest.json` (config, git commit, input data
  hash, timestamp convention, per-kind record counts). `tessera verify <run>` re-runs the config and
  confirms the **record content** matches, refusing loudly to compare across a timestamp-convention
  change.
- **Record hash.** A SHA-256 of a canonical serialization of a run's emitted records (floats as
  `float.hex()`), in `tessera/runner/record_hash.py`. It is how a replay is checked: same config,
  same hash. It is a UI-side fingerprint, not a manifest field.
- **Pyodide parity.** The web UI runs the same Python engine in the browser (Pyodide 314.0.8).
  `web/scripts/parity.mjs` re-runs all 96 exported runs in Pyodide under Node and requires
  **identical record hashes**, and metrics within 1e-12 + 1e-9·|x|. All 96 match. To keep it that
  way, strategy code may use only correctly rounded float operations
  (`tests/test_strategy_determinism_rules.py`): `math.log` once made macOS and Pyodide disagree in
  the last bit (decision D49).
- **In-sample / out-of-sample.** Each strategy is run once over the whole window and its records
  are split at the boundary (default 2014-12-31 / 2015-01-02). Out-of-sample returns are rebased at
  the boundary equity, and fills, turnover and costs are counted per period (D50). Strategy
  parameters are fixed a priori from the literature and were never tuned on this data (D49).

## Install & run

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"

# run a backtest -> prints a run directory under runs/
tessera run --strategy ma_crossover --symbol AAPL \
    --start 2005-01-03 --end 2024-12-31 --params fast=10,slow=50 --cost-bps 5

# metrics line + a 4-panel tearsheet PNG
tessera report runs/<the-printed-path>

# re-run the config and confirm identical output
tessera verify runs/<the-printed-path>
```

Strategies: `ma_crossover` (`fast`, `slow`), `reversal`, `ts_momentum` (`lookback`, `long_short`),
`rsi_reversion` (`period`, `entry`, `exit`), `vol_target` (`window`, `target_vol`, `band`), and
`buy_and_hold` (`target_frac`, required).

**Web UI** (needs Node):

```bash
python3 web/scripts/export_web_data.py   # 96 native runs -> web/public/data
cd web && npm install && npm run dev     # http://localhost:5173
npm test && npm run e2e && npm run parity
```

**Reproducing the deployed data exactly.** The site's numbers come from
`web/public/data/index.json`, which records what produced it: the git commit, whether any
data-affecting file had uncommitted changes, the SHA-256 data hash of the six input CSVs (the same
`data_hash` CLI manifests use), the export script's format version and SHA-256, and the native
library versions. The site shows these under "Where this data came from" and in Run detail's
data provenance. To regenerate the same data, check out that commit and re-export:

```bash
git checkout <git_commit from index.json>
cd web && npm install && npm run export   # same commit + same CSVs -> same record hashes
npm run parity                            # optional: re-check every run in Pyodide
```

If data-affecting files have uncommitted changes, the export still runs, but it records
`"clean": false` and prints a warning. Data exported that way is not reproducible from its
commit and should not be deployed.

**Data.** The six daily-bar CSVs used above are committed under `data/`, so a fresh clone runs
without any download. Source: [Stooq](https://stooq.com) US daily bars, fetched 2026-08-12, for
AAPL, MSFT, JPM, XOM, KO, and NVDA, covering 2005-01-03 … 2026-08-11. They are **split- and
dividend-adjusted** (verified: NVDA's 4-for-1 (2021) and 10-for-1 (2024) splits appear as no price
move, and no single-day return across the six series falls near a split signature). `runs/` output
stays local (gitignored).

## Results

Six strategy variants and two buy-and-hold benchmarks, on six symbols, from 2005-01-03 to
2024-12-31, at 0 and 5 bps per trade. Strategies size each position to **10% of starting
capital** (fixed-fractional notional), so absolute returns are small by design. Read
**average exposure** next to any Sharpe ratio: a high Sharpe at 5% exposure is a small, steady
sleeve, not a large return.

<!-- results:start -->
*Generated by `web/scripts/readme_results.py` from 96 native runs exported by `web/scripts/export_web_data.py` (rejections across all of them: 0). Data: commit `edfdd1c7baba`, input data hash `430fd618957940b6…`, export format v2. Do not edit by hand.*

#### Momentum (`ma_crossover`, 10/50) and mean-reversion (`reversal`): cost sensitivity

| strategy | symbol | total @0 bps | total @5 bps | cost drag | Sharpe @0 | Sharpe @5 | turnover @5 | fills @5 |
|---|---|--:|--:|--:|--:|--:|--:|--:|
| `ma_crossover` | AAPL | 53.41% | 52.74% | −0.66 pp | 0.97 | 0.96 | 10.1× | 127 |
| `ma_crossover` | MSFT | 26.01% | 25.35% | −0.66 pp | 0.66 | 0.64 | 11.8× | 129 |
| `ma_crossover` | JPM | 14.41% | 13.76% | −0.65 pp | 0.29 | 0.28 | 12.4× | 129 |
| `ma_crossover` | XOM | 6.90% | 6.21% | −0.69 pp | 0.19 | 0.17 | 13.9× | 138 |
| `ma_crossover` | KO | 4.02% | 3.27% | −0.75 pp | 0.17 | 0.14 | 14.7× | 150 |
| `ma_crossover` | NVDA | 82.94% | 82.24% | −0.70 pp | 0.79 | 0.79 | 10.6× | 132 |
| `reversal` | AAPL | 21.91% | −3.47% | −25.38 pp | 0.35 | −0.04 | 514.6× | 5016 |
| `reversal` | MSFT | 24.36% | −1.53% | −25.89 pp | 0.45 | −0.01 | 546.9× | 4980 |
| `reversal` | JPM | 34.06% | 7.96% | −26.10 pp | 0.51 | 0.14 | 448.0× | 5005 |
| `reversal` | XOM | 31.14% | 5.53% | −25.61 pp | 0.62 | 0.12 | 477.0× | 5010 |
| `reversal` | KO | 8.35% | −16.90% | −25.25 pp | 0.23 | −0.44 | 537.5× | 4973 |
| `reversal` | NVDA | 54.89% | 29.00% | −25.89 pp | 0.56 | 0.31 | 473.3× | 4994 |

#### AAPL at 5 bps: in-sample 2005-01-03 → 2014-12-31, out-of-sample 2015-01-02 → 2024-12-31, ranked by in-sample Sharpe

| IS rank | strategy | warm-up | IS total | IS Sharpe | IS avg exposure | OOS total | OOS Sharpe | OOS avg exposure | OOS rank |
|--:|---|--:|--:|--:|--:|--:|--:|--:|--:|
| 1 | vol_target | 20 bars | 22.05% | 1.35 | 4.8% | 15.27% | 1.13 | 5.1% | 1 |
| 2 | ma_crossover 10/50 | 49 bars | 33.64% | 1.08 | 6.9% | 14.30% | 0.84 | 5.1% | 2 |
| 3 | ts_momentum | 252 bars | 27.77% | 0.55 | 11.3% | 17.95% | 0.54 | 9.6% | 3 |
| 4 | ts_momentum (L/S) | 252 bars | 21.75% | 0.42 | 13.0% | 12.54% | 0.36 | 11.5% | 4 |
| 5 | rsi_reversion | 14 bars | 2.48% | 0.19 | 0.6% | 4.27% | 0.31 | 1.0% | 5 |
| 6 | reversal | 1 bars | −5.80% | −0.15 | 9.8% | 2.48% | 0.10 | 10.5% | 6 |
| – | buy & hold 10% (benchmark) | 0 bars | 247.85% | 0.96 | 43.4% | 681.14% | 0.95 | 87.0% | – |
| – | buy & hold 95% (benchmark) | 0 bars | 2354.61% | 1.09 | 99.0% | 917.02% | 0.96 | 99.9% | – |

#### Did the in-sample winner hold up? (5 bps, six strategy variants per symbol)

| symbol | in-sample #1 (Sharpe) | its out-of-sample rank (Sharpe) | out-of-sample #1 (Sharpe) |
|---|---|--:|---|
| AAPL | vol_target (1.35) | 1 of 6 (1.13) | vol_target (1.13) |
| MSFT | ma_crossover 10/50 (0.61) | 2 of 6 (0.67) | vol_target (1.08) |
| JPM | rsi_reversion (0.84) | 3 of 6 (0.35) | vol_target (0.75) |
| XOM | rsi_reversion (0.44) | 3 of 6 (0.23) | ma_crossover 10/50 (0.34) |
| KO | vol_target (0.65) | 1 of 6 (0.50) | vol_target (0.50) |
| NVDA | vol_target (0.50) | 1 of 6 (1.45) | vol_target (1.45) |
<!-- results:end -->

![AAPL ma_crossover tearsheet](docs/images/aapl_ma_crossover.png)

*Tearsheet for AAPL `ma_crossover` (10/50) at 5 bps, produced by `tessera report`: equity curve, underwater drawdown, rolling 60-period Sharpe, and return distribution — the flat stretches in the equity curve are the strategy sitting out of the market (see limitations).*

### What the experiment shows

The two strategies carry a **~37× difference in cost sensitivity**, and it is entirely explained by
turnover. Momentum trades ~130 times in 20 years, so 5 bps costs it **under 0.75 pp** of total
return and it stays positive on all six symbols. Mean-reversion trades ~5,000 times, so the same
5 bps costs it **~25 pp** — enough to **flip AAPL, MSFT, and KO from positive to negative** and to
drive their Sharpe ratios through zero. The reversal edge that looks real at 0 bps is, on three of
six names, **an artifact of ignoring transaction costs**.

The lesson is methodological, and it is the reason the engine models costs and latency from day
one: a backtest that reports gross returns is not measuring a strategy, it is measuring its
turnover. (Turnover here is an *exposure* measure — roughly 20–27×/year for reversal across the six
symbols — not a cost proxy; cost is charged on notional, and the point is that high-turnover
notional accumulates cost that a gross-return backtest hides.)

## What we caught

The self-audit found **0 code bugs**. These are the four things that actually went wrong or were
at risk, labelled by what they were (sources: `docs/AUDIT_FINDINGS.md`, `docs/PROGRESS.md`):

- **The Sharpe "bug": a documentation defect.** The formula was correct and reproduced the reported
  value exactly; the figures in a Task-9 learning doc never came from the code. Guarded by
  [`test_sharpe_matches_hand_computed_value`](tests/test_audit.py#L46). The rule against it is
  CLAUDE.md hard rule 8.
- **Midnight-stamped daily bars: a latent risk, fixed in Task 11.** A daily close stamped at UTC
  midnight would sort ahead of the same day's intraday ticks. Bars are now stamped at the 16:00 ET
  session close. Guarded by
  [`test_csv_loader_stamps_bars_at_session_close`](tests/test_strategies_and_cli.py#L70),
  [`test_daily_bar_does_not_leak_ahead_of_same_day_intraday`](tests/test_strategies_and_cli.py#L94),
  [`test_verify_reports_convention_mismatch_not_generic_false`](tests/test_runner.py#L144) and
  [`test_timestamp_convention_pins_loader_behavior`](tests/test_runner.py#L176).
- **No margin check: a known limitation, fixed in Task 12.** A strategy could lever arbitrarily
  with no financing cost. The engine now rejects fills above 1× gross exposure. Guarded by
  [`test_leverage_attack_is_rejected_long_and_short`](tests/test_audit.py#L176),
  [`test_admits_within_cap_and_rejects_beyond_on_both_sides`](tests/test_accounting.py#L95),
  [`test_derisk_carveout_from_an_over_limit_state`](tests/test_accounting.py#L108) and
  [`test_manifest_records_reject_count_affirmatively`](tests/test_runner.py#L199).
- **Fixed-share sizing: a bug found in real-data runs, not by the audit.** A fixed 100-share order
  made results a function of each stock's price level. Both strategies now size by fixed-fractional
  notional. Guarded by
  [`test_ma_crossover_goes_long_then_flat`](tests/test_strategies_and_cli.py#L42) and
  [`test_reversal_flips_long_to_short_with_delta_sizing`](tests/test_strategies_and_cli.py#L55).

## Validation

The engine is checked against ground truth computable **without** it (`test_validation.py`):

- **Buy-and-hold vs pandas.** A buy-and-hold run on each of the six symbols reproduces the total
  return, annualized return, annualized volatility, and max drawdown computed directly from the
  same bars in pandas — to **machine precision (0.0)**. The only permitted discrepancy from a naive
  first-close hold is that the entry fills at the next bar's *open*, and that residual is asserted
  to equal **exactly the first overnight gap**.
- **Analytic anchors.** A constant-daily-return series where buy-and-hold equity must equal
  `initial × (1+r)^k` at every bar, and a fixed round trip whose PnL is integer-exact.

Three load-bearing invariants have dedicated tests that are never weakened to make something pass:
no look-ahead, deterministic replay, and `cash + mark-to-market == equity` at every timestamp.
All tests pass. To run each suite:

```bash
pytest                                        # engine, strategies, metrics, browser path
ruff check tessera tests web && mypy tessera/core tessera/execution   # lint + strict types
cd web && npx tsc --noEmit -p . && npm test   # TypeScript + Vitest
npm run e2e                                   # Playwright at 1470px and 390px (local Chrome)
npm run parity                                # all 96 exported runs re-run in Pyodide
```

## Honest limitations

**These make the tables above an upper bound, not a forecast:**

- **Survivorship bias — the results are inflated, and every Sharpe is an upper bound.** All six
  tickers were chosen because they are liquid large caps *today*. In 2005 nobody could have known
  NVDA would become NVDA, and the universe contains nothing that was delisted, acquired, or went to
  zero over the twenty years. Selecting the winners after the fact lifts every return and Sharpe in
  both tables; a survivorship-free universe (including the failures) would score lower. Read the
  numbers as an optimistic ceiling on what these strategies could have done, not an estimate of what
  they would have done.
- **`ma_crossover` mostly sat out 2008.** At 5 bps, `ma_crossover` (10/50) held an AAPL position
  on only **34.8% of 2008 trading days** (88 of 253). By comparison, `ts_momentum` (long/flat)
  held AAPL on 181 of 253 days (71.5%), and its long/short variant on all 253. So "20 years
  including the financial crisis" is not evidence that `ma_crossover` is robust *through* a crisis:
  it was mostly not invested during this one. Its mild twenty-year max drawdown of **−4.16%** is not
  a 2008 effect either. It ran from a peak on 2006-01-13 to a trough on **2006-08-09**, and it is
  small mainly because of the **10% sizing**: the position was never more than 20.4% of equity
  (6.0% on average). `ts_momentum`'s worst drawdown (−11.93%) also falls outside 2008, from
  2012-09-19 to 2014-01-30. Counts, dates and exposures come from each run's records.
- **10% sizing.** Every strategy sizes a position to 10% of starting capital when it enters (its
  value then drifts with the price), so returns are small and the rest of the account sits in
  cash earning nothing. That keeps the
  comparison about the signals, not leverage, but it makes absolute returns unrepresentative of a
  fully invested book, and it is why the buy-and-hold benchmarks are shown at both 10% and 95%.
- **The timestamp convention.** Daily bars are stamped at the 16:00 ET session close, converted to
  UTC. Half-day early closes are not modelled by a market calendar. The manifest records the
  convention, and `tessera verify` refuses to reproduce a run made under the earlier midnight
  convention rather than silently producing a different result.
- **One in-sample / out-of-sample split, six symbols.** The out-of-sample period is a single
  decade on the same six survivors, with positions carried across the boundary. It shows whether a
  ranking held up once; it is not walk-forward or purged cross-validation.

**Deliberately not built yet:** fills are naive (next open, fixed bps cost, no slippage or market
impact); data is daily bars only (no intraday, no order-book replay); there is no walk-forward or
purged cross-validation. Each is a scheduled addition behind a seam, not a rewrite.

## How this was built

Built with Claude Code as a coding assistant. I designed the system, wrote the specs, reviewed
every phase, and set up the verification: the self-audit, regression tests, Pyodide parity checks
and the in-sample/out-of-sample split.

## One-line summary

> Built an event-driven backtesting engine with structurally enforced point-in-time data access,
> deterministic seeded replay and manifest-based run reproducibility, plus a browser front end
> that runs the same engine via Pyodide with exact cross-platform parity; compared six strategies
> across 20 years of daily data with an in-sample / out-of-sample split and transaction-cost
> sensitivity.
