"""Checks on the JSON the site loads: shape, consistency across files, and size."""

from conftest import ROOT


def test_companies_columns_align(site_data):
    c = site_data["companies"]
    n = len(c["name"])
    for key in ("slug", "one_liner", "website", "x", "y", "cluster", "status", "batch", "sector"):
        assert len(c[key]) == n, key
    assert max(c["status"]) < len(c["statuses"])
    assert max(c["batch"]) < len(c["batches"])


def test_clusters_and_gaps_reference_real_ids(site_data):
    ids = {k["id"] for k in site_data["clusters"]}
    assert set(site_data["companies"]["cluster"]) - {-1} <= ids
    for g in site_data["gaps"]:
        assert set(g["clusters"]) <= ids, g["id"]


def test_meta_counts_match(site_data):
    assert site_data["meta"]["companies"] == len(site_data["companies"]["name"])
    assert site_data["meta"]["clusters"] == len(site_data["clusters"])


def test_site_data_under_two_megabytes():
    total = sum(p.stat().st_size for p in (ROOT / "site" / "public" / "data").glob("*.json"))
    assert total < 2_000_000, total


def test_metrics_agree_with_map_data(site_data):
    m, c = site_data["metrics"], site_data["companies"]
    assert m["kpis"]["companies"] == len(c["name"])
    assert m["kpis"]["clusters"] == len(site_data["clusters"])
    assert sum(r["companies"] for r in m["cohorts"]) == len(c["name"])
    assert m["dbt"]["models"] > 0 and m["dbt"]["tests"] > 0


def test_metrics_shares_and_order(site_data):
    m = site_data["metrics"]
    for r in m["cohorts"]:
        assert abs(r["active"] + r["acquired"] + r["public"] + r["inactive"] - 1) < 1e-3, r["year"]
    rates = [r["failure_rate"] for r in m["dying_sectors"]]
    assert rates == sorted(rates, reverse=True)
    assert all(r["ratio"] is None or r["ratio"] >= 1 for r in m["rising"])
    assert all(r["ratio"] <= 1 for r in m["cooling"])


def test_momentum_on_map_matches_metrics(site_data):
    trend = {k["id"]: k["trend"] for k in site_data["clusters"]}
    for r in site_data["metrics"]["rising"]:
        assert trend[r["cluster"]] == "rising"
    for r in site_data["metrics"]["cooling"]:
        assert trend[r["cluster"]] == "cooling"


def test_metrics_cover_every_cluster(site_data):
    ids = {k["id"] for k in site_data["clusters"]}
    rows = site_data["metrics"]["clusters"]
    assert {r["cluster"] for r in rows} == ids
    for r in rows:
        assert r["failure_rate"] is None or 0 <= r["failure_rate"] <= 1


def test_sector_names_match_dbt(site_data):
    sectors = set(site_data["companies"]["sectors"])
    for r in site_data["metrics"]["dying_sectors"]:
        assert r["name"] in sectors, r["name"]


def test_status_snapshot_matches_site(site_data):
    import csv

    snaps = sorted((ROOT / "data" / "snapshots").glob("statuses_*.csv"))
    assert snaps, "no status snapshot committed"
    latest = snaps[-1]
    assert latest.stem.split("_")[-1] == site_data["meta"]["data_date"]
    with latest.open(encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == site_data["meta"]["companies"]
    assert {r["status"] for r in rows} <= {"Active", "Acquired", "Public", "Inactive"}


def test_regions_cover_every_market_once(site_data):
    regions, clusters = site_data["regions"], site_data["clusters"]
    listed = [m for r in regions for m in r["markets"]]
    assert sorted(listed) == sorted(k["id"] for k in clusters)
    assert all(r["name"].strip() for r in regions)
    assert {k["region"] for k in clusters} == {r["id"] for r in regions}
