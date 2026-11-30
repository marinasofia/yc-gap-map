"""Normalize fields, dedupe, parse batches, and build the text to embed."""

from __future__ import annotations

import json
import re

import pandas as pd

from common import get_logger, latest_raw, load_config, path

KEEP = [
    "id",
    "name",
    "slug",
    "one_liner",
    "long_description",
    "batch",
    "status",
    "tags",
    "industries",
    "regions",
    "team_size",
    "website",
    "url",
]

# Season order inside a year, and the month each batch roughly starts.
SEASONS = {"winter": (0, 1, "W"), "spring": (1, 4, "X"), "summer": (2, 6, "S"), "fall": (3, 9, "F")}
STATUSES = {"active": "Active", "inactive": "Inactive", "acquired": "Acquired", "public": "Public"}
BATCH_RE = re.compile(r"^(winter|spring|summer|fall)\s+(\d{4})$", re.I)
SHORT_RE = re.compile(r"^([WXSF])(\d{2})$", re.I)
SHORT_SEASON = {v[2]: k for k, v in SEASONS.items()}


def parse_batch(raw: object) -> dict | None:
    """Return season, year, sort key, start date and short code, or None if unparseable."""
    if not isinstance(raw, str):
        return None
    s = raw.strip()
    if m := BATCH_RE.match(s):
        season, year = m.group(1).lower(), int(m.group(2))
    elif m := SHORT_RE.match(s):
        season, year = SHORT_SEASON[m.group(1).upper()], 2000 + int(m.group(2))
    else:
        return None
    order, month, code = SEASONS[season]
    return {
        "batch_season": season.title(),
        "batch_year": year,
        "batch_sort": year * 4 + order,
        "batch_date": pd.Timestamp(year=year, month=month, day=1),
        "batch_short": f"{code}{year % 100:02d}",
    }


def as_list(v: object) -> list[str]:
    if isinstance(v, list):
        return [str(x).strip() for x in v if str(x).strip()]
    return []


def text(v: object) -> str:
    return " ".join(v.split()) if isinstance(v, str) else ""


def main() -> None:
    log = get_logger("clean")
    cfg = load_config()
    src = latest_raw(cfg)
    records = json.loads(src.read_text(encoding="utf-8"))
    log.info("loaded %d companies from %s", len(records), src.name)

    df = pd.DataFrame(records).reindex(columns=KEEP)
    for col in ("tags", "industries", "regions"):
        df[col] = df[col].map(as_list)
    for col in ("name", "slug", "one_liner", "long_description", "website", "url"):
        df[col] = df[col].map(text)
    df["team_size"] = pd.to_numeric(df["team_size"], errors="coerce").astype("Int64")

    before = len(df)
    df = df.drop_duplicates(subset="slug", keep="first").drop_duplicates(subset="id", keep="first")
    log.info("dropped %d duplicates", before - len(df))

    raw_status = df["status"].fillna("").str.strip().str.lower()
    unknown = sorted(set(raw_status) - STATUSES.keys())
    if unknown:
        raise ValueError(f"Unknown status values: {unknown}")
    df["status"] = raw_status.map(STATUSES)

    parsed = df["batch"].map(parse_batch)
    failed = df.loc[parsed.isna(), "batch"]
    unexpected = sorted(set(failed.fillna("<null>")) - set(cfg["clean"]["unparsed_batches_allowed"]))
    if unexpected:
        raise ValueError(f"Batches that failed to parse: {unexpected}")
    log.info("dropped %d companies with unparsed batch %s", len(failed), sorted(set(failed)))
    df = df[parsed.notna()].copy()
    df = df.join(pd.DataFrame(parsed.dropna().tolist(), index=df.index))

    empty = (df["one_liner"] == "") & (df["long_description"] == "")
    log.info("dropped %d companies with no one liner and no description", int(empty.sum()))
    df = df[~empty].copy()

    n = cfg["clean"]["description_chars"]
    df["embed_text"] = [
        ". ".join(p for p in (ol, desc[:n].strip(), ", ".join(tags)) if p)
        for ol, desc, tags in zip(df["one_liner"], df["long_description"], df["tags"], strict=True)
    ]

    # When the snapshot was downloaded, from the raw file name. dbt checks it for freshness.
    df["fetched_at"] = pd.Timestamp(src.stem.split("_")[-1])
    df = df.sort_values(["batch_sort", "name"]).reset_index(drop=True)
    out = path(cfg, "interim_dir") / "companies.parquet"
    out.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(out, index=False)
    log.info("saved %d companies to %s", len(df), out.relative_to(out.parents[2]))
    write_status_snapshot(df, src.stem.split("_")[-1], cfg, log)


def write_status_snapshot(df: pd.DataFrame, data_date: str, cfg: dict, log) -> None:
    """Keep a small, committed record of every company's status on the data date.

    The source only has a company's current status, with no dates. One snapshot per run,
    kept in git, builds the status history that survival analysis needs.
    """
    snap = df[["slug", "batch_short", "status"]].sort_values("slug")
    out = path(cfg, "snapshots_dir") / f"statuses_{data_date}.csv"
    out.parent.mkdir(parents=True, exist_ok=True)
    snap.to_csv(out, index=False, lineterminator="\n")
    log.info("saved status snapshot %s (%d rows)", out.name, len(snap))


if __name__ == "__main__":
    main()
