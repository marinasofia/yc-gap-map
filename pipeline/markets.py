"""Market verdicts: for every map cluster, how companies end and whether the market is growing.

Called by 07_analytics.py after dbt build. Reads mart_market_rates and mart_cluster_momentum
from the DuckDB file and returns a dict for metrics.json.

1. Shrunk rates (empirical Bayes). Failure and exit rates of small clusters are mostly
   noise, so each is pulled toward the YC average by a beta prior fitted to the clusters by
   the method of moments. The SQL in mart_market_rates computes the shrunk rates; this module
   recomputes them, stops the run if any differ by more than 1e-9, and adds the posterior
   interval. A cluster is riskier or safer than YC only when its whole interval is on one side
   of the average.
2. Share trend with an interval. Instead of comparing two endpoint years, a binomial
   regression of each cluster's companies on the batch total, with logit(share) linear in the
   year, fitted over the last trend_years full years. exp(slope) is the yearly growth of the
   share's odds, close to the yearly growth of the share itself when shares are small.
   Standard errors are inflated by the Pearson dispersion when the counts vary more than a
   binomial would (quasi binomial), so a noisy cluster does not look certain.
3. Verdict. The growth class and the survival class pick one of eight verdicts, each with
   what to do about it.
"""

from __future__ import annotations

import duckdb
import numpy as np
import pandas as pd
from scipy import stats

TOLERANCE = 1e-9
MAX_ITER = 100

VERDICTS = {
    ("rising", "riskier"): (
        "Crowding into risk",
        "New companies keep arriving in a market that fails more often than YC overall. "
        "Enter only with a reason the earlier companies failed that no longer holds.",
    ),
    ("rising", "safer"): (
        "Hot",
        "Companies survive at least as well as YC overall, and new competition is growing fastest here. "
        "Enter with a clear wedge, or look at the empty space next to it.",
    ),
    ("rising", "average"): (
        "Hot",
        "Companies survive at least as well as YC overall, and new competition is growing fastest here. "
        "Enter with a clear wedge, or look at the empty space next to it.",
    ),
    ("rising", "too new"): (
        "New and hot",
        "Growing fast, but too few companies are old enough to show how they end. Treat survival as unknown, not as good.",
    ),
    ("steady", "riskier"): (
        "Risky and quiet",
        "Fails more often than YC overall and attention is not growing. "
        "Worth a look only if something removed the reason earlier companies died.",
    ),
    ("cooling", "riskier"): (
        "Risky and quiet",
        "Fails more often than YC overall and attention is moving away. "
        "Worth a look only if something removed the reason earlier companies died.",
    ),
    ("steady", "safer"): (
        "Quiet and durable",
        "Companies survive better than YC overall and the share of new entrants is not growing. The least crowded good bet.",
    ),
    ("cooling", "safer"): (
        "Quiet and durable",
        "Companies survive better than YC overall and a shrinking share of each batch enters. The least crowded good bet.",
    ),
    ("steady", "average"): (
        "Steady",
        "Average survival and a steady share of each batch. Judge the specific idea, not the market.",
    ),
    ("cooling", "average"): (
        "Cooling",
        "Average survival and a falling share of each batch. Find out why founders moved on before entering.",
    ),
    ("steady", "too new"): (
        "Too new to judge",
        "Too few companies are old enough to show how they end, and entry is not clearly growing.",
    ),
    ("cooling", "too new"): (
        "Too new to judge",
        "Too few companies are old enough to show how they end, and entry is falling.",
    ),
}


def load(db) -> tuple[pd.DataFrame, pd.DataFrame]:
    con = duckdb.connect(str(db), read_only=True)
    try:
        rates = con.execute("select * from mart_market_rates order by cluster_id").df()
        momentum = con.execute("select cluster_id, trend from mart_cluster_momentum").df()
    finally:
        con.close()
    return rates, momentum


def beta_prior(n: np.ndarray, k: np.ndarray, min_n: int) -> tuple[float, float]:
    """Prior mean and strength (in companies) by the method of moments.

    Uses groups with at least min_n trials. The between group variance is the weighted
    variance of the observed rates minus the part binomial sampling alone explains.
    """
    n, k = np.asarray(n, dtype=float), np.asarray(k, dtype=float)
    keep = n >= min_n
    n, k = n[keep], k[keep]
    p = k.sum() / n.sum()
    observed = np.sum(n * (k / n - p) ** 2) / n.sum()
    sampling = p * (1 - p) * len(n) / n.sum()
    tau2 = max(observed - sampling, 1e-4)
    return float(p), float(p * (1 - p) / tau2 - 1)


def shrink(n, k, p: float, m: float, level: float) -> dict:
    """Posterior mean and equal tailed interval of a Beta(p m, (1 - p) m) prior after k of n."""
    a, b = k + p * m, n - k + (1 - p) * m
    tail = (1 - level) / 2
    return {
        "shrunk": a / (a + b),
        "lower": stats.beta.ppf(tail, a, b),
        "upper": stats.beta.ppf(1 - tail, a, b),
    }


def share_trend(counts, totals, level: float) -> dict:
    """Quasi binomial regression of counts on totals with logit(share) linear in the year.

    Returns the yearly odds multiplier exp(slope), its interval, the dispersion used, and
    whether the fit converged. Years are centered, so the slope does not depend on the
    calendar.
    """
    y, n = np.asarray(counts, dtype=float), np.asarray(totals, dtype=float)
    t = np.arange(len(y), dtype=float)
    x = np.column_stack([np.ones_like(t), t - t.mean()])
    beta = np.array([np.log((y.sum() + 0.5) / (n.sum() - y.sum() + 0.5)), 0.0])
    converged = False
    for _ in range(MAX_ITER):
        mu = 1 / (1 + np.exp(-(x @ beta)))
        w = n * mu * (1 - mu)
        info = x.T @ (w[:, None] * x)
        step = np.linalg.solve(info, x.T @ (y - n * mu))
        beta = beta + step
        if np.max(np.abs(step)) < 1e-10:
            converged = True
            break
    mu = 1 / (1 + np.exp(-(x @ beta)))
    w = n * mu * (1 - mu)
    info = x.T @ (w[:, None] * x)
    pearson = float(np.sum((y - n * mu) ** 2 / w))
    dof = len(y) - 2
    dispersion = max(1.0, pearson / dof) if dof > 0 else 1.0
    se = float(np.sqrt(dispersion * np.linalg.inv(info)[1, 1]))
    z = stats.norm.ppf(1 - (1 - level) / 2)
    slope = float(beta[1])
    return {
        "multiplier": float(np.exp(slope)),
        "lower": float(np.exp(slope - z * se)),
        "upper": float(np.exp(slope + z * se)),
        "dispersion": dispersion,
        "converged": converged,
    }


def survival_class(judged: bool, lower: float, upper: float, baseline: float) -> str:
    if not judged:
        return "too new"
    if lower > baseline:
        return "riskier"
    if upper < baseline:
        return "safer"
    return "average"


def growth_class(trend: dict | None) -> str:
    if trend is None or not trend["converged"]:
        return "steady"
    if trend["lower"] > 1:
        return "rising"
    if trend["upper"] < 1:
        return "cooling"
    return "steady"


def check_sql(rates: pd.DataFrame, kind: str, p: float, m: float) -> float:
    """Largest difference between the SQL shrunk rate and the same formula here."""
    n, k = rates["mature_companies"].to_numpy(float), rates[f"{kind}s"].to_numpy(float)
    gaps = [
        abs(float(rates[f"{kind}_prior_mean"].iloc[0]) - p),
        abs(float(rates[f"{kind}_prior_strength"].iloc[0]) - m) / m,
        float(np.max(np.abs((k + p * m) / (n + m) - rates[f"{kind}_shrunk"].to_numpy(float)))),
    ]
    gap = max(gaps)
    if gap > TOLERANCE:
        raise ValueError(f"dbt {kind} shrinkage differs from markets.py by {gap:.2e}")
    return gap


def r(v: float) -> float:
    return round(float(v), 4)


def run(db, cfg: dict, log) -> dict:
    rates, momentum = load(db)
    level, min_n = cfg["interval"], cfg["min_judged"]
    n, judged = rates["mature_companies"].to_numpy(float), rates["is_judged"].to_numpy(bool)
    priors = {}
    for kind in ("failure", "exit"):
        p, m = beta_prior(n, rates[f"{kind}s"].to_numpy(float), min_n)
        gap = check_sql(rates, kind, p, m)
        log.info("%s prior: mean %.3f, worth %.0f companies (SQL matches, max gap %.1e)", kind, p, m, gap)
        priors[kind] = (p, m)

    endpoint = dict(zip(momentum["cluster_id"], momentum["trend"], strict=True))
    rows = []
    for i, row in rates.iterrows():
        out = {"cluster": int(row["cluster_id"]), "name": row["cluster_name"], "mature_companies": int(n[i])}
        for kind in ("failure", "exit"):
            p, m = priors[kind]
            k = float(row[f"{kind}s"])
            s = shrink(n[i], k, p, m, level)
            out[kind] = {
                "events": int(k),
                "raw": r(k / n[i]) if n[i] else None,
                **{key: r(v) for key, v in s.items()},
            }
        f = out["failure"]
        out["survival_class"] = survival_class(bool(judged[i]), f["lower"], f["upper"], priors["failure"][0])

        counts, totals = list(row["trend_counts"]), list(row["trend_totals"])
        window = int(sum(counts))
        trend = share_trend(counts, totals, level) if window >= cfg["min_trend_companies"] else None
        out["growth"] = {
            "first_year": int(row["trend_first_year"]),
            "last_year": int(row["trend_last_year"]),
            "counts": [int(c) for c in counts],
            "window_companies": window,
            **({key: r(v) if isinstance(v, float) else v for key, v in trend.items()} if trend else {"fitted": False}),
        }
        out["growth_class"] = growth_class(trend)
        out["endpoint_trend"] = endpoint.get(out["cluster"], "steady")
        out["verdict"], out["action"] = VERDICTS[(out["growth_class"], out["survival_class"])]
        rows.append(out)

    unconverged = [x["cluster"] for x in rows if x["growth"].get("converged") is False]
    if unconverged:
        log.warning("share trend did not converge for clusters %s; labeled steady", unconverged)
    agree = pd.crosstab(
        pd.Series([x["endpoint_trend"] for x in rows], name="endpoint"),
        pd.Series([x["growth_class"] for x in rows], name="regression"),
    )
    verdicts = pd.Series([x["verdict"] for x in rows]).value_counts().to_dict()
    log.info("market verdicts: %s", ", ".join(f"{k} {v}" for k, v in verdicts.items()))
    return {
        "interval": level,
        "min_judged": min_n,
        "baseline": {kind: r(priors[kind][0]) for kind in priors},
        "prior_strength": {kind: round(priors[kind][1], 1) for kind in priors},
        "verdict_counts": {k: int(v) for k, v in verdicts.items()},
        "trend_agreement": {e: {g: int(agree.loc[e, g]) for g in agree.columns} for e in agree.index},
        "rows": rows,
    }


if __name__ == "__main__":
    # Standalone check on any built warehouse, for example the CI fixture database:
    # uv run python pipeline/markets.py analytics/fixtures/fixtures.duckdb
    import sys

    from common import get_logger, load_config

    run(sys.argv[1], load_config()["markets"], get_logger("markets"))
