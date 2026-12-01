"""Join companies, clusters, labels, and gaps into the static JSON the site loads.

Outputs in site/public/data/:
  companies.json  columnar arrays, one entry per company
  clusters.json   name, description, center, size, status mix, momentum
  gaps.json       kept gap labels with map positions and live numbers
  regions.json    named groups of markets, for orienting the map
  meta.json       build date, data date, counts, attribution
"""

from __future__ import annotations

import json
import re
from datetime import date
from urllib.parse import urlsplit

import numpy as np
import pandas as pd

from common import ROOT, get_logger, latest_raw, load_config, match_labels, path

STATUSES = ["Active", "Acquired", "Public", "Inactive"]


def fix_mojibake(s: str) -> str:
    """Undo UTF-8 text that was decoded as cp1252 upstream (for example a curly quote shown as three characters)."""
    if "â€" not in s and "Ã" not in s:
        return s
    try:
        return s.encode("cp1252").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return s


def safe_url(u: str) -> str:
    """Return an https or http URL, or "" if the value is anything else."""
    u = (u or "").strip()
    if not u:
        return ""
    if not re.match(r"^[a-z][a-z0-9+.-]*://", u, re.I):
        u = "https://" + u
    parts = urlsplit(u)
    if parts.scheme.lower() not in ("http", "https") or not parts.netloc or any(c in u for c in " \"'<>"):
        return ""
    try:
        _ = parts.port  # raises on junk such as "javascript:alert(1)" read as host:port
    except ValueError:
        return ""
    if "." not in (parts.hostname or ""):
        return ""
    return u


def check_labels(cluster_labels: list, gap_labels: list) -> None:
    """Labels are model written, so check their shape before they reach the site."""

    def text(v, n):
        return isinstance(v, str) and 0 < len(v) <= n and "\u2014" not in v and "\u2013" not in v

    for lab in cluster_labels:
        ok = (
            isinstance(lab.get("cluster"), int)
            and text(lab.get("name"), 60)
            and text(lab.get("description"), 300)
            and isinstance(lab.get("sample_slugs"), list)
            and all(isinstance(x, str) for x in lab["sample_slugs"])
        )
        if not ok:
            raise ValueError(f"bad cluster label: {lab}")
    for g in gap_labels:
        ok = g.get("type") in ("bridge", "graveyard", "rfs") and isinstance(g.get("keep"), bool) and isinstance(g.get("id"), str)
        if ok and g["keep"]:
            ok = (
                text(g.get("title"), 80)
                and text(g.get("pitch"), 400)
                and text(g.get("why_now"), 300)
                and isinstance(g.get("nearest"), list)
            )
        if not ok:
            raise ValueError(f"bad gap label: {g.get('id')}")


def blurb(row, n: int) -> str:
    if row.one_liner:
        return fix_mojibake(row.one_liner)
    text = fix_mojibake(row.long_description or "").strip()
    return text if len(text) <= n else text[: text.rfind(" ", 0, n)] + "..."


def build_companies(df: pd.DataFrame, cfg: dict) -> dict:
    batches = sorted(df["batch_short"].unique(), key=lambda b: df.loc[df["batch_short"] == b, "batch_sort"].iat[0])
    bidx = {b: i for i, b in enumerate(batches)}
    unknown = set(df["status"]) - set(STATUSES)
    if unknown:
        raise ValueError(f"unknown statuses {unknown}")
    # Same rule as mart_industry_outcomes: the sub industry, else the top level industry.
    sector = [str(v[1]) if len(v) > 1 else str(v[0]) if len(v) else "Unspecified" for v in df["industries"]]
    sectors = sorted(set(sector))
    sidx = {x: i for i, x in enumerate(sectors)}
    return {
        "sectors": sectors,
        "sector": [sidx[x] for x in sector],
        "statuses": STATUSES,
        "batches": batches,
        "batch_dates": [df.loc[df["batch_short"] == b, "batch_date"].iat[0].strftime("%Y-%m") for b in batches],
        "name": [fix_mojibake(n) for n in df["name"]],
        "slug": df["slug"].tolist(),
        "one_liner": [blurb(r, cfg["site"]["fallback_chars"]) for r in df.itertuples()],
        "website": [safe_url(u) for u in df["website"].fillna("")],
        "x": df["x"].round(3).tolist(),
        "y": df["y"].round(3).tolist(),
        "cluster": df["cluster"].astype(int).tolist(),
        "status": [STATUSES.index(s) for s in df["status"]],
        "batch": [bidx[b] for b in df["batch_short"]],
    }


def build_regions(stats: list, df: pd.DataFrame, sector: list, rc: dict) -> tuple[list, dict]:
    """Group markets by map position and name each group after its most common sector."""
    ids = [s["cluster"] for s in stats]
    from sklearn.cluster import KMeans  # ml group, like the clustering steps

    centers = np.array([[s["x"], s["y"]] for s in stats])
    lab = KMeans(n_clusters=rc["count"], n_init=10, random_state=rc["seed"]).fit_predict(centers)
    region_of = {c: int(r) for c, r in zip(ids, lab, strict=True)}
    sec = pd.Series(sector, index=df.index)
    out = []
    for r in range(rc["count"]):
        mask = df["cluster"].map(region_of).eq(r)
        top = sec[mask].value_counts().index[0]
        out.append(
            {
                "id": r,
                "name": rc["names"].get(top, top),
                "x": round(float(df.loc[mask, "x"].median()), 3),
                "y": round(float(df.loc[mask, "y"].median()), 3),
                "size": int(mask.sum()),
                "markets": sorted(c for c, rr in region_of.items() if rr == r),
            }
        )
    return out, region_of


def build_clusters(stats: list, labels: dict, momentum: dict) -> list:
    out = []
    for s in stats:
        c = s["cluster"]
        lab = labels.get(c, {})
        m = momentum.get(c, {})
        out.append(
            {
                "id": c,
                "name": lab.get("name", f"Cluster {c}"),
                "description": lab.get("description", ""),
                "x": s["x"],
                "y": s["y"],
                "size": s["size"],
                "status": s["status"],
                "batch_first": s["batch_first"],
                "batch_last": s["batch_last"],
                "trend": m.get("trend", "steady"),
                "trend_years": m.get("years", []),
                "trend_counts": m.get("counts", []),
            }
        )
    return out


def build_gaps(
    labels_gaps: list,
    computed: dict,
    cluster_labels: dict,
    centers: dict,
    df: pd.DataFrame,
    rfs: dict,
    log,
    answered: frozenset = frozenset(),
) -> list:
    """Attach live numbers and positions to each kept gap label.

    Bridge and graveyard labels are anchored by cluster names, so they survive renumbering.
    A kept label whose gap no longer qualifies is dropped with a warning, and so is a request
    gap that review found an answering company for (answered). Graveyard gaps sit
    at their cluster center; the others at the mean position of their nearest companies.
    """
    by_name = {lab["name"]: c for c, lab in cluster_labels.items()}
    slug_idx = {s: i for i, s in enumerate(df["slug"])}
    bridges = {frozenset(b["clusters"]): b for b in computed["bridges"]}
    graves = {g["cluster"]: g for g in computed["graveyard"]}
    reqs = {g["id"]: g for g in computed["rfs"]}
    out, lost = [], []

    def companies(slugs):
        return [slug_idx[s] for s in slugs if s in slug_idx]

    def mean_xy(idx):
        # The spec places a gap at the 2D midpoint of its nearest companies.
        return {"x": round(float(df.loc[idx, "x"].mean()), 3), "y": round(float(df.loc[idx, "y"].mean()), 3)}

    for lab in labels_gaps:
        if not lab["keep"]:
            continue
        base = {k: lab[k] for k in ("id", "type", "title", "pitch", "why_now")}
        if lab["type"] == "bridge":
            ids = [by_name.get(n) for n in lab["anchor"]]
            b = bridges.get(frozenset(ids)) if None not in ids else None
            if b is None:
                lost.append(lab["id"])
                continue
            near = companies(x["slug"] for x in b["nearest"])
            base.update(
                clusters=b["clusters"],
                **mean_xy(near),
                numbers={"relatedness": b["relatedness"], "valley_ratio": b["valley_ratio"]},
                nearest=near[:5],
            )
        elif lab["type"] == "graveyard":
            c = by_name.get(lab["anchor"])
            g = graves.get(c)
            if g is None:
                lost.append(lab["id"])
                continue
            base.update(
                clusters=[c],
                x=centers[c][0],
                y=centers[c][1],
                numbers={k: g[k] for k in ("size", "inactive", "inactive_share", "median_dead_year", "recent_companies")},
                nearest=companies(lab["nearest"]),
            )
        else:
            g = reqs.get(lab["id"])
            if g is None:
                lost.append(lab["id"])
                continue
            if g["rfs_id"] in answered:
                log.info("request gap %s has an answering company on review, so it is left off the map", lab["id"])
                continue
            r = rfs[g["rfs_id"]]
            near = companies(x["slug"] for x in g["closest"])
            base.update(
                clusters=sorted({int(df.at[i, "cluster"]) for i in near} - {-1}),
                **mean_xy(near),
                numbers={k: g[k] for k in ("matches_after", "matches_before", "batches_since")},
                rfs={"title": r["title"], "list": r["list"], "posted": r["posted"], "source": r["source"]},
                nearest=near,
            )
        out.append(base)
    for gid in lost:
        log.warning("gap %s no longer qualifies on this data, so it is left off the map", gid)
    return out


def main() -> None:
    log = get_logger("site_data")
    cfg = load_config()
    interim = path(cfg, "interim_dir")
    out_dir = path(cfg, "site_data_dir")
    out_dir.mkdir(parents=True, exist_ok=True)

    df = pd.read_parquet(interim / "companies.parquet")
    df = df.join(pd.read_parquet(interim / "clusters.parquet", columns=["x", "y", "cluster"]))
    stats = json.loads((interim / "cluster_stats.json").read_text(encoding="utf-8"))
    computed = json.loads((interim / "gaps_computed.json").read_text(encoding="utf-8"))
    labels_gaps = json.loads((path(cfg, "labels_dir") / "gaps.json").read_text(encoding="utf-8"))
    rfs_doc = json.loads((ROOT / cfg["paths"]["rfs"]).read_text(encoding="utf-8"))
    check_labels(json.loads((path(cfg, "labels_dir") / "clusters.json").read_text(encoding="utf-8")), labels_gaps)
    cluster_labels = match_labels(cfg, log)
    momentum = {m["cluster"]: m for m in computed["momentum"]}
    reviews = pd.read_csv(path(cfg, "labels_dir") / "rfs_unanswered_review.csv")
    answered = frozenset(reviews.loc[reviews["answers_request"] == 1, "rfs_id"])
    centers = {s["cluster"]: (s["x"], s["y"]) for s in stats}

    sector = [str(v[1]) if len(v) > 1 else str(v[0]) if len(v) else "Unspecified" for v in df["industries"]]
    regions, region_of = build_regions(stats, df, sector, cfg["site"]["regions"])
    clusters = build_clusters(stats, cluster_labels, momentum)
    for k in clusters:
        k["region"] = region_of[k["id"]]
    files = {
        "companies.json": build_companies(df, cfg),
        "clusters.json": clusters,
        "regions.json": regions,
        "gaps.json": build_gaps(
            labels_gaps, computed, cluster_labels, centers, df, {r["id"]: r for r in rfs_doc["requests"]}, log, answered
        ),
    }
    raw = latest_raw(cfg)
    files["meta.json"] = {
        "built": date.today().isoformat(),
        "data_date": raw.stem.split("_")[-1],
        "companies": len(df),
        "clusters": len(stats),
        "gaps": len(files["gaps.json"]),
        "rfs_requests": len(rfs_doc["requests"]),
        "embedding_model": f"{cfg['embed']['model']}@{cfg['embed']['revision'][:7]}",
        "sources": {
            "companies": "https://github.com/yc-oss/api",
            "rfs": "https://www.ycombinator.com/rfs",
        },
    }
    for name, obj in files.items():
        (out_dir / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    sizes = ", ".join(f"{n} {(out_dir / n).stat().st_size / 1e6:.2f} MB" for n in files)
    counts = pd.Series([g["type"] for g in files["gaps.json"]]).value_counts().to_dict()
    log.info("wrote %s; gaps on map %s", sizes, counts)
    assert np.isfinite([g["x"] for g in files["gaps.json"]]).all()


if __name__ == "__main__":
    main()
