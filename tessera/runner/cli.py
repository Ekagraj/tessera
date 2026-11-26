"""Owns the typer CLI entry point: `tessera run` and `tessera verify`.

The CLI is one producer of a RunConfig (later a sweep or an agent could be another). It
re-exports `run_from_config` from `runner/build.py`, the single function that turns a config
into a live run — the same function `manifest.verify` replays and the browser calls.
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import typer

from tessera.data.sources.csv_bars import to_epoch_ns
from tessera.runner.build import STRATEGIES, make_strategy, run_from_config
from tessera.runner.config import RunConfig
from tessera.runner.manifest import ConventionMismatch, data_hash, verify, write_manifest
from tessera.runner.recorder import ParquetRecorder

app = typer.Typer(help="Tessera: an event-driven backtesting engine.")

# Re-exported: tests and callers import run_from_config from here.
__all__ = ["app", "run_from_config"]


def _coerce(value: str) -> Any:
    for cast in (int, float):
        try:
            return cast(value)
        except ValueError:
            continue
    return value


def _parse_params(raw: str) -> dict[str, Any]:
    """Parse 'fast=10,slow=50' into {'fast': 10, 'slow': 50}."""
    params: dict[str, Any] = {}
    for pair in filter(None, (p.strip() for p in raw.split(","))):
        key, _, value = pair.partition("=")
        params[key.strip()] = _coerce(value.strip())
    return params


@app.command(name="run")
def run_cmd(  # noqa: PLR0913 - a CLI naturally has many flags
    strategy: str = typer.Option(..., "--strategy", help=f"one of {sorted(STRATEGIES)}"),
    symbol: str = typer.Option("AAPL", "--symbol"),
    start: str = typer.Option("2015-01-01", "--start"),
    end: str = typer.Option("2024-12-31", "--end"),
    params: str = typer.Option("", "--params", help="e.g. fast=10,slow=50"),
    data_dir: str = typer.Option("data", "--data-dir", help="dir holding <SYMBOL>.csv"),
    cost_bps: float = typer.Option(0.0, "--cost-bps"),
    latency_ns: int = typer.Option(0, "--latency-ns"),
    seed: int = typer.Option(0, "--seed"),
    cash: float = typer.Option(100_000.0, "--cash"),
    out: str = typer.Option("runs", "--out", help="parent dir for run directories"),
) -> None:
    """Run a backtest and write a reproducible run directory."""
    config = RunConfig(
        strategy=strategy,
        symbols=[symbol],
        start_ts=to_epoch_ns(start),
        end_ts=to_epoch_ns(end),
        data_source=data_dir,
        seed=seed,
        initial_cash=cash,
        params=_parse_params(params),
        cost_bps=cost_bps,
        latency_ns=latency_ns,
    )

    try:  # fail fast on a bad name or missing required param, before creating a run dir
        make_strategy(config.strategy, config.params, config.initial_cash)
    except ValueError as exc:
        raise typer.BadParameter(str(exc)) from exc

    run_dir = Path(out) / f"{strategy}-{symbol}-{time.time_ns()}"
    recorder = ParquetRecorder(run_dir)

    started = time.perf_counter()
    run_from_config(config, recorder)
    recorder.close()
    elapsed = time.perf_counter() - started

    # Record counts per kind so the manifest states the reject count affirmatively; seed the
    # canonical kinds so "reject": 0 is always present, not absent (an ambiguous signal).
    counts = recorder.record_counts()
    for kind in ("fill", "order", "portfolio", "reject"):
        counts.setdefault(kind, 0)

    inputs = [Path(data_dir) / f"{s}.csv" for s in config.symbols]
    write_manifest(
        run_dir,
        config,
        input_hash=data_hash(inputs),
        timings={"wall_seconds": elapsed},
        record_counts=counts,
    )
    typer.echo(str(run_dir))


@app.command(name="verify")
def verify_cmd(run_dir: str = typer.Argument(..., help="a run directory to reproduce")) -> None:
    """Re-run a run directory's manifest and confirm identical output."""
    try:
        ok = verify(run_dir, run_from_config)
    except ConventionMismatch as exc:
        # Not a reproduction failure — the run's convention predates the current code, so a
        # faithful re-run is impossible. Report it distinctly (exit 2) instead of "MISMATCH".
        typer.echo(f"CONVENTION MISMATCH: {exc}")
        raise typer.Exit(2) from exc
    typer.echo("OK" if ok else "MISMATCH")
    raise typer.Exit(0 if ok else 1)


@app.command(name="report")
def report_cmd(
    run_dir: str = typer.Argument(..., help="a completed run directory"),
    out: str = typer.Option("", "--out", help="PNG path (default: <run_dir>/tearsheet.png)"),
) -> None:
    """Compute metrics for a run and write a tearsheet PNG."""
    # Imported lazily so `tessera run` never pays matplotlib's import cost.
    from tessera.metrics.returns import compute_metrics
    from tessera.metrics.tearsheet import render

    m = compute_metrics(run_dir)
    typer.echo(
        f"total {m['total_return'] * 100:.2f}%  ann {m['annualized_return'] * 100:.2f}%  "
        f"vol {m['annualized_vol'] * 100:.2f}%  Sharpe {m['sharpe']:.2f}  "
        f"maxDD {m['max_drawdown'] * 100:.2f}%  turnover {m['turnover']:.2f}x  "
        f"hit {m['hit_rate'] * 100:.1f}%  trades {int(m['n_trades'])}"
    )
    path = render(run_dir, out or None)
    typer.echo(str(path))


if __name__ == "__main__":
    app()
