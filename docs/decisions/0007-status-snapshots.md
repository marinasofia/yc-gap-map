# 0007. Commit a status snapshot on every run

**Context.** The source only gives each company's current status. Without dates, true survival curves and time to shutdown cannot be computed.

**Decision.** Every pipeline run writes `data/snapshots/statuses_<date>.csv` (slug, batch, status, about 130 KB) and the monthly refresh commits it.

**Alternatives.**
- Keeping raw downloads: 11 MB a month, mostly unchanged text.
- Reconstructing history from the upstream repository's git history: possible for the past, being evaluated.

**Consequences.** Status history accumulates from November 2026. Once enough snapshots exist, a dbt snapshot model can derive status change dates and the analysis can move to Kaplan Meier curves and hazard models.
