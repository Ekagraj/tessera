/// <reference lib="webworker" />
/** Owns the Pyodide runtime: loads Python + numpy/pandas, mounts the bars and the tessera
 * bundle, and answers calls into web/py/webapi.py. Runs off the main thread. */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs";

type Req = { id: number; method: string; args: unknown[] };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let py: any = null;
let api: Record<string, (...a: unknown[]) => string> = {};

function progress(text: string) {
  postMessage({ type: "progress", text });
}

async function init(): Promise<Record<string, number>> {
  const t0 = performance.now();
  progress("Downloading Python runtime");
  const { loadPyodide } = await import(/* @vite-ignore */ PYODIDE);
  py = await loadPyodide();
  progress("Loading numpy, pandas");
  await py.loadPackage(["numpy", "pandas", "tzdata"]);
  progress("Mounting bars and engine");
  py.FS.mkdirTree("/data");
  const symbols: string[] = ["AAPL", "MSFT", "JPM", "XOM", "KO", "NVDA"];
  await Promise.all(
    symbols.map(async (s) => {
      const buf = await (await fetch(`/data/csv/${s}.csv`)).arrayBuffer();
      py.FS.writeFile(`/data/${s}.csv`, new Uint8Array(buf));
    }),
  );
  const bundle = await (await fetch("/py/bundle.zip")).arrayBuffer();
  py.unpackArchive(new Uint8Array(bundle), "zip", { extractDir: "/bundle" });
  py.runPython(`import sys; sys.path.insert(0, "/bundle"); import webapi; webapi.DATA_DIR = "/data"`);
  const w = py.globals.get("webapi");
  api = {
    run: (ui, probe) => w.run_json(JSON.stringify(ui), Boolean(probe)),
    snapshot: (i) => w.snapshot_json(i),
    accounting: (portfolio, cash) => w.accounting_json(JSON.stringify(portfolio), cash),
    cheat: (ui) => w.cheat_json(JSON.stringify(ui)),
    naive: (ui, mode) => w.naive_json(JSON.stringify(ui), String(mode)),
    periods: (ui, portfolio, fills, split) => w.periods_json(JSON.stringify(ui), JSON.stringify(portfolio), JSON.stringify(fills), JSON.stringify(split)),
    sweep: (ui, bench, levels) => w.sweep_json(JSON.stringify(ui), JSON.stringify(bench), JSON.stringify(levels)),
  };
  return { boot_ms: performance.now() - t0 };
}

onmessage = async (e: MessageEvent<Req>) => {
  const { id, method, args } = e.data;
  try {
    const result = method === "init" ? await init() : JSON.parse(api[method](...args));
    postMessage({ id, ok: true, result });
  } catch (err) {
    postMessage({ id, ok: false, error: String((err as Error)?.message ?? err) });
  }
};
