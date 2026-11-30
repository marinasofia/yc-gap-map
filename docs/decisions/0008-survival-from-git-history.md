# 0008. Survival analysis from status history rebuilt out of the upstream git history

**Context.** [0007](0007-status-snapshots.md) started collecting monthly status snapshots in November 2026, which would need years before survival curves were possible. The upstream repository, though, commits `companies/all.json` almost daily since August 2024, so every past version of the file is a dated snapshot.

**Decision.** `pipeline/backfill_status_history.py` takes the first commit of each month from a partial clone (commit history only, about 8 MB) and writes it in the 0007 snapshot format. dbt turns the snapshots into status changes and survival spells. Time is company age, entry is late (a company enters at its age when tracking began), the event is a change to Inactive, and acquisition or listing ends a spell as a competing exit. Kaplan Meier is computed in SQL and checked against lifelines on every run; a Cox model compares industries at the same age.

**Alternatives.**
- Waiting for 0007 to accumulate: years before a usable curve.
- Daily snapshots: more precise dates, 30 times the files, for a question measured in years.
- Treating acquisition as survival: mixes good and bad exits and makes failure look rarer.
- Era as a Cox covariate: with about two years of tracking, era almost fixes the observed ages, so its effect cannot be separated from age. Eras are compared in a life table only at shared ages.

**Consequences.** 25 backfilled snapshots (2.9 MB) are committed. Change dates are accurate to about a month, except February to May 2026, when upstream did not update. Results describe how YC's directory status changes, which can lag a real shutdown. The curve assumes 2024 to 2026 shutdown rates apply at every age.
