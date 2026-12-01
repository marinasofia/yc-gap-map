"""Run the dbt project on DuckDB and export the marts as JSON for the metrics page.

1. dbt build: staging, intermediate and mart models plus every test. Any failing test stops the run.
   Then dbt source freshness: the snapshot must be under 60 days old.
2. dbt docs generate --static: one self contained HTML file, copied to the site.
3. Survival models (survival.py): checks the dbt Kaplan Meier curve against lifelines and
   fits a Cox model of time to shutdown.
4. Write site/public/data/metrics.json from the marts and the survival results.

Momentum and RFS settings come from config.yaml, so dbt and 06_gaps.py use the same rules.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

import duckdb
import yaml

import survival
from common import ROOT, get_logger, latest_raw, load_config, path

PROJECT = ROOT / "analytics"


def dbt_vars(cfg: dict) -> dict:
    mc, rc = cfg["gaps"]["momentum"], cfg["gaps"]["rfs"]
    data_date = latest_raw(cfg).stem.split("_")[-1]
    return {
        "as_of_year": int(data_date[:4]),
        "momentum_years": mc["years"],
        "rising_ratio": mc["rising_ratio"],
        "cooling_ratio": mc["cooling_ratio"],
        "momentum_min_companies": mc["min_companies"],
        "rfs_min_batches_since": rc["min_batches_since"],
    }


def dbt(args: list[str], log) -> None:
    exe = Path(sys.executable).with_name("dbt")
    cmd = [str(exe), *args, "--profiles-dir", ".", "--no-use-colors"]
    log.info("dbt %s", " ".join(args[:1]))
    res = subprocess.run(cmd, cwd=PROJECT, capture_output=True, text=True)
    keep = ("Done.", "FAIL", "ERROR", "WARN", "freshness of")
    tail = [ln for ln in res.stdout.splitlines() if any(k in ln for k in keep)]
    for line in tail:
        log.info("  %s", line.split("  ", 1)[-1].strip())
    if res.returncode != 0:
        sys.stdout.write(res.stdout[-4000:])
        raise SystemExit(f"dbt {args[0]} failed")


def counts(log) -> dict:
    """Models and tests that ran, from dbt's run_results.json."""
    results = json.loads((PROJECT / "target" / "run_results.json").read_text(encoding="utf-8"))["results"]
    kinds = [r["unique_id"].split(".")[0] for r in results]
    out = {"models": kinds.count("model"), "tests": kinds.count("test")}
    log.info("dbt ran %d models and %d tests", out["models"], out["tests"])
    return out


def rows(con, sql: str) -> list[dict]:
    cur = con.execute(sql)
    cols = [d[0] for d in cur.description]
    out = []
    for r in cur.fetchall():
        d = {}
        for c, v in zip(cols, r, strict=True):
            d[c] = round(v, 4) if isinstance(v, float) else v
        out.append(d)
    return out


def export(db: Path, dbt_counts: dict, cfg: dict) -> dict:
    con = duckdb.connect(str(db), read_only=True)
    try:
        kpis = rows(con, "select * from mart_kpis")[0]
        return {
            "kpis": kpis,
            "dbt": dbt_counts,
            "cohorts": rows(
                con,
                """
                select batch_year as year, companies, active_share as active, acquired_share as acquired,
                       public_share as public, inactive_share as inactive
                from mart_cohort_survival order by batch_year""",
            ),
            "rising": rows(
                con,
                """
                select cluster_id as cluster, cluster_name as name, first_year, last_year, counts, share_ratio as ratio
                from mart_cluster_momentum where trend = 'rising'
                order by share_ratio desc nulls first, window_companies desc limit 10""",
            ),
            "cooling": rows(
                con,
                """
                select cluster_id as cluster, cluster_name as name, first_year, last_year, counts, share_ratio as ratio
                from mart_cluster_momentum where trend = 'cooling'
                order by share_ratio asc limit 10""",
            ),
            "dying_sectors": rows(
                con,
                """
                select sector as name, industry, mature_companies, failure_rate, early_failure_rate,
                       acquisition_rate, median_dead_batch_year, funded_last_3_years
                from mart_industry_outcomes where is_ranked order by failure_rate desc limit 10""",
            ),
            "dying_clusters": rows(
                con,
                """
                select cluster_id as cluster, cluster_name as name, mature_companies, failure_rate, early_failure_rate,
                       acquisition_rate, median_dead_batch_year, funded_last_3_years, trend
                from mart_cluster_outcomes where is_ranked order by failure_rate desc limit 10""",
            ),
            # Every cluster, for the map's cluster card. Rates use mature cohorts only.
            "clusters": rows(
                con,
                """
                select cluster_id as cluster, mature_companies, failure_rate, acquisition_rate, exit_rate,
                       early_failure_rate, median_dead_batch_year, funded_last_3_years, trend, failure_rank, is_ranked
                from mart_cluster_outcomes order by cluster_id""",
            ),
            "hazard": rows(
                con,
                """
                select group_type, group_name, age_band, years_at_risk, shutdowns, acquisitions,
                       shutdown_rate, acquisition_rate
                from mart_shutdown_hazard where is_reliable and group_type in ('all', 'era')
                order by group_type, group_name, band_order""",
            ),
            "rfs": {
                "coverage": rows(con, "select coverage, count(*) as requests from mart_rfs_coverage group by 1 order by 2 desc"),
                "unanswered": rows(
                    con,
                    """
                    select rfs_id as id, rfs_title as title, rfs_list as list, first_batch_code as first_batch,
                           batches_since, matches_after, reviewed_answers
                    from mart_rfs_coverage where not is_too_new
                    order by matches_after + reviewed_answers, batches_since desc limit 10""",
                ),
            },
        }
    finally:
        con.close()


def main() -> None:
    log = get_logger("analytics")
    cfg = load_config()
    start = time.time()
    v = json.dumps(dbt_vars(cfg))
    dbt(["build", "--vars", v], log)
    dbt_counts = counts(log)
    # Warns after 35 days without a refresh and fails after 60 (see _sources.yml).
    dbt(["source", "freshness"], log)
    dbt(["docs", "generate", "--static", "--vars", v], log)
    site = path(cfg, "site_data_dir")
    docs_dir = site.parent / "dbt-docs"
    docs_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(PROJECT / "target" / "static_index.html", docs_dir / "index.html")
    db = path(cfg, "interim_dir") / "analytics.duckdb"
    metrics = export(db, dbt_counts, cfg)
    metrics["survival"] = survival.run(db, log)
    # Metric definitions for the site's glossary, from the same file the tests check against.
    spec = yaml.safe_load((PROJECT / "metric_spec.yml").read_text(encoding="utf-8"))["metrics"]
    metrics["definitions"] = [{k: m[k] for k in ("name", "definition", "grain", "filters", "decision")} for m in spec]
    out = site / "metrics.json"
    out.write_text(json.dumps(metrics, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    log.info(
        "wrote %s (%.1f KB) and dbt docs (%.2f MB) in %.1fs",
        out.name,
        out.stat().st_size / 1e3,
        (docs_dir / "index.html").stat().st_size / 1e6,
        time.time() - start,
    )


if __name__ == "__main__":
    main()
