/** Owns "What we caught": the project's real defect history, labeled by what each issue
 * actually was, with the tests that guard each one. Source of truth: docs/AUDIT_FINDINGS.md
 * and docs/PROGRESS.md. test/caught.test.ts checks every file:line below defines that test. */
const REPO = "https://github.com/Ekagraj/tessera/blob/607852b/";
export interface Guard { file: string; line: number; name: string; why: string }

export const ITEMS: { title: string; label: string; kind: string; found: string; body: string; refs: string; tests: Guard[]; testNote?: string }[] = [
  {
    title: "The Sharpe \"bug\"",
    label: "Documentation defect (fabricated figures)",
    kind: "doc",
    found: "Audit, Part 1A",
    body: "The audit asked whether Sharpe was off by √252. It was not: the formula was correct and reproduced the reported value exactly. The real defect was in a Task-9 learning doc, whose report line contained figures that never came from the code. They were replaced with real reproduced values. The audit's own first explanation of the number was also wrong and was retracted.",
    refs: "AUDIT_FINDINGS 1A · decisions D31",
    tests: [
      { file: "tests/test_audit.py", line: 46, name: "test_sharpe_matches_hand_computed_value", why: "pins the formula to a hand-computed value (single √252)" },
    ],
    testNote: "The defect itself was in a document, which no test can guard. The rule against it is CLAUDE.md hard rule 8.",
  },
  {
    title: "Midnight-stamped daily bars",
    label: "Latent risk, fixed later",
    kind: "risk",
    found: "Audit, Part 1B (WATCH)",
    body: "Daily bars were stamped at UTC midnight while carrying that day's close. With one data source this was harmless, but merged with intraday data the close would sort ahead of the same day's ticks, which is a future leak. It was fixed in Task 11: bars are stamped at the 16:00 ET session close, and the manifest versions the timestamp convention so verify refuses to reproduce across a change.",
    refs: "decisions D32 → D41, D42 · Task 11",
    tests: [
      { file: "tests/test_strategies_and_cli.py", line: 70, name: "test_csv_loader_stamps_bars_at_session_close", why: "bars land at 21:00 UTC in winter and 20:00 UTC in summer, not midnight" },
      { file: "tests/test_strategies_and_cli.py", line: 94, name: "test_daily_bar_does_not_leak_ahead_of_same_day_intraday", why: "merged with intraday ticks, the daily bar sorts last" },
      { file: "tests/test_runner.py", line: 144, name: "test_verify_reports_convention_mismatch_not_generic_false", why: "verify refuses to reproduce across a convention change" },
      { file: "tests/test_runner.py", line: 176, name: "test_timestamp_convention_pins_loader_behavior", why: "tripwire: changing the stamp forces a convention bump" },
    ],
  },
  {
    title: "No margin check",
    label: "Known limitation, fixed later",
    kind: "risk",
    found: "Audit, Part 4 (LIMITATION)",
    body: "The book accepted any fill, so cash could go deeply negative and a strategy could lever arbitrarily with no financing cost. The audit called this the one real return-inflation vector. It was fixed in Task 12: the engine rejects fills that would push gross exposure above 1× equity and records them as reject records. De-risking is always allowed.",
    refs: "decisions D35 → D43 · Task 12",
    tests: [
      { file: "tests/test_audit.py", line: 176, name: "test_leverage_attack_is_rejected_long_and_short", why: "the audit's 10M-notional attack, long and short, is rejected with no fill" },
      { file: "tests/test_accounting.py", line: 95, name: "test_admits_within_cap_and_rejects_beyond_on_both_sides", why: "the cap predicate on both sides" },
      { file: "tests/test_accounting.py", line: 108, name: "test_derisk_carveout_from_an_over_limit_state", why: "an over-limit account can still reduce exposure" },
      { file: "tests/test_runner.py", line: 199, name: "test_manifest_records_reject_count_affirmatively", why: "the reject count is recorded, 0 or N" },
    ],
  },
  {
    title: "Fixed-share position sizing",
    label: "Bug found in real-data runs",
    kind: "bug",
    found: "Task 10 Part 2, not the audit",
    body: "Running both strategies on real prices showed that a fixed 100-share order made results a function of each stock's price level, not of the strategy. Both strategies were changed to fixed-fractional notional sizing (target fraction × initial cash ÷ close), with the runner injecting initial cash.",
    refs: "PROGRESS Task 10 Part 2 · decisions D40",
    tests: [
      { file: "tests/test_strategies_and_cli.py", line: 42, name: "test_ma_crossover_goes_long_then_flat", why: "entry is 10,000 / 12 shares, not a fixed 100" },
      { file: "tests/test_strategies_and_cli.py", line: 55, name: "test_reversal_flips_long_to_short_with_delta_sizing", why: "notional sizing, and the flip order is the zero-crossing delta" },
    ],
  },
];

export function Caught() {
  return (
    <>
      <section class="panel"><div class="pb">
        <h1 class="h1">What we caught</h1>
        <p class="lede">The self-audit found <b>0 code bugs</b>. These four items are what actually went wrong or was at risk, each labeled by what it was and where it was found. Source of truth: <code>docs/AUDIT_FINDINGS.md</code> and <code>docs/PROGRESS.md</code>.</p>
      </div></section>
      <div class="caught">
        {ITEMS.map((it) => (
          <article class="panel" key={it.title}>
            <div class="ph"><span class="tab">{it.title}</span></div>
            <div class="pb">
              <span class={`tag ${it.kind}`}>{it.label}</span>
              <p class="muted small">Found by: {it.found}</p>
              <p>{it.body}</p>
              <p class="muted small">{it.refs}</p>
              <h4 class="guards">Guarded by</h4>
              <ul class="guards">
                {it.tests.map((t) => (
                  <li><a href={`${REPO}${t.file}#L${t.line}`} target="_blank" rel="noopener"><code>{t.file}:{t.line}</code></a> <code>{t.name}</code><br /><span class="muted small">{t.why}</span></li>
                ))}
              </ul>
              {it.testNote && <p class="muted small">{it.testNote}</p>}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
