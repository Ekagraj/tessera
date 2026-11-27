"""The exported data records what produced it (web/scripts/export_web_data.py provenance), so the
deployed numbers can be regenerated exactly from a commit."""

from __future__ import annotations

import hashlib
import importlib.util
from pathlib import Path

import pytest

from tessera.runner.manifest import data_hash

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "web" / "scripts" / "export_web_data.py"


@pytest.mark.skipif(not (ROOT / "data" / "AAPL.csv").exists(), reason="data/ not installed")
def test_provenance_records_commit_data_hash_and_script() -> None:
    spec = importlib.util.spec_from_file_location("export_web_data", SCRIPT)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    p = mod.provenance(mod.SYMBOLS)
    csvs = [ROOT / "data" / f"{s}.csv" for s in mod.SYMBOLS]
    assert p["data_hash"] == data_hash(csvs)  # same function CLI manifests use
    assert p["export_script"]["sha256"] == hashlib.sha256(SCRIPT.read_bytes()).hexdigest()
    assert p["export_script"]["format_version"] == mod.EXPORT_FORMAT_VERSION
    assert isinstance(p["git_commit"], str) and len(p["git_commit"]) == 40
    assert p["clean"] == (p["uncommitted_data_affecting_changes"] == [])
    assert {"python", "numpy", "pandas"} <= set(p["versions"])
