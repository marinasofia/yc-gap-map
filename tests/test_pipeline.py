"""Unit tests for pipeline helpers that shape what reaches the site."""

import pandas as pd
import pytest

from common import load_config


def test_parse_batch_long_and_short(mod):
    clean = mod("02_clean")
    w21 = clean.parse_batch("Winter 2021")
    assert w21["batch_short"] == "W21" and w21["batch_sort"] == 2021 * 4
    assert clean.parse_batch("x25")["batch_season"] == "Spring"
    assert clean.parse_batch("Fall 2024")["batch_date"] == pd.Timestamp("2024-09-01")
    assert clean.parse_batch("Unspecified") is None
    assert clean.parse_batch(None) is None


def test_batch_sort_matches_dbt_formula(mod):
    # stg_rfs.sql computes (2000 + yy) * 4 + season index; it must agree with Python.
    clean = mod("02_clean")
    for code, idx in [("W10", 0), ("X26", 1), ("S18", 2), ("F26", 3)]:
        assert clean.parse_batch(code)["batch_sort"] == (2000 + int(code[1:])) * 4 + idx


def test_batches_sort_in_season_order(mod):
    clean = mod("02_clean")
    keys = [clean.parse_batch(f"{s} 2025")["batch_sort"] for s in ("Winter", "Spring", "Summer", "Fall")]
    assert keys == sorted(keys) and len(set(keys)) == 4


def test_safe_url(mod):
    site = mod("08_build_site_data")
    assert site.safe_url("example.com") == "https://example.com"
    assert site.safe_url("http://a.io/x") == "http://a.io/x"
    assert site.safe_url("javascript:alert(1)") == ""
    assert site.safe_url('https://a.io/"><script>') == ""
    assert site.safe_url("") == ""


def test_fix_mojibake(mod):
    site = mod("08_build_site_data")
    assert site.fix_mojibake("usersâ€™ computers") == "users’ computers"
    assert site.fix_mojibake("plain text") == "plain text"


def test_check_labels_rejects_bad_shapes(mod):
    site = mod("08_build_site_data")
    good = {"cluster": 1, "name": "Payroll Platforms", "description": "Payroll software.", "sample_slugs": ["a"]}
    site.check_labels([good], [])
    with pytest.raises(ValueError):
        site.check_labels([{**good, "name": "Payroll \u2014 Platforms"}], [])
    with pytest.raises(ValueError):
        site.check_labels([{**good, "cluster": "1"}], [])
    with pytest.raises(ValueError):
        site.check_labels([], [{"type": "bridge", "id": "b1", "keep": True, "title": "x"}])


def test_committed_labels_are_valid(mod):
    import json

    from conftest import ROOT

    site = mod("08_build_site_data")
    labels = ROOT / "data" / "labels"
    site.check_labels(
        json.loads((labels / "clusters.json").read_text(encoding="utf-8")),
        json.loads((labels / "gaps.json").read_text(encoding="utf-8")),
    )


def test_dbt_vars_follow_config(mod, tmp_path):
    analytics = mod("07_analytics")
    cfg = load_config()
    # Raw downloads are not committed, so give the data year its own synthetic raw file.
    cfg["paths"]["raw_dir"] = str(tmp_path)
    (tmp_path / "companies_2026-11-10.json").write_text("[]", encoding="utf-8")
    v = analytics.dbt_vars(cfg)
    assert v["rising_ratio"] == cfg["gaps"]["momentum"]["rising_ratio"]
    assert v["momentum_years"] == cfg["gaps"]["momentum"]["years"]
    assert v["rfs_min_batches_since"] == cfg["gaps"]["rfs"]["min_batches_since"]
    assert v["as_of_year"] == 2026


def test_model_files_are_checksum_verified(mod, tmp_path):
    import copy
    import hashlib

    embed = mod("03_embed")
    cfg = copy.deepcopy(load_config())
    cfg["paths"]["interim_dir"] = str(tmp_path)
    ec = cfg["embed"]
    good = b"weights"
    ec["model_files"] = {"model.safetensors": hashlib.sha256(good).hexdigest()}
    folder = tmp_path / "models" / ec["model"].replace("/", "__") / ec["revision"]
    folder.mkdir(parents=True)
    (folder / "model.safetensors").write_bytes(good)
    assert embed.ensure_model(cfg) == folder
    (folder / "model.safetensors").write_bytes(b"tampered")
    with pytest.raises(ValueError, match="checksum mismatch"):
        embed.ensure_model(cfg)
