"""Owns the RSI mean-reversion example strategy (long/flat).

It computes Wilder's RSI over `period` close-to-close changes from its own running state:
  - the first `period` changes are averaged simply: avg_gain = sum(gains) / period, and
    likewise avg_loss;
  - after that, Wilder smoothing: avg = (avg * (period - 1) + x) / period;
  - RSI = 100 - 100 / (1 + avg_gain / avg_loss); RSI = 100 if avg_loss == 0 and
    avg_gain > 0; RSI = 50 if both are 0.
It buys when RSI < `entry` and it is flat, and sells the whole position when RSI > `exit`.
It needs `period` changes (period + 1 closes) before the first decision, so it is flat for
the first `period` bars.

Sizing is **fixed-fractional notional**: entry is `target_frac * initial_cash / close` shares,
held without re-sizing until exit.

Defaults: `period=14` and the oversold level `entry=30` are Wilder's (1978) published values;
`exit=50` (RSI back to its midpoint) is the conventional mean-reversion exit. All fixed a priori,
not tuned on this data (decision D49).
"""

from __future__ import annotations

from tessera.core.events import Bar, Event
from tessera.strategy.base import Context, Order


class RsiReversion:
    """Buy when RSI(period) < entry; exit when RSI > exit."""

    def __init__(
        self,
        period: int = 14,
        entry: float = 30.0,
        exit: float = 50.0,
        target_frac: float = 0.10,
        initial_cash: float = 100_000.0,
    ) -> None:
        if period < 1:
            raise ValueError(f"period must be >= 1, got {period}")
        if not 0.0 < entry < exit < 100.0:
            raise ValueError(f"need 0 < entry < exit < 100, got entry={entry}, exit={exit}")
        self._notional = target_frac * initial_cash
        self._period = period
        self._entry = entry
        self._exit = exit
        self._prev_close: float | None = None
        self._n_changes = 0
        self._gain_sum = 0.0
        self._loss_sum = 0.0
        self._avg_gain = 0.0
        self._avg_loss = 0.0
        self._rsi: float | None = None

    def on_event(self, event: Event, ctx: Context) -> list[Order]:
        if not isinstance(event, Bar):
            return []
        prev, self._prev_close = self._prev_close, event.close
        if prev is None:
            return []
        change = event.close - prev
        gain, loss = max(change, 0.0), max(-change, 0.0)
        self._n_changes += 1
        p = self._period
        if self._n_changes <= p:
            self._gain_sum += gain
            self._loss_sum += loss
            if self._n_changes < p:
                return []  # warm-up
            self._avg_gain, self._avg_loss = self._gain_sum / p, self._loss_sum / p
        else:
            self._avg_gain = (self._avg_gain * (p - 1) + gain) / p
            self._avg_loss = (self._avg_loss * (p - 1) + loss) / p
        self._rsi = rsi = _rsi(self._avg_gain, self._avg_loss)

        held = ctx.position(event.symbol)
        if rsi < self._entry and held == 0.0:
            return [Order(event.symbol, +1, self._notional / event.close, "market", tag="rsi_buy")]
        if rsi > self._exit and held > 0.0:
            return [Order(event.symbol, -1, held, "market", tag="rsi_exit")]
        return []


def _rsi(avg_gain: float, avg_loss: float) -> float:
    if avg_loss == 0.0:
        return 100.0 if avg_gain > 0.0 else 50.0
    return 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
