/** Owns "What we caught": the project's real defect history, labeled by what each issue
 * actually was. Source of truth: docs/AUDIT_FINDINGS.md and docs/PROGRESS.md. */
const ITEMS = [
  {
    title: "The Sharpe \"bug\"",
    label: "Documentation defect (fabricated figures)",
    kind: "doc",
    found: "Audit, Part 1A",
    body: "The audit asked whether Sharpe was off by √252. It was not: the formula was correct and reproduced the reported value exactly. The real defect was in a Task-9 learning doc, whose report line contained figures that never came from the code. They were replaced with real reproduced values. The audit's own first explanation of the number was also wrong and was retracted.",
    refs: "AUDIT_FINDINGS 1A · decisions D31",
  },
  {
    title: "Midnight-stamped daily bars",
    label: "Latent risk, fixed later",
    kind: "risk",
    found: "Audit, Part 1B (WATCH)",
    body: "Daily bars were stamped at UTC midnight while carrying that day's close. With one data source this was harmless, but merged with intraday data the close would sort ahead of the same day's ticks, which is a future leak. It was fixed in Task 11: bars are stamped at the 16:00 ET session close, and the manifest versions the timestamp convention so verify refuses to reproduce across a change.",
    refs: "decisions D32 → D41, D42 · Task 11",
  },
  {
    title: "No margin check",
    label: "Known limitation, fixed later",
    kind: "risk",
    found: "Audit, Part 4 (LIMITATION)",
    body: "The book accepted any fill, so cash could go deeply negative and a strategy could lever arbitrarily with no financing cost. The audit called this the one real return-inflation vector. It was fixed in Task 12: the engine rejects fills that would push gross exposure above 1× equity and records them as reject records. De-risking is always allowed.",
    refs: "decisions D35 → D43 · Task 12",
  },
  {
    title: "Fixed-share position sizing",
    label: "Bug found in real-data runs",
    kind: "bug",
    found: "Task 10 Part 2, not the audit",
    body: "Running both strategies on real prices showed that a fixed 100-share order made results a function of each stock's price level, not of the strategy. Both strategies were changed to fixed-fractional notional sizing (target fraction × initial cash ÷ close), with the runner injecting initial cash.",
    refs: "PROGRESS Task 10 Part 2 · decisions D40",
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
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
