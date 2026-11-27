// Native-vs-Pyodide parity for every exported run (spec: docs/process/WEB_UI_PROMPT.md, "Parity").
// Records: exact (record_hash equal). Metrics, including in/out-of-sample period metrics:
// |a-b| <= 1e-12 + 1e-9*|b|. Warm-up length and first-order bar: exact.
// On a record mismatch, prints which kinds/columns/rows differ, then exits 1.
import { loadPyodide } from "pyodide";
import { readFileSync, readdirSync } from "node:fs";

const PUB = new URL("../public/", import.meta.url);
const { provenance, runs: index } = JSON.parse(readFileSync(new URL("data/index.json", PUB)));
console.log(`data: commit ${provenance.git_commit} clean=${provenance.clean} data_hash ${provenance.data_hash.slice(0, 16)} export v${provenance.export_script.format_version}`);
const t0 = performance.now();
const py = await loadPyodide();
await py.loadPackage(["numpy", "pandas", "tzdata"], { messageCallback: () => {} });
py.FS.mkdirTree("/data");
for (const f of readdirSync(new URL("data/csv/", PUB))) {
  py.FS.writeFile(`/data/${f}`, readFileSync(new URL(`data/csv/${f}`, PUB)));
}
py.unpackArchive(new Uint8Array(readFileSync(new URL("py/bundle.zip", PUB))), "zip", { extractDir: "/bundle" });
py.runPython(`import sys; sys.path.insert(0, "/bundle"); import webapi; webapi.DATA_DIR = "/data"`);
const versions = py.runPython(`import sys, numpy, pandas; f"python {sys.version.split()[0]}, numpy {numpy.__version__}, pandas {pandas.__version__}"`);
console.log(`Pyodide ${py.version}: ${versions}  (boot ${((performance.now() - t0) / 1000).toFixed(1)}s)`);

const runJson = py.globals.get("webapi").run_json;
const tol = (a, b) => 1e-12 + 1e-9 * Math.abs(b);
const maxDiff = {};
let recordFailures = 0, metricFailures = 0;
for (const entry of index) {
  const t = performance.now();
  const got = JSON.parse(runJson(JSON.stringify(entry.config)));
  const ms = performance.now() - t;
  const sameHash = got.record_hash === entry.record_hash;
  let worst = 0;
  const pairs = [
    ...Object.entries(entry.metrics).map(([k, b]) => [k, b, got.metrics[k]]),
    ...["is", "oos"].flatMap((p) => Object.entries(entry.periods[p]).map(([k, b]) => [`${p}.${k}`, b, got.periods[p][k]])),
  ];
  for (const f of ["warmup_bars", "first_order_bar"]) {
    if (got[f] !== entry[f]) { metricFailures++; console.log(`  FAIL ${entry.id} ${f}: native ${entry[f]} pyodide ${got[f]}`); }
  }
  for (const [k, b, a] of pairs) {
    const d = a === null && b === null ? 0 : a === null || b === null ? Infinity : Math.abs(a - b);
    maxDiff[k] = Math.max(maxDiff[k] ?? 0, d);
    worst = Math.max(worst, d);
    if (!(d <= tol(a, b ?? 0))) { metricFailures++; console.log(`  METRIC FAIL ${entry.id} ${k}: native ${b} pyodide ${a}`); }
  }
  console.log(`${entry.id.padEnd(30)} records ${sameHash ? "EQUAL" : "DIFFER"}  max metric |diff| ${worst.toExponential(2)}  (${ms.toFixed(0)} ms)`);
  if (!sameHash) {
    recordFailures++;
    const native = JSON.parse(readFileSync(new URL(`../native_runs/${entry.id}.json`, import.meta.url))).records;
    for (const kind of Object.keys(native)) {
      for (const col of new Set([...Object.keys(native[kind]), ...Object.keys(got.records[kind])])) {
        const x = native[kind][col] ?? [], y = got.records[kind][col] ?? [];
        const rows = [];
        for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) rows.push(i);
        if (rows.length) console.log(`  ${kind}.${col}: ${rows.length} rows differ (lengths ${x.length}/${y.length}); first: row ${rows[0]} native=${x[rows[0]]} pyodide=${y[rows[0]]}`);
      }
    }
  }
}
console.log("\nmax |diff| per metric across all runs:");
for (const [k, d] of Object.entries(maxDiff)) console.log(`  ${k.padEnd(18)} ${d.toExponential(2)}`);
console.log(`\n${index.length} runs: ${index.length - recordFailures} record-identical, ${recordFailures} differ; metric tolerance failures: ${metricFailures}`);
process.exit(recordFailures || metricFailures ? 1 : 0);
