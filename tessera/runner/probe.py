"""Owns `ProbedStrategy`: a wrapper that records what a strategy knew at each event.

It implements the existing `Strategy` protocol and delegates every call to the real
strategy unchanged, so a probed run emits exactly the same records (tested via
`record_hash`). After each `on_event` it stores a snapshot in `self.snapshots`, a separate
list that never enters the record stream:

  - `ts`: the clock time of the event;
  - `event`: the event the strategy was handed (frozen dataclass);
  - `ctx`: the frozen Context it received (ts, cash, positions);
  - `state`: copies of the strategy's instance attributes after processing the event
    (deques and lists copied with `list(...)`, dicts with `dict(...)`), so later
    mutation of the strategy can never change a past snapshot;
  - `orders`: the orders it returned, pending until they fill at the next event's open.

This shows what the strategy knew. It does not by itself prove no lookahead; the
structural argument is the Context seam, and the UI's Lookahead Lab carries that claim.
"""

from __future__ import annotations

from collections import deque
from typing import Any

from tessera.core.events import Event
from tessera.strategy.base import Context, Order, Strategy


def _copy(value: Any) -> Any:
    if isinstance(value, (deque, list, tuple)):
        return list(value)
    if isinstance(value, dict):
        return dict(value)
    return value


class ProbedStrategy:
    """Delegates to `inner`, snapshotting its knowledge after every event."""

    # shortcut: keeps a snapshot per event (fine for ~5k daily bars); for intraday data,
    # snapshot every N events and re-run forward deterministically to reach any t.
    def __init__(self, inner: Strategy) -> None:
        self.inner = inner
        self.snapshots: list[dict[str, Any]] = []

    def on_event(self, event: Event, ctx: Context) -> list[Order]:
        orders = self.inner.on_event(event, ctx)
        state = getattr(self.inner, "__dict__", {})
        self.snapshots.append(
            {
                "ts": ctx.ts,
                "event": event,
                "ctx": {"ts": ctx.ts, "cash": ctx.cash, "positions": dict(ctx.positions)},
                "state": {key: _copy(v) for key, v in state.items()},
                "orders": list(orders),
            }
        )
        return orders
