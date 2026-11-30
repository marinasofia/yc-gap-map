"""Rebuild past status snapshots from the git history of the upstream data repository.

The source publishes only each company's current status. Its repository, though, commits
companies/all.json almost daily, so every past version of the file is a dated snapshot.
This script takes the first commit of each month and writes it in the same format as the
snapshots the pipeline saves on every run: data/snapshots/statuses_<date>.csv.

Run on demand, once: uv run python pipeline/backfill_status_history.py
It makes a partial clone (commit history only, about 8 MB) and fetches just the file
versions it needs. Existing snapshot files are never overwritten.
"""

from __future__ import annotations

import importlib
import json
import subprocess
import tempfile
from pathlib import Path

import pandas as pd

from common import get_logger, load_config, path

clean = importlib.import_module("02_clean")

REPO = "https://github.com/yc-oss/api.git"
FILE = "companies/all.json"


def git(*args: str, cwd: Path) -> str:
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout


def monthly_commits(log_text: str) -> list[tuple[str, str]]:
    """From `sha date` lines (newest first), the earliest commit of each calendar month."""
    first: dict[str, tuple[str, str]] = {}
    for line in log_text.splitlines():
        sha, stamp = line.split()
        day = stamp[:10]
        first[day[:7]] = (sha, day)  # newest first, so the last write per month is its earliest
    return [first[m] for m in sorted(first)]


def to_snapshot(records: list[dict]) -> pd.DataFrame:
    """Same columns and rules as 02_clean: known statuses only, parseable batches only."""
    df = pd.DataFrame(records).reindex(columns=["slug", "batch", "status"])
    df["slug"] = df["slug"].map(clean.text)
    df = df[df["slug"] != ""].drop_duplicates(subset="slug", keep="first")
    raw_status = df["status"].fillna("").str.strip().str.lower()
    unknown = sorted(set(raw_status) - clean.STATUSES.keys())
    if unknown:
        raise ValueError(f"Unknown status values: {unknown}")
    df["status"] = raw_status.map(clean.STATUSES)
    parsed = df["batch"].map(clean.parse_batch)
    df = df[parsed.notna()].copy()
    df["batch_short"] = [p["batch_short"] for p in parsed.dropna()]
    return df[["slug", "batch_short", "status"]].sort_values("slug")


def main() -> None:
    log = get_logger("backfill")
    cfg = load_config()
    out_dir = path(cfg, "snapshots_dir")
    out_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "api"
        subprocess.run(
            ["git", "clone", "-q", "--filter=blob:none", "--no-checkout", "--single-branch", REPO, str(repo)],
            check=True,
        )
        commits = monthly_commits(git("log", "--format=%H %cI", "--", FILE, cwd=repo))
        log.info("found %d months of history, %s to %s", len(commits), commits[0][1], commits[-1][1])

        written = 0
        for sha, day in commits:
            out = out_dir / f"statuses_{day}.csv"
            if out.exists() or any(out_dir.glob(f"statuses_{day[:7]}-*.csv")):
                continue  # keep snapshots the pipeline saved itself
            records = json.loads(git("show", f"{sha}:{FILE}", cwd=repo))
            snap = to_snapshot(records)
            snap.to_csv(out, index=False, lineterminator="\n")
            written += 1
            log.info("%s: %d companies from commit %s", out.name, len(snap), sha[:10])
    log.info("wrote %d snapshots to %s", written, out_dir.name)


if __name__ == "__main__":
    main()
