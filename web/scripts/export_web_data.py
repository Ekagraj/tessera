"""Owns the web UI's first-paint data: real native runs exported for the browser.

Run from the repo root: `python3 web/scripts/export_web_data.py`. It writes (all generated,
gitignored):
  web/public/data/index.json        {"provenance": ..., "runs": [...]}: what produced the data
                                    (git commit, input data hash, export script version and hash,
                                    library versions) and one entry per run: config, record hash,
                                    counts, metrics, in/out-of-sample periods, warm-up, first order
  web/public/data/equity/<id>.json  compact equity series for Compare's chart (cents, display only)
  web/public/data/runs/<id>.json    full columnar records, ONLY for the default Run detail view
                                    (AAPL ma_crossover 5 bps and its 10% benchmark); every other
                                    Run detail view is computed live in Pyodide and must match the
                                    record_hash in index.json
  web/native_runs/<id>.json         full records for all runs, local only (never deployed): what
                                    scripts/parity.mjs diffs against when a hash mismatches
  web/public/data/csv/<SYM>.csv    the input bars, for in-browser re-runs
  web/public/py/bundle.zip         tessera/ + web/py + the reference harness, for Pyodide

Runs: six strategy variants (ma_crossover 10/50, reversal, ts_momentum long/flat and
long/short, rsi_reversion, vol_target, all at their fixed defaults) x six symbols x 0/5 bps,
2005-01-03 to 2024-12-31, plus a buy-and-hold benchmark for each symbol and cost at
target_frac 0.10 and 0.95, always passed explicitly. Each run carries in/out-of-sample metrics
at the default split (2014-12-31 / 2015-01-02). Every number the UI shows on first
paint comes from these files, i.e. from real program output.
"""

from __future__ import annotations

import hashlib
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
sys.path[:0] = [str(ROOT), str(WEB / "py"), str(WEB / "reference")]

import webapi  # noqa: E402

from tessera.runner.manifest import data_hash, git_commit, library_versions  # noqa: E402

# Bump when the shape or meaning of the exported files changes.
EXPORT_FORMAT_VERSION = 2
# Tracked paths whose uncommitted edits would make the export differ from its recorded commit.
DATA_AFFECTING = ["tessera", "data", "web/py", "web/reference", "web/scripts", "pyproject.toml"]


def provenance(symbols: list[str]) -> dict[str, object]:
    """What produced this data, so anyone can regenerate it exactly."""
    status = subprocess.run(
        ["git", "status", "--porcelain", "--untracked-files=no", "--", *DATA_AFFECTING],
        capture_output=True,
        text=True,
        cwd=ROOT,
        check=False,
    ).stdout.splitlines()
    script = Path(__file__)
    return {
        "git_commit": git_commit(),
        "clean": not status,
        "uncommitted_data_affecting_changes": [line[3:] for line in status],
        "data_hash": data_hash([ROOT / "data" / f"{s}.csv" for s in symbols]),
        "data_files": [f"data/{s}.csv" for s in sorted(symbols)],
        "export_script": {
            "path": script.relative_to(ROOT).as_posix(),
            "format_version": EXPORT_FORMAT_VERSION,
            "sha256": hashlib.sha256(script.read_bytes()).hexdigest(),
        },
        "versions": library_versions(),
        "regenerate": "git checkout <git_commit> && cd web && npm run export",
    }


SYMBOLS = ["AAPL", "MSFT", "JPM", "XOM", "KO", "NVDA"]
BASE = {"start": "2005-01-03", "end": "2024-12-31", "cash": 100_000.0, "seed": 0}
# Params match the UI's defaults exactly, so the UI can recognise exported runs. All fixed a priori
# (D49): never tuned on this data.
STRATEGIES = [
    ("ma_crossover", {"fast": 10, "slow": 50}),
    ("reversal", {}),
    ("ts_momentum", {"lookback": 252, "long_short": False}),
    ("ts_momentum", {"lookback": 252, "long_short": True}),
    ("rsi_reversion", {"period": 14, "entry": 30, "exit": 50}),
    ("vol_target", {"window": 20, "target_vol": 0.15, "band": 0.1}),
]
BENCH_FRACS = [0.10, 0.95]


def run_id(ui: dict) -> str:
    bps = f"{ui['cost_bps']:g}"
    if ui["strategy"] == "buy_and_hold":
        return f"buy_and_hold-{ui['params']['target_frac']:g}-{ui['symbol']}-{bps}"
    ls = "-ls" if ui["params"].get("long_short") else ""
    return f"{ui['strategy']}{ls}-{ui['symbol']}-{bps}"


def configs() -> list[dict]:
    out = []
    for symbol in SYMBOLS:
        for bps in (0.0, 5.0):
            for name, params in STRATEGIES:
                out.append(
                    {**BASE, "strategy": name, "symbol": symbol, "cost_bps": bps, "params": params}
                )
            for frac in BENCH_FRACS:
                params = {"target_frac": frac}
                out.append(
                    {
                        **BASE,
                        "strategy": "buy_and_hold",
                        "symbol": symbol,
                        "cost_bps": bps,
                        "params": params,
                    }
                )
    return out


# The only runs whose full records are deployed: the Run detail page's default view.
DEPLOYED_FULL = {"ma_crossover-AAPL-5", "buy_and_hold-0.1-AAPL-5"}


def main() -> None:
    data = WEB / "public" / "data"
    native = WEB / "native_runs"
    shutil.rmtree(data, ignore_errors=True)
    shutil.rmtree(native, ignore_errors=True)
    native.mkdir()
    (data / "runs").mkdir(parents=True)
    (data / "equity").mkdir()
    (data / "csv").mkdir()
    webapi.DATA_DIR = str(ROOT / "data")

    index = []
    for ui in configs():
        result = webapi.run(ui)
        rid = run_id(ui)
        full = webapi._dumps(result)
        (native / f"{rid}.json").write_text(full)
        if rid in DEPLOYED_FULL:
            (data / "runs" / f"{rid}.json").write_text(full)
        (data / "equity" / f"{rid}.json").write_text(webapi._dumps(webapi.equity_summary(result)))
        keys = ("config", "record_hash", "record_counts", "metrics", "periods", "warmup_bars")
        index.append(
            {k: result[k] for k in (*keys, "first_order_bar", "first_order_ts")}
            | {"id": rid, "full_records": rid in DEPLOYED_FULL}
        )
        first = result["first_order_bar"]
        assert first is None or first >= result["warmup_bars"], (rid, first)
        print(f"{rid:32s} {result['record_hash'][:12]} rejects={result['record_counts']['reject']}")
    prov = provenance(SYMBOLS)
    (data / "index.json").write_text(webapi._dumps({"provenance": prov, "runs": index}))
    if not prov["clean"]:
        print(
            "WARNING: uncommitted data-affecting changes:",
            prov["uncommitted_data_affecting_changes"],
        )
        print("         this export is NOT reproducible from its recorded commit; don't deploy it.")

    for symbol in SYMBOLS:
        shutil.copy(ROOT / "data" / f"{symbol}.csv", data / "csv" / f"{symbol}.csv")

    py = WEB / "public" / "py"
    py.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(py / "bundle.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted((ROOT / "tessera").rglob("*.py")):
            z.write(f, f.relative_to(ROOT).as_posix())
        for f in [
            WEB / "py" / "webapi.py",
            WEB / "py" / "cheat.py",
            WEB / "reference" / "naive_backtest.py",
        ]:
            z.write(f, f.name)
    assert sum(e["full_records"] for e in index) == len(DEPLOYED_FULL), "default run missing"
    print(f"{len(index)} runs exported ({len(DEPLOYED_FULL)} with deployed full records)")
    print(f"commit {prov['git_commit']} clean={prov['clean']} data_hash {prov['data_hash'][:16]}")


if __name__ == "__main__":
    main()
