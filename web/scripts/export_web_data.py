"""Owns the web UI's first-paint data: real native runs exported for the browser.

Run from the repo root: `python3 web/scripts/export_web_data.py`. It writes (all generated,
gitignored):
  web/public/data/index.json       one entry per run: config, record hash, counts, metrics
  web/public/data/runs/<id>.json   that run's columnar records
  web/public/data/csv/<SYM>.csv    the input bars, for in-browser re-runs
  web/public/py/bundle.zip         tessera/ + web/py + the reference harness, for Pyodide

Runs: the README grid (ma_crossover 10/50 and reversal x six symbols x 0/5 bps,
2005-01-03 to 2024-12-31) plus a buy-and-hold benchmark for each symbol and cost at
target_frac 0.10 and 0.95, always passed explicitly. Every number the UI shows on first
paint comes from these files, i.e. from real program output.
"""

from __future__ import annotations

import json
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
sys.path[:0] = [str(ROOT), str(WEB / "py"), str(WEB / "reference")]

import webapi  # noqa: E402

SYMBOLS = ["AAPL", "MSFT", "JPM", "XOM", "KO", "NVDA"]
BASE = {"start": "2005-01-03", "end": "2024-12-31", "cash": 100_000.0, "seed": 0}
STRATEGIES = [("ma_crossover", {"fast": 10, "slow": 50}), ("reversal", {})]
BENCH_FRACS = [0.10, 0.95]


def run_id(ui: dict) -> str:
    bps = f"{ui['cost_bps']:g}"
    if ui["strategy"] == "buy_and_hold":
        return f"buy_and_hold-{ui['params']['target_frac']:g}-{ui['symbol']}-{bps}"
    return f"{ui['strategy']}-{ui['symbol']}-{bps}"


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


def main() -> None:
    data = WEB / "public" / "data"
    shutil.rmtree(data, ignore_errors=True)
    (data / "runs").mkdir(parents=True)
    (data / "csv").mkdir()
    webapi.DATA_DIR = str(ROOT / "data")

    index = []
    for ui in configs():
        result = webapi.run(ui)
        rid = run_id(ui)
        (data / "runs" / f"{rid}.json").write_text(webapi._dumps(result))
        index.append(
            {k: result[k] for k in ("config", "record_hash", "record_counts", "metrics")}
            | {"id": rid}
        )
        print(f"{rid:32s} {result['record_hash'][:12]} rejects={result['record_counts']['reject']}")
    (data / "index.json").write_text(json.dumps(index, indent=1))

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
    print(f"{len(index)} runs exported")


if __name__ == "__main__":
    main()
