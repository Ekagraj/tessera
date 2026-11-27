/** Owns the "where this data came from" block: the commit, input data hash and export script
 * that produced the exported runs (index.json's provenance), and how to regenerate them. */
import type { DataProvenance } from "./data";

export function DataProvenanceInfo({ p, compact }: { p: DataProvenance | null; compact?: boolean }) {
  if (!p) return null;
  const commit = p.git_commit ? p.git_commit.slice(0, 12) : "unknown";
  return (
    <div class={compact ? "dataprov compact" : "dataprov"}>
      <div class="ev">
        <span>data commit</span>
        <span class="num trunc" title={p.git_commit ?? ""}>
          <a href={`https://github.com/Ekagraj/tessera/commit/${p.git_commit}`} target="_blank" rel="noopener">{commit}</a>
          {p.clean ? "" : " (uncommitted changes)"}
        </span>
        <span>input data hash</span><span class="num trunc" title={p.data_hash}>{p.data_hash.slice(0, 16)}…</span>
        <span>export script</span><span class="num trunc" title={p.export_script.sha256}>v{p.export_script.format_version} · {p.export_script.sha256.slice(0, 10)}…</span>
        <span>native libs</span><span class="num trunc">{Object.entries(p.versions).map(([k, v]) => `${k} ${v}`).join(", ")}</span>
      </div>
      {!p.clean && <p class="warn small">This data was exported with uncommitted changes to: {p.uncommitted_data_affecting_changes.join(", ")}.</p>}
      <p class="muted small">Regenerate exactly: <code>git checkout {commit} &amp;&amp; cd web &amp;&amp; npm run export</code></p>
    </div>
  );
}
