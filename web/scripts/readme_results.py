"""Owns the README's results tables: generated from real exported runs, never typed by hand.

Reads web/public/data/index.json, which `web/scripts/export_web_data.py` writes from native runs
of the shipped code, and renders markdown. Run from the repo root:

    python3 web/scripts/export_web_data.py     # the runs
    python3 web/scripts/readme_results.py      # print the tables
    python3 web/scripts/readme_results.py --write  # replace them in README.md between markers

The README section between `<!-- results:start -->` and `<!-- results:end -->` is owned by this
script; edit the script, not the section.
"""

# ruff: noqa: E501  (markdown table rows read better unwrapped)
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
INDEX = ROOT / "web" / "public" / "data" / "index.json"
README = ROOT / "README.md"
START, END = "<!-- results:start -->", "<!-- results:end -->"
SYMBOLS = ["AAPL", "MSFT", "JPM", "XOM", "KO", "NVDA"]
MINUS = "−"


def pct(x: float | None, d: int = 2) -> str:
    if x is None:
        return "n/a"
    s = f"{abs(x) * 100:.{d}f}%"
    return (MINUS if x < 0 else "") + s


def num(x: float | None, d: int = 2) -> str:
    if x is None:
        return "n/a"
    return (MINUS if x < 0 else "") + f"{abs(x):.{d}f}"


def pp(x: float, d: int = 2) -> str:
    return ("+" if x > 0 else MINUS if x < 0 else "") + f"{abs(x) * 100:.{d}f} pp"


def name(e: dict[str, Any]) -> str:
    c = e["config"]
    if c["strategy"] == "buy_and_hold":
        return f"buy & hold {c['params']['target_frac'] * 100:g}%"
    if c["strategy"] == "ma_crossover":
        return "ma_crossover 10/50"
    return c["strategy"] + (" (L/S)" if c["params"].get("long_short") else "")


def find(ix: list[dict[str, Any]], rid: str) -> dict[str, Any]:
    return next(e for e in ix if e["id"] == rid)


def cost_tables(ix: list[dict[str, Any]]) -> str:
    out = [
        "#### Momentum (`ma_crossover`, 10/50) and mean-reversion (`reversal`): cost sensitivity",
        "",
    ]
    out.append(
        "| strategy | symbol | total @0 bps | total @5 bps | cost drag | Sharpe @0 | Sharpe @5 | turnover @5 | fills @5 |"
    )
    out.append("|---|---|--:|--:|--:|--:|--:|--:|--:|")
    for strat in ("ma_crossover", "reversal"):
        for s in SYMBOLS:
            a, b = find(ix, f"{strat}-{s}-0")["metrics"], find(ix, f"{strat}-{s}-5")["metrics"]
            out.append(
                f"| `{strat}` | {s} | {pct(a['total_return'])} | {pct(b['total_return'])} | "
                f"{pp(b['total_return'] - a['total_return'])} | {num(a['sharpe'])} | {num(b['sharpe'])} | "
                f"{b['turnover']:.1f}× | {int(b['n_trades'])} |"
            )
    return "\n".join(out)


def split_table(ix: list[dict[str, Any]], symbol: str) -> str:
    runs = [
        e
        for e in ix
        if e["config"]["symbol"] == symbol
        and e["config"]["cost_bps"] == 5
        and e["config"]["strategy"] != "buy_and_hold"
    ]
    runs.sort(key=lambda e: -e["periods"]["is"]["sharpe"])
    oos_rank = {
        e["id"]: i + 1
        for i, e in enumerate(sorted(runs, key=lambda e: -e["periods"]["oos"]["sharpe"]))
    }
    split = runs[0]["periods"]["split"]
    out = [
        f"#### {symbol} at 5 bps: in-sample {split['start']} → {split['is_end']}, "
        f"out-of-sample {split['oos_start']} → {split['end']}, ranked by in-sample Sharpe",
        "",
        "| IS rank | strategy | warm-up | IS total | IS Sharpe | IS avg exposure | OOS total | OOS Sharpe | OOS avg exposure | OOS rank |",
        "|--:|---|--:|--:|--:|--:|--:|--:|--:|--:|",
    ]
    for i, e in enumerate(runs):
        a, b = e["periods"]["is"], e["periods"]["oos"]
        out.append(
            f"| {i + 1} | {name(e)} | {e['warmup_bars']} bars | {pct(a['total_return'])} | {num(a['sharpe'])} | "
            f"{pct(a['avg_gross_exposure'], 1)} | {pct(b['total_return'])} | {num(b['sharpe'])} | "
            f"{pct(b['avg_gross_exposure'], 1)} | {oos_rank[e['id']]} |"
        )
    for frac in ("0.1", "0.95"):
        e = find(ix, f"buy_and_hold-{frac}-{symbol}-5")
        a, b = e["periods"]["is"], e["periods"]["oos"]
        out.append(
            f"| – | {name(e)} (benchmark) | 0 bars | {pct(a['total_return'])} | {num(a['sharpe'])} | "
            f"{pct(a['avg_gross_exposure'], 1)} | {pct(b['total_return'])} | {num(b['sharpe'])} | "
            f"{pct(b['avg_gross_exposure'], 1)} | – |"
        )
    return "\n".join(out)


def winners(ix: list[dict[str, Any]]) -> str:
    out = [
        "#### Did the in-sample winner hold up? (5 bps, six strategy variants per symbol)",
        "",
        "| symbol | in-sample #1 (Sharpe) | its out-of-sample rank (Sharpe) | out-of-sample #1 (Sharpe) |",
        "|---|---|--:|---|",
    ]
    for s in SYMBOLS:
        runs = [
            e
            for e in ix
            if e["config"]["symbol"] == s
            and e["config"]["cost_bps"] == 5
            and e["config"]["strategy"] != "buy_and_hold"
        ]
        top = max(runs, key=lambda e: e["periods"]["is"]["sharpe"])
        oos = sorted(runs, key=lambda e: -e["periods"]["oos"]["sharpe"])
        rank = [e["id"] for e in oos].index(top["id"]) + 1
        out.append(
            f"| {s} | {name(top)} ({num(top['periods']['is']['sharpe'])}) | {rank} of {len(runs)} "
            f"({num(top['periods']['oos']['sharpe'])}) | {name(oos[0])} ({num(oos[0]['periods']['oos']['sharpe'])}) |"
        )
    return "\n".join(out)


def render() -> str:
    doc = json.loads(INDEX.read_text())
    ix, prov = doc["runs"], doc["provenance"]
    total_rejects = sum(e["record_counts"]["reject"] for e in ix)
    header = (
        f"*Generated by `web/scripts/readme_results.py` from {len(ix)} native runs exported by "
        f"`web/scripts/export_web_data.py` (rejections across all of them: {total_rejects}). "
        f"Data: commit `{prov['git_commit'][:12]}`{'' if prov['clean'] else ' (with uncommitted changes)'}, "
        f"input data hash `{prov['data_hash'][:16]}…`, export format v{prov['export_script']['format_version']}. "
        "Do not edit by hand.*"
    )
    return "\n\n".join([header, cost_tables(ix), split_table(ix, "AAPL"), winners(ix)])


def main() -> None:
    text = render()
    if "--write" not in sys.argv:
        print(text)
        return
    readme = README.read_text()
    i, j = readme.index(START), readme.index(END)
    README.write_text(readme[: i + len(START)] + "\n" + text + "\n" + readme[j:])
    print("README.md results section updated")


if __name__ == "__main__":
    main()
