"""Write a small synthetic dataset so CI can run the full dbt build without real data.

Every company, cluster and request here is made up (names start with "Synthetic" or
"fixture-"). The files have the same shape as the pipeline's real outputs, and the
Python side results that dbt reconciles against (momentum labels, request match counts)
are computed with the pipeline's own functions, so the reconciliation tests are real.

Usage: uv run python analytics/fixtures/make_fixtures.py [out_dir]
Default out_dir: analytics/fixtures/data (gitignored).
"""

from __future__ import annotations

import importlib
import json
import random
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))

from common import load_config  # noqa: E402

clean = importlib.import_module("02_clean")
gaps = importlib.import_module("06_gaps")

SEED = 7
AS_OF_YEAR = 2026

# cluster id, name, industries, companies per year from 2014 to 2026 (rising, cooling, steady, small)
CLUSTERS = [
    (0, "Synthetic Payments", ["Fintech", "Payments"], [3, 3, 4, 4, 5, 5, 6, 6, 6, 6, 6, 6, 6]),
    (1, "Synthetic Robots", ["Industrials", "Manufacturing and Robotics"], [1, 1, 1, 1, 2, 2, 2, 3, 3, 4, 5, 9, 16]),
    (2, "Synthetic Social", ["Consumer", "Social"], [6, 6, 6, 5, 5, 5, 4, 4, 4, 5, 6, 4, 2]),
    (3, "Synthetic Dev Tools", ["B2B"], [2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 4]),
]
NOISE_PER_YEAR = 1
SEASONS = ["Winter", "Summer"]
STATUSES = ["Active", "Acquired", "Public", "Inactive"]


def status_for(age: int, rng: random.Random) -> str:
    """Older companies are more likely to have died or exited, like the real data."""
    dead = min(0.6, 0.05 * age)
    acquired = min(0.3, 0.03 * age)
    public = 0.02 if age >= 8 else 0.0
    r = rng.random()
    if r < dead:
        return "Inactive"
    if r < dead + acquired:
        return "Acquired"
    if r < dead + acquired + public:
        return "Public"
    return "Active"


def companies(rng: random.Random) -> pd.DataFrame:
    rows = []
    years = range(2014, AS_OF_YEAR + 1)
    for cid, _, industries, per_year in CLUSTERS:
        for year, n in zip(years, per_year, strict=True):
            rows += [(cid, industries, year) for _ in range(n)]
    rows += [(-1, ["B2B", "Analytics"], year) for year in years for _ in range(NOISE_PER_YEAR)]
    rows.append((1, ["Industrials", "Manufacturing and Robotics"], AS_OF_YEAR + 1))  # the next year's first batch

    out = []
    for k, (cid, industries, year) in enumerate(rows):
        b = clean.parse_batch(f"{rng.choice(SEASONS)} {year}")
        out.append(
            {
                "id": 100000 + k,
                "name": f"Synthetic Company {k:03d}",
                "slug": f"fixture-co-{k:03d}",
                "status": status_for(AS_OF_YEAR - year, rng),
                "team_size": rng.randint(1, 80),
                "industries": industries,
                **b,
                "cluster": cid,
            }
        )
    return pd.DataFrame(out)


SNAPSHOT_DATES = ["2025-09-01", "2026-03-01", f"{AS_OF_YEAR}-11-10"]


def snapshots(df: pd.DataFrame, rng: random.Random) -> dict[str, pd.DataFrame]:
    """Monthly status snapshots ending in today's status, so the survival marts have spells.

    About half the companies that are no longer Active were still Active in earlier
    snapshots and change status at the second or third one. Companies whose batch starts
    after a snapshot date are missing from it, like the real directory.
    """
    change_at = {}
    for row in df.itertuples():
        if row.status != "Active" and rng.random() < 0.5:
            change_at[row.slug] = rng.choice([1, 2])
    out = {}
    for k, day in enumerate(SNAPSHOT_DATES):
        listed = df[df["batch_date"] <= pd.Timestamp(day) + pd.Timedelta(days=90)]
        status = [
            "Active" if k < change_at.get(slug, 0) else st for slug, st in zip(listed["slug"], listed["status"], strict=True)
        ]
        out[day] = pd.DataFrame({"slug": listed["slug"], "batch_short": listed["batch_short"], "status": status})
    return out


def requests() -> list[dict]:
    # Covered, unanswered, covered recently, thin (two answers), no matches but one answer found
    # on review, and too new to judge.
    return [
        {
            "id": "fixture-payments-rails",
            "title": "Synthetic Payment Rails",
            "list": "Synthetic 2015",
            "posted": "2015-01",
            "date_basis": "synthetic",
            "first_batch": "S15",
        },
        {
            "id": "fixture-handheld-dev",
            "title": "Synthetic Handheld Development",
            "list": "Synthetic 2016",
            "posted": "2016-01",
            "date_basis": "synthetic",
            "first_batch": "W16",
        },
        {
            "id": "fixture-robot-mills",
            "title": "Synthetic Robot Mills",
            "list": "Synthetic 2024",
            "posted": "2024-01",
            "date_basis": "synthetic",
            "first_batch": "S24",
        },
        {
            "id": "fixture-thin-tools",
            "title": "Synthetic Thin Tools",
            "list": "Synthetic 2020",
            "posted": "2020-01",
            "date_basis": "synthetic",
            "first_batch": "W20",
        },
        {
            "id": "fixture-reviewed-gap",
            "title": "Synthetic Reviewed Gap",
            "list": "Synthetic 2018",
            "posted": "2018-01",
            "date_basis": "synthetic",
            "first_batch": "W18",
        },
        {
            "id": "fixture-new-idea",
            "title": "Synthetic New Idea",
            "list": "Synthetic 2026",
            "posted": "2026-06",
            "date_basis": "synthetic",
            "first_batch": "S26",
        },
    ]


def matches(df: pd.DataFrame, reqs: list[dict], rng: random.Random) -> pd.DataFrame:
    """Companies whose (synthetic) description matches each request."""
    by_cluster = {0: "fixture-payments-rails", 1: "fixture-robot-mills"}
    rows = []
    for row in df.itertuples():
        rid = by_cluster.get(row.cluster)
        if rid and rng.random() < 0.5:
            rows.append({"rfs_id": rid, "slug": row.slug, "similarity": round(rng.uniform(0.45, 0.8), 4)})
    # Thin: exactly two dev tools companies funded after the request.
    tools = df[(df["cluster"] == 3) & (df["batch_year"] >= 2021)].head(2)
    rows += [{"rfs_id": "fixture-thin-tools", "slug": s, "similarity": 0.6} for s in tools["slug"]]
    # The handheld request only has matches funded before it was posted: unanswered.
    early = df[df["batch_year"] < 2016].head(3)
    rows += [{"rfs_id": "fixture-handheld-dev", "slug": s, "similarity": 0.5} for s in early["slug"]]
    assert {r["id"] for r in reqs} >= {r["rfs_id"] for r in rows}
    return pd.DataFrame(rows, columns=["rfs_id", "slug", "similarity"])


def python_rfs_results(df: pd.DataFrame, reqs: list[dict], m: pd.DataFrame, cfg: dict) -> list[dict]:
    """Same rule as 06_gaps.unanswered: count matches funded in or after the first batch."""
    sort_of = dict(zip(df["slug"], df["batch_sort"], strict=True))
    out = []
    for r in reqs:
        first = clean.parse_batch(r["first_batch"])["batch_sort"]
        after = df["batch_sort"] >= first
        since = int(df.loc[after, "batch_short"].nunique())
        hits = m[m["rfs_id"] == r["id"]]
        out.append(
            {
                "type": "rfs",
                "id": f"rfs-{r['id']}",
                "rfs_id": r["id"],
                "title": r["title"],
                "matches_after": int(sum(sort_of[s] >= first for s in hits["slug"])),
                "batches_since": since,
                "too_new": since < cfg["gaps"]["rfs"]["min_batches_since"],
            }
        )
    return out


def main() -> None:
    out_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / "data"
    out_dir.mkdir(parents=True, exist_ok=True)
    rng = random.Random(SEED)
    cfg = load_config()

    df = companies(rng)
    df["x"] = [round(rng.uniform(-5, 5) + 3 * c, 3) for c in df["cluster"]]
    df["y"] = [round(rng.uniform(-5, 5), 3) for _ in df["cluster"]]
    df["core"] = df["cluster"] >= 0
    df["fetched_at"] = pd.Timestamp(f"{AS_OF_YEAR}-11-10")

    cols = [
        "id",
        "name",
        "slug",
        "status",
        "batch_short",
        "batch_season",
        "batch_year",
        "batch_sort",
        "batch_date",
        "team_size",
        "industries",
        "fetched_at",
    ]
    df[cols].to_parquet(out_dir / "companies.parquet", index=False)
    df[["id", "slug", "x", "y", "cluster", "core"]].to_parquet(out_dir / "clusters.parquet", index=False)
    pd.DataFrame(
        [{"cluster": c, "name": n, "description": f"{n}, a made up cluster for tests."} for c, n, _, _ in CLUSTERS]
    ).to_parquet(out_dir / "cluster_names.parquet", index=False)

    snap_dir = out_dir / "snapshots"
    snap_dir.mkdir(exist_ok=True)
    for day, snap in snapshots(df, rng).items():
        snap.sort_values("slug").to_csv(snap_dir / f"statuses_{day}.csv", index=False, lineterminator="\n")

    reqs = requests()
    # Review file: the reviewed gap has one answering company the matching missed, plus a
    # company read and rejected for the unanswered handheld request.
    answer = df[(df["batch_year"] >= 2019)].iloc[0]["slug"]
    pd.DataFrame(
        [
            {"rfs_id": "fixture-reviewed-gap", "slug": answer, "answers_request": 1, "note": "synthetic answer"},
            {"rfs_id": "fixture-handheld-dev", "slug": df.iloc[-2]["slug"], "answers_request": 0, "note": "synthetic non answer"},
        ]
    ).to_csv(out_dir / "rfs_reviews.csv", index=False, lineterminator="\n")
    (out_dir / "rfs.json").write_text(
        json.dumps({"note": "Synthetic requests for tests.", "requests": reqs}, indent=1), encoding="utf-8"
    )
    m = matches(df, reqs, rng)
    m.to_parquet(out_dir / "rfs_matches.parquet", index=False)

    stats = [{"cluster": c} for c, _, _, _ in CLUSTERS]
    names = {c: n for c, n, _, _ in CLUSTERS}
    momentum = gaps.momentum(df, stats, names, cfg["gaps"]["momentum"])
    computed = {"bridges": [], "graveyard": [], "rfs": python_rfs_results(df, reqs, m, cfg), "momentum": list(momentum.values())}
    (out_dir / "gaps_computed.json").write_text(json.dumps(computed), encoding="utf-8")

    trends = {v["name"]: v["trend"] for v in momentum.values()}
    print(f"wrote {len(df)} synthetic companies, {len(m)} request matches to {out_dir}; momentum {trends}")


if __name__ == "__main__":
    main()
