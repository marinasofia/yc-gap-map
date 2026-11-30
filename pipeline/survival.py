"""Survival models on the dbt survival marts: checks and a Cox model of time to shutdown.

Called by 07_analytics.py after dbt build. Reads mart_survival_spells and
mart_survival_curve from the DuckDB file and returns a dict for metrics.json.

1. Fits Kaplan Meier with late entry in lifelines and checks the dbt SQL curve against it.
   Any gap above 1e-6 stops the run, so the SQL implementation stays honest.
2. Fits a Cox proportional hazards model on company age, with late entry, by top level
   industry. Batch era is left out: with about two years of snapshots, a company's era
   almost fixes the ages at which it is observed, so era and age cannot be separated
   (mart_shutdown_hazard compares eras only at ages where they overlap). Team size is left
   out too: it is today's self reported size, so it partly measures the outcome.
3. Checks the proportional hazards assumption by refitting on two age windows (before and
   after age 5). lifelines has no Schoenfeld residuals for late entry data, and a ratio
   that holds in both windows is the assumption stated directly.
"""

from __future__ import annotations

import duckdb
import numpy as np
import pandas as pd
from lifelines import CoxPHFitter, KaplanMeierFitter

TOLERANCE = 1e-6
# The largest industry is the reference, so every ratio compares to a big, stable baseline.
INDUSTRY_REF = "B2B"
# Industries with too few shutdowns to estimate are pooled.
MIN_INDUSTRY_SHUTDOWNS = 5
CURVE_YEARS = list(range(0, 16))
SPLIT_MONTHS = 60


def load(db) -> tuple[pd.DataFrame, pd.DataFrame]:
    con = duckdb.connect(str(db), read_only=True)
    try:
        spells = con.execute("select * from mart_survival_spells").df()
        curve = con.execute("select * from mart_survival_curve order by months").df()
    finally:
        con.close()
    return spells, curve


def check_curve(spells: pd.DataFrame, curve: pd.DataFrame) -> float:
    """Largest difference between the dbt Kaplan Meier curve and lifelines on the same data."""
    km = KaplanMeierFitter().fit(spells["exit_months"], spells["is_shutdown"], entry=spells["entry_months"])
    ref = km.survival_function_at_times(curve["months"]).to_numpy()
    gap = float(np.max(np.abs(ref - curve["survival"].to_numpy())))
    if gap > TOLERANCE:
        raise ValueError(f"dbt Kaplan Meier curve differs from lifelines by {gap:.2e}")
    return gap


def at_years(curve: pd.DataFrame) -> list[dict]:
    """Survival and its 95 percent interval at each whole year of age (step function)."""
    out = []
    for y in CURVE_YEARS:
        upto = curve[curve["months"] <= y * 12]
        if upto.empty:
            out.append({"years": y, "survival": 1.0, "lower": 1.0, "upper": 1.0, "at_risk": None})
            continue
        last = upto.iloc[-1]
        out.append(
            {
                "years": y,
                "survival": round(float(last["survival"]), 4),
                "lower": round(float(last["ci_lower"]), 4),
                "upper": round(float(last["ci_upper"]), 4),
                "at_risk": int(last["at_risk"]),
            }
        )
    return out


def design(spells: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Model frame: one hot industry, with industries that have few shutdowns pooled."""
    df = spells[["entry_months", "exit_months", "is_shutdown", "industry"]].copy()
    deaths = df.groupby("industry")["is_shutdown"].sum()
    small = sorted(deaths[deaths < MIN_INDUSTRY_SHUTDOWNS].index)
    df["industry"] = df["industry"].where(~df["industry"].isin(small), "Other")
    x = pd.get_dummies(df[["industry"]], prefix_sep="=", dtype=float)
    x = x.drop(columns=[f"industry={INDUSTRY_REF}"])
    frame = pd.concat([df[["entry_months", "exit_months", "is_shutdown"]], x], axis=1)
    frame["is_shutdown"] = frame["is_shutdown"].astype(int)
    return frame, {"pooled_industries": small}


def fit(frame: pd.DataFrame) -> CoxPHFitter:
    return CoxPHFitter().fit(frame, duration_col="exit_months", event_col="is_shutdown", entry_col="entry_months")


def age_window(frame: pd.DataFrame, lo: float, hi: float) -> pd.DataFrame:
    """The part of every spell between ages lo and hi: later entry, earlier censoring."""
    w = frame[(frame["entry_months"] < hi) & (frame["exit_months"] > lo)].copy()
    w["is_shutdown"] = (w["is_shutdown"] == 1) & (w["exit_months"] <= hi)
    w["is_shutdown"] = w["is_shutdown"].astype(int)
    w["entry_months"] = w["entry_months"].clip(lower=lo)
    w["exit_months"] = w["exit_months"].clip(upper=hi)
    return w


def cox(spells: pd.DataFrame) -> dict:
    frame, notes = design(spells)
    cph = fit(frame)
    s = cph.summary
    young = fit(age_window(frame, 0, SPLIT_MONTHS)).summary["exp(coef)"]
    old = fit(age_window(frame, SPLIT_MONTHS, 10_000)).summary["exp(coef)"]
    terms = []
    for name, r in s.iterrows():
        kind, level = str(name).split("=", 1)
        terms.append(
            {
                "term": kind,
                "level": level,
                "hazard_ratio": round(float(r["exp(coef)"]), 3),
                "lower": round(float(r["exp(coef) lower 95%"]), 3),
                "upper": round(float(r["exp(coef) upper 95%"]), 3),
                "p": round(float(r["p"]), 4),
                "hazard_ratio_under_5": round(float(young[name]), 3),
                "hazard_ratio_5_plus": round(float(old[name]), 3),
            }
        )
    return {
        "reference": INDUSTRY_REF,
        "companies": len(frame),
        "shutdowns": int(frame["is_shutdown"].sum()),
        "concordance": round(float(cph.concordance_index_), 3),
        "terms": terms,
        **notes,
    }


def run(db, log) -> dict:
    spells, curve = load(db)
    gap = check_curve(spells, curve)
    log.info("dbt Kaplan Meier curve matches lifelines (max gap %.1e)", gap)
    model = cox(spells)
    log.info(
        "Cox model: %d companies, %d shutdowns, concordance %.3f",
        model["companies"],
        model["shutdowns"],
        model["concordance"],
    )
    outcomes = spells["outcome"].value_counts().to_dict()
    return {
        "window": {
            "first_snapshot": str(spells["entry_date"].min())[:10],
            "last_snapshot": str(spells["end_date"].max())[:10],
        },
        "companies": len(spells),
        "outcomes": {k: int(v) for k, v in outcomes.items()},
        "curve": at_years(curve),
        "cox": model,
    }


if __name__ == "__main__":
    # Standalone check on any built warehouse, for example the CI fixture database:
    # uv run python pipeline/survival.py analytics/fixtures/fixtures.duckdb
    import sys

    from common import get_logger

    run(sys.argv[1], get_logger("survival"))
