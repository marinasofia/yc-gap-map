"""Make the numbered pipeline modules importable in tests."""

import importlib
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))


@pytest.fixture(scope="session")
def mod():
    return importlib.import_module


@pytest.fixture(scope="session")
def site_data():
    d = ROOT / "site" / "public" / "data"
    return {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in d.glob("*.json")}
