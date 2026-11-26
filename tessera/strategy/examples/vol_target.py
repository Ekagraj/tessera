"""Owns the volatility-targeted long example strategy.

It holds a long **sleeve** of at most `target_frac` of initial cash (10% by default) and
scales it so the sleeve targets `target_vol` annualised volatility. With the defaults, the
sleeve targets 15% annualised vol, which is about 1.5% of the account at most.

At each bar, from its own window of the last `window` simple daily returns
r_i = c_i / c_{i-1} - 1 (the same definition as `tessera.metrics`' pct_change):
  mean  = (1/n) * sum(r_i)
  stdev = sqrt( sum((r_i - mean)^2) / (n - 1) )          (sample stdev, ddof = 1)
  sigma = stdev * sqrt(252)                               (annualised)
  w     = min(1, target_vol / sigma), or 1 if sigma == 0
  target shares = w * target_frac * initial_cash / close
It orders the delta (target - held) only on first entry or when |delta| > band * target, so
small daily drifts don't churn. It needs `window` returns (window + 1 closes), so it is flat for
the first `window` bars. Exposure is always between 0 and target_frac, so the 1x cap never binds.
The stdev is computed in plain Python with exactly the formula above (no numpy). Only
division, subtraction and sqrt are used, all correctly rounded under IEEE 754, so the result is
bit-identical on every platform (log returns were dropped for this reason, decision D49).

Defaults: `window=20` (about one trading month) and `target_vol=0.15` (a conventional
equity-like volatility target) are fixed a priori and not tuned on this data (decision D49).
"""

from __future__ import annotations

import math
from collections import deque

from tessera.core.events import Bar, Event
from tessera.strategy.base import Context, Order

ANNUALISATION = 252


def sample_stdev(xs: list[float]) -> float:
    """sqrt(sum((x - mean)^2) / (n - 1)); 0.0 for fewer than two values."""
    n = len(xs)
    if n < 2:
        return 0.0
    mean = sum(xs) / n
    # (x - mean) * (x - mean), not ** 2: CPython's float ** goes through libm pow().
    return math.sqrt(sum((x - mean) * (x - mean) for x in xs) / (n - 1))


class VolTarget:
    """A long sleeve scaled so it targets `target_vol` annualised volatility."""

    def __init__(
        self,
        window: int = 20,
        target_vol: float = 0.15,
        band: float = 0.10,
        target_frac: float = 0.10,
        initial_cash: float = 100_000.0,
    ) -> None:
        if window < 2:
            raise ValueError(f"window must be >= 2, got {window}")
        self._notional = target_frac * initial_cash
        self._target_vol = target_vol
        self._band = band
        self._prev_close: float | None = None
        self._returns: deque[float] = deque(maxlen=window)
        self._weight: float | None = None

    def on_event(self, event: Event, ctx: Context) -> list[Order]:
        if not isinstance(event, Bar):
            return []
        prev, self._prev_close = self._prev_close, event.close
        if prev is None:
            return []
        self._returns.append(event.close / prev - 1.0)
        if len(self._returns) < (self._returns.maxlen or 0):
            return []  # warm-up

        sigma = sample_stdev(list(self._returns)) * math.sqrt(ANNUALISATION)
        self._weight = w = 1.0 if sigma == 0.0 else min(1.0, self._target_vol / sigma)
        target = w * self._notional / event.close
        held = ctx.position(event.symbol)
        delta = target - held
        if held != 0.0 and abs(delta) <= self._band * target:
            return []  # inside the band: don't churn
        if delta > 0.0:
            return [Order(event.symbol, +1, delta, "market", tag="vol_target_up")]
        if delta < 0.0:
            return [Order(event.symbol, -1, -delta, "market", tag="vol_target_down")]
        return []
