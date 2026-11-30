"""The metric spec is complete, and every headline number in metrics.json is in its expected range."""

import json
import re

import pytest
import yaml

from common import ROOT

SPEC = yaml.safe_load((ROOT / "analytics" / "metric_spec.yml").read_text(encoding="utf-8"))["metrics"]
METRICS = ROOT / "site" / "public" / "data" / "metrics.json"
FIELDS = {"name", "definition", "grain", "filters", "source", "value", "expected", "decision"}


def lookup(data, path: str):
    """Follow a path like 'survival.curve[5].survival' into nested dicts and lists."""
    for key, index in re.findall(r"([^.\[\]]+)|\[(\d+)\]", path):
        data = data[int(index)] if index else data[key]
    return data


def test_lookup_paths():
    data = {"a": {"b": [{"c": 1}, {"c": 2}]}}
    assert lookup(data, "a.b[1].c") == 2


@pytest.mark.parametrize("metric", SPEC, ids=[m["name"] for m in SPEC])
def test_spec_entry_is_complete(metric):
    assert set(metric) == FIELDS
    low, high = metric["expected"]
    assert low < high


@pytest.mark.skipif(not METRICS.exists(), reason="metrics.json not built")
@pytest.mark.parametrize("metric", SPEC, ids=[m["name"] for m in SPEC])
def test_metric_in_expected_range(metric):
    value = lookup(json.loads(METRICS.read_text(encoding="utf-8")), metric["value"])
    low, high = metric["expected"]
    assert low <= value <= high, f"{metric['name']} = {value}, expected {low} to {high}"
