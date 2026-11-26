"""Owns the cheating strategy the UI runs live: an identical copy of `CheatByPeekingFuture`
from `tests/test_no_lookahead.py` (tests are not shipped to the browser).

It tries to read future bars through the Context. The Context has no such channel, so the
real engine must raise AttributeError. The UI reports whatever actually happens.
"""

from __future__ import annotations

from tessera.core.events import Event
from tessera.strategy.base import Context, Order


class CheatByPeekingFuture:
    """Tries to reach a data feed / future bars through the context."""

    def on_event(self, event: Event, ctx: Context) -> list[Order]:
        _ = ctx.future_bars  # type: ignore[attr-defined]  # no such channel exists
        return []
