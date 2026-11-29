# 0003. dbt on DuckDB for the analytics layer

**Context.** Cohort, sector, momentum and request coverage metrics need clear definitions, tests and lineage, at zero cost.

**Decision.** A dbt project on DuckDB that reads the pipeline's parquet and JSON outputs directly as sources, layered into staging, intermediate and marts, with data tests and published docs. Parameters shared with the Python pipeline are passed from `config.yaml` as dbt vars.

**Alternatives.**
- pandas only: fast to write, but definitions hide inside scripts with no tests or lineage.
- A hosted warehouse (BigQuery, Snowflake): free tiers exist, but credentials and network access complicate a reproducible, offline build.

**Consequences.** 15 models and 87 tests run in seconds. Momentum and request coverage are computed both in Python (for the map) and in dbt (for the marts); reconciliation tests fail if they ever disagree.
