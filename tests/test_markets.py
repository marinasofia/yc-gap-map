"""Tests for the market verdicts: shrinkage, the share trend regression, and the verdict rules."""

import itertools
import math

import numpy as np
import pytest


@pytest.fixture(scope="module")
def markets(mod):
    return mod("markets")


def test_beta_prior_by_hand(markets):
    # p = 60 / 200 = 0.3. Observed variance (100 * 0.04 + 100 * 0.04) / 200 = 0.04.
    # Sampling alone: 0.3 * 0.7 * 2 / 200 = 0.0021. tau2 = 0.0379, m = 0.21 / 0.0379 - 1.
    p, m = markets.beta_prior([100, 100, 5], [10, 50, 5], min_n=10)
    assert p == pytest.approx(0.3)
    assert m == pytest.approx(0.21 / 0.0379 - 1)


def test_beta_prior_no_spread_means_strong_prior(markets):
    # Identical rates: all the variance is sampling, so the prior hits its floor and is strong.
    p, m = markets.beta_prior([100, 100, 100], [20, 20, 20], min_n=10)
    assert p == pytest.approx(0.2)
    assert m == pytest.approx(0.2 * 0.8 / 1e-4 - 1)


def test_shrink_pulls_small_groups_harder(markets):
    p, m = 0.3, 20.0
    small = markets.shrink(10, 6, p, m, 0.95)
    big = markets.shrink(1000, 600, p, m, 0.95)
    assert small["shrunk"] == pytest.approx((6 + 6) / 30)
    assert abs(small["shrunk"] - 0.6) > abs(big["shrunk"] - 0.6)
    for s in (small, big):
        assert s["lower"] < s["shrunk"] < s["upper"]
    empty = markets.shrink(0, 0, p, m, 0.95)
    assert empty["shrunk"] == pytest.approx(p)


def test_share_trend_two_years_is_exact(markets):
    # Two points saturate the model: the slope is the difference of the two logits.
    t = markets.share_trend([10, 40], [100, 100], 0.95)
    assert t["converged"]
    assert t["multiplier"] == pytest.approx(6.0)
    assert t["dispersion"] == 1.0


def test_share_trend_flat_share(markets):
    t = markets.share_trend([10, 20, 30, 40], [100, 200, 300, 400], 0.95)
    assert t["multiplier"] == pytest.approx(1.0)
    assert t["lower"] < 1 < t["upper"]


def test_share_trend_noise_widens_interval(markets):
    totals = [500] * 6
    smooth = markets.share_trend([20, 22, 24, 26, 28, 30], totals, 0.95)
    noisy = markets.share_trend([5, 45, 8, 50, 10, 55], totals, 0.95)
    assert smooth["dispersion"] == 1.0
    assert noisy["dispersion"] > 1.0
    assert math.log(noisy["upper"] / noisy["lower"]) > math.log(smooth["upper"] / smooth["lower"])


def test_classes(markets):
    assert markets.survival_class(False, 0.5, 0.6, 0.27) == "too new"
    assert markets.survival_class(True, 0.30, 0.50, 0.27) == "riskier"
    assert markets.survival_class(True, 0.10, 0.20, 0.27) == "safer"
    assert markets.survival_class(True, 0.20, 0.35, 0.27) == "average"
    assert markets.growth_class(None) == "steady"
    assert markets.growth_class({"converged": True, "lower": 1.1, "upper": 1.5}) == "rising"
    assert markets.growth_class({"converged": True, "lower": 0.5, "upper": 0.9}) == "cooling"
    assert markets.growth_class({"converged": True, "lower": 0.9, "upper": 1.2}) == "steady"
    assert markets.growth_class({"converged": False, "lower": 2, "upper": 3}) == "steady"


def test_every_class_pair_has_a_verdict(markets):
    pairs = itertools.product(["rising", "steady", "cooling"], ["riskier", "safer", "average", "too new"])
    for pair in pairs:
        title, action = markets.VERDICTS[pair]
        assert title and action.endswith(".")


def test_published_verdicts_cover_every_cluster(markets, site_data):
    m = site_data["metrics"]["markets"]
    assert {r["cluster"] for r in m["rows"]} == {c["id"] for c in site_data["clusters"]}
    titles = {t for t, _ in markets.VERDICTS.values()}
    for r in m["rows"]:
        assert r["verdict"] in titles
        f = r["failure"]
        assert f["lower"] <= f["shrunk"] <= f["upper"]
    assert sum(m["verdict_counts"].values()) == len(m["rows"])
    assert np.isclose(m["baseline"]["failure"], site_data["metrics"]["kpis"]["mature_failure_rate"], atol=0.02)
