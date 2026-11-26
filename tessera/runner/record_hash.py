"""Owns `record_hash`: a SHA-256 fingerprint of a run's output records.

New with the web UI, and deliberately not a manifest field (the manifest stores `data_hash`
of the inputs and `git_commit`, nothing about outputs). Two runs have the same record hash
exactly when they emitted the same records, so it is how the browser checks "replay produces
identical records" and how native and Pyodide runs are compared.

Canonical serialization (UTF-8), hashed with SHA-256, lowercase hex:
  - kinds in sorted order, always including fill, order, portfolio and reject;
  - per kind, a header line `#<kind>\\n`, then one line per record in emission order;
  - a record line is JSON with sorted keys, separators `,` and `:`, `ensure_ascii=False`,
    then `\\n`; floats are written as `float.hex()` strings (exact and platform-independent,
    NaN -> "nan", infinities -> "inf"/"-inf"), ints as JSON integers, bools as true/false,
    None as null, strings as JSON strings. Any other type raises TypeError.
It is computed from the payloads as emitted, never from parquet, because a parquet round
trip can turn None into NaN and ints into floats.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from typing import Any

CANONICAL_KINDS = ("fill", "order", "portfolio", "reject")


def _encode(value: Any) -> Any:
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return value.hex()
    raise TypeError(f"record_hash cannot encode {type(value).__name__}: {value!r}")


def serialize(records: Mapping[str, Sequence[Mapping[str, Any]]]) -> str:
    """The canonical text that `record_hash` hashes (exposed for tests and debugging)."""
    lines: list[str] = []
    for kind in sorted(set(CANONICAL_KINDS) | set(records)):
        lines.append(f"#{kind}\n")
        for row in records.get(kind, ()):
            obj = {key: _encode(v) for key, v in row.items()}
            lines.append(
                json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n"
            )
    return "".join(lines)


def record_hash(records: Mapping[str, Sequence[Mapping[str, Any]]]) -> str:
    """SHA-256 (hex) of `serialize(records)`."""
    return hashlib.sha256(serialize(records).encode("utf-8")).hexdigest()
