"""Owns performance metrics computed from a run directory (never from the engine).

Everything here reads the records the engine wrote — `portfolio` for the equity curve and
`fill` for trade-based stats — and derives metrics after the fact (ARCHITECTURE seam 8).
`compute_metrics` reads them from a run directory's parquet; `metrics_from_frames` takes
them as DataFrames already in memory (the browser path, which has no parquet). New metrics
are new functions over the same records, and old runs can be re-measured without re-running.

Daily bars are annualised with 252 trading days; the Sharpe assumes a zero risk-free rate
and independent, identically-distributed period returns.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

TRADING_DAYS = 252


def load_portfolio(run_dir: str | Path) -> pd.DataFrame:
    return pd.read_parquet(Path(run_dir) / "portfolio.parquet")


def load_fills(run_dir: str | Path) -> pd.DataFrame:
    path = Path(run_dir) / "fills.parquet"
    if path.exists():
        return pd.read_parquet(path)
    return pd.DataFrame(columns=["ts", "symbol", "side", "qty", "price", "cost", "tag"])


def equity_curve(portfolio: pd.DataFrame) -> pd.Series:
    """Equity indexed by (UTC) time — the after-the-fact time axis for plotting."""
    index = pd.to_datetime(portfolio["ts"], utc=True)
    return pd.Series(portfolio["equity"].to_numpy(dtype=float), index=index, name="equity")


def period_returns(equity: pd.Series) -> pd.Series:
    return equity.pct_change(fill_method=None).dropna()


def drawdown_series(equity: pd.Series) -> pd.Series:
    """Fractional drawdown from the running peak (0 at highs, negative below)."""
    return equity / equity.cummax() - 1.0


def rolling_sharpe(
    returns: pd.Series, window: int = 60, periods_per_year: int = TRADING_DAYS
) -> pd.Series:
    mean = returns.rolling(window).mean()
    std = returns.rolling(window).std()
    return (mean / std) * np.sqrt(periods_per_year)


def compute_metrics(run_dir: str | Path, periods_per_year: int = TRADING_DAYS) -> dict[str, float]:
    """Compute the headline metrics for a completed run directory."""
    return metrics_from_frames(load_portfolio(run_dir), load_fills(run_dir), periods_per_year)


def metrics_from_frames(
    portfolio: pd.DataFrame, fills: pd.DataFrame, periods_per_year: int = TRADING_DAYS
) -> dict[str, float]:
    """Compute the headline metrics from portfolio and fill records held in memory."""
    equity = equity_curve(portfolio)
    rets = period_returns(equity)
    dd = drawdown_series(equity)

    n = len(rets)
    e0 = float(equity.iloc[0]) if len(equity) else float("nan")
    e1 = float(equity.iloc[-1]) if len(equity) else float("nan")

    total_return = e1 / e0 - 1.0 if e0 else float("nan")
    if n > 0 and e0 > 0 and e1 > 0:
        ann_return = (e1 / e0) ** (periods_per_year / n) - 1.0
    else:
        ann_return = float("nan")
    vol = float(rets.std(ddof=1)) if n > 1 else float("nan")
    ann_vol = vol * np.sqrt(periods_per_year) if not np.isnan(vol) else float("nan")
    mean_r = float(rets.mean()) if n > 0 else float("nan")
    sharpe = (mean_r / vol) * np.sqrt(periods_per_year) if (n > 1 and vol > 0) else float("nan")

    # Turnover: traded notional relative to average equity.
    if len(fills):
        notional = float((fills["price"] * fills["qty"]).sum())
        mean_eq = float(equity.mean())
        turnover = notional / mean_eq if mean_eq else float("nan")
    else:
        turnover = 0.0

    # Hit rate and win/loss are per-period (daily): per-trade round-trip attribution under
    # average-cost accounting is a later feature.
    wins = rets[rets > 0]
    losses = rets[rets < 0]
    decided = len(wins) + len(losses)
    hit_rate = len(wins) / decided if decided else float("nan")
    avg_win = float(wins.mean()) if len(wins) else 0.0
    avg_loss = float(losses.mean()) if len(losses) else 0.0
    win_loss = avg_win / abs(avg_loss) if avg_loss != 0 else float("nan")

    return {
        "total_return": total_return,
        "annualized_return": ann_return,
        "annualized_vol": ann_vol,
        "sharpe": sharpe,
        "max_drawdown": float(dd.min()) if len(dd) else float("nan"),
        "turnover": turnover,
        "hit_rate": hit_rate,
        "avg_win": avg_win,
        "avg_loss": avg_loss,
        "win_loss_ratio": win_loss,
        "n_periods": float(n),
        "n_trades": float(len(fills)),
        "total_costs": float(fills["cost"].sum()) if len(fills) else 0.0,
    }


def accounting_residual(portfolio: pd.DataFrame, initial_cash: float) -> pd.Series:
    """Per-timestamp `realized + unrealized - (equity - initial_cash)`; ~0 if the books tie.

    Computed only from the portfolio records, so it checks what the engine wrote rather than
    re-deriving it. Fees are booked as realized PnL, which is why the identity includes them.
    """
    resid = portfolio["realized_pnl"] + portfolio["unrealized_pnl"]
    resid = resid - (portfolio["equity"] - initial_cash)
    return pd.Series(resid.to_numpy(dtype=float), index=portfolio["ts"], name="residual")


def monthly_returns(portfolio: pd.DataFrame) -> pd.DataFrame:
    """Calendar-month returns from the equity curve, as columns year, month, ret.

    Each month's return is its last equity over the previous month's last equity; the first
    month is measured from the first equity in the run. Bars are stamped at the 16:00 ET
    session close (20:00/21:00 UTC), so the UTC date is the trading date.
    """
    equity = equity_curve(portfolio)
    if equity.empty:
        return pd.DataFrame({"year": [], "month": [], "ret": []})
    last = equity.groupby([equity.index.year, equity.index.month]).last()
    base = last.shift(1)
    base.iloc[0] = equity.iloc[0]
    ret = last / base - 1.0
    return pd.DataFrame(
        {
            "year": [int(y) for y, _ in ret.index],
            "month": [int(m) for _, m in ret.index],
            "ret": ret.to_numpy(dtype=float),
        }
    )


def period_metrics(
    portfolio: pd.DataFrame,
    fills: pd.DataFrame,
    start_ts: int,
    end_ts: int,
    periods_per_year: int = TRADING_DAYS,
) -> dict[str, float]:
    """Headline metrics for the slice [start_ts, end_ts] of one run (e.g. in/out-of-sample).

    Returns are **rebased at the boundary equity**: the last portfolio row before `start_ts`
    is kept as the base, so the period's first return is measured from where the previous
    period ended (with no earlier row, the period starts from its own first equity). Fills,
    turnover and costs count only fills inside the period. One run is sliced, rather than
    re-run per period, so positions and strategy state carry across the boundary.
    """
    ts = portfolio["ts"]
    base = portfolio[ts < start_ts].tail(1)
    rows = pd.concat([base, portfolio[(ts >= start_ts) & (ts <= end_ts)]], ignore_index=True)
    if len(fills):
        fills = fills[(fills["ts"] >= start_ts) & (fills["ts"] <= end_ts)]
    return metrics_from_frames(rows, fills, periods_per_year)


def avg_gross_exposure(
    portfolio: pd.DataFrame,
    fills: pd.DataFrame,
    marks: pd.DataFrame,
    start_ts: int | None = None,
    end_ts: int | None = None,
) -> float:
    """Time-averaged gross exposure: the mean over portfolio rows of
    sum over symbols of |position x close| / equity.

    Positions are rebuilt from the fill records (cumulative side x qty; a fill at a row's
    timestamp counts, because the engine applies fills before it snapshots the portfolio). Each
    position is marked at that bar's close from `marks` (columns ts, symbol, close: the input
    bars), the same mark the engine uses for equity. Only rows in [start_ts, end_ts] are
    averaged, each bar weighted equally. NaN if there are no rows.
    """
    ts = portfolio["ts"]
    keep = pd.Series(True, index=portfolio.index)
    if start_ts is not None:
        keep &= ts >= start_ts
    if end_ts is not None:
        keep &= ts <= end_ts
    gross = pd.Series(0.0, index=portfolio.index)
    for symbol, f in fills.groupby("symbol") if len(fills) else []:
        signed = (f["side"] * f["qty"]).groupby(f["ts"]).sum().cumsum()
        pos = signed.reindex(ts).ffill().fillna(0.0).to_numpy()
        m = marks[marks["symbol"] == symbol].set_index("ts")["close"]
        close = m.reindex(ts).ffill().to_numpy()
        gross += pd.Series(abs(pos * close), index=portfolio.index).fillna(0.0)
    exposure = (gross / portfolio["equity"])[keep]
    return float(exposure.mean()) if len(exposure) else float("nan")
