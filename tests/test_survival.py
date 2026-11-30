"""Tests for the status history backfill and the survival helpers."""

import pandas as pd


def test_monthly_commits_keeps_first_commit_of_each_month(mod):
    backfill = mod("backfill_status_history")
    log = "\n".join(
        [
            "c3 2024-09-15T10:00:00Z",
            "c2 2024-09-01T09:00:00Z",
            "c1 2024-08-30T08:00:00Z",
            "c0 2024-08-22T00:00:00Z",
        ]
    )
    assert backfill.monthly_commits(log) == [("c0", "2024-08-22"), ("c2", "2024-09-01")]


def test_backfill_snapshot_uses_clean_rules(mod):
    backfill = mod("backfill_status_history")
    snap = backfill.to_snapshot(
        [
            {"slug": "b-co", "batch": "Winter 2021", "status": "inactive"},
            {"slug": "a-co", "batch": "S19", "status": "Active"},
            {"slug": "a-co", "batch": "S19", "status": "Active"},
            {"slug": "x-co", "batch": "Unspecified", "status": "Active"},
        ]
    )
    assert snap.to_dict("records") == [
        {"slug": "a-co", "batch_short": "S19", "status": "Active"},
        {"slug": "b-co", "batch_short": "W21", "status": "Inactive"},
    ]


def test_age_window_clips_spells(mod):
    survival = mod("survival")
    frame = pd.DataFrame(
        {
            "entry_months": [10.0, 50.0, 70.0],
            "exit_months": [40.0, 80.0, 90.0],
            "is_shutdown": [1, 1, 0],
        }
    )
    young = survival.age_window(frame, 0, 60)
    # The third spell starts after 60 and is dropped; the second is censored at 60.
    assert young["exit_months"].tolist() == [40.0, 60.0]
    assert young["is_shutdown"].tolist() == [1, 0]
    old = survival.age_window(frame, 60, 10_000)
    assert old["entry_months"].tolist() == [60.0, 70.0]
    assert old["is_shutdown"].tolist() == [1, 0]


def test_sql_style_kaplan_meier_matches_lifelines(mod):
    # Same product limit rule as mart_survival_curve.sql, on a small late entry example.
    survival = mod("survival")
    spells = pd.DataFrame(
        {
            "entry_months": [0.0, 0.0, 5.0, 12.0, 20.0, 1.0],
            "exit_months": [6.0, 15.0, 9.0, 30.0, 25.0, 40.0],
            "is_shutdown": [True, False, True, True, False, True],
        }
    )
    rows, s = [], 1.0
    for t in sorted(spells.loc[spells["is_shutdown"], "exit_months"].unique()):
        d = int(((spells["exit_months"] == t) & spells["is_shutdown"]).sum())
        n = int(((spells["entry_months"] < t) & (spells["exit_months"] >= t)).sum())
        s *= 1 - d / n
        rows.append({"months": t, "survival": s})
    assert survival.check_curve(spells, pd.DataFrame(rows)) < 1e-12
