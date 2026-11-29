# YC Gap Map

[![CI](https://github.com/marinasofia/yc-gap-map/actions/workflows/ci.yml/badge.svg)](https://github.com/marinasofia/yc-gap-map/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Every Y Combinator company on one interactive map, grouped by what they do, with a tested analytics layer on top. It answers three questions:

1. **Where do YC companies die,** and how does that differ by sector and by batch year?
2. **Which markets are growing or shrinking** as a share of each new batch?
3. **Where are the gaps:** empty space between related markets, markets abandoned after early failures, and ideas YC asked founders to build that nobody took on?

![The map: 6,331 companies colored by status, with the overview panel](docs/images/map-overview.jpg)

## Findings

From the 2026-11-10 snapshot of 6,331 companies (batches 2005 to 2027). Failure rate means the share of companies now inactive among cohorts at least five years old (2021 or earlier, 3,154 companies), so young companies that have not had time to fail do not flatter a sector. See [why](docs/decisions/0006-mature-cohorts.md).

- **27% of mature YC companies are inactive, 14% of all companies have exited** (acquired or public), and 69% are still active.
- **Consumer sectors fail most.** Social has the highest failure rate of any sector with at least 30 mature companies: **61% of 99**, against 27% overall. It is followed by Apparel and Cosmetics (47% of 45), Content (44% of 79), Consumer Electronics (42% of 33) and Gaming (42% of 52). The dead Social companies come from a median batch of 2013, and the sector has had only 5 companies funded in the last three years: YC largely stopped funding it.
- **Hardware and defense are the fastest growing markets.** Measured as a share of each batch, Drones and Drone Defense grew 3.1x from 2024 to 2026 (6, 9, then 27 companies), Industrial and General Robots 2.9x (16, 23, then 67) and Satellites and Space Launch 2.3x. AI call center agents shrank to 0.3x (17, 16, then 8) as the batch grew around them.
- **Old cohorts end up split three ways.** Of the 2012 batch, 43% are inactive, 31% were acquired and 23% are still active.
- **Seven Requests for Startups have no answering company.** Of 147 requests with at least three batches since posting, 7 have no YC company with a matching description, including Development on Handhelds (2009, 41 batches since) and Cleaner Commodities (2018, 24 batches since). Another 34 have one to five.

These are descriptive results on self reported data; see [limitations](#limitations).

## How it works

```mermaid
flowchart LR
    A[yc-oss API<br/>all.json] --> B[01 fetch<br/>raw snapshot]
    R[Requests for Startups<br/>rfs.json] --> F
    B --> C[02 clean<br/>parquet]
    C --> D[03 embed<br/>MiniLM, 384d]
    D --> E[04 cluster<br/>UMAP + HDBSCAN]
    E --> F[06 gaps<br/>bridges, graveyards,<br/>requests, momentum]
    C --> G[(DuckDB)]
    E --> G
    F --> G
    G --> H[dbt<br/>staging, intermediate,<br/>marts, 87 tests]
    H --> I[metrics.json]
    F --> J[08 site data]
    I --> K[Static site<br/>GitHub Pages]
    J --> K
```

| Layer | What | Tools |
|---|---|---|
| Ingestion | Dated raw snapshots, schema checks, retries with resume | Python, urllib |
| Transformation | Batch parsing, status normalization, fail loud validation | pandas, parquet |
| Machine learning | Local sentence embeddings, two UMAP projections, density clustering with soft assignment | sentence-transformers, umap-learn, scikit-learn |
| Analytics engineering | Layered dbt models, generic and singular tests, reconciliation against the Python pipeline, docs and lineage, exposures | dbt-core, DuckDB |
| Serving | Static site with linked views, no backend | TypeScript, Vite, Canvas |
| Operations | One command rebuild, CI, monthly refresh by pull request, dated status snapshots | uv, GitHub Actions, Make |

The full method, every threshold and the reasoning behind it is in **[docs/METHODS.md](docs/METHODS.md)**. Design choices and their alternatives are in **[docs/decisions](docs/decisions/README.md)**.

## Machine learning

Each company's one liner, description and tags become a 384 dimension embedding from `all-MiniLM-L6-v2`, run locally and pinned to an exact model revision. UMAP reduces them twice: to 12 dimensions for clustering and to 2 for the map, since clustering in 2D distorts distances. HDBSCAN finds 63 clusters without a preset count, and a k nearest neighbors vote assigns ambiguous points only when 60% of their neighbors agree.

Cluster quality is measured, not assumed (`make evaluate`, results in [reports/cluster_quality.json](reports/cluster_quality.json)):

| Check | Result | Reading |
|---|---|---|
| Unclustered share | 52.1% after HDBSCAN, 5.1% after soft assignment | Most points get a confident home; the rest stay as noise |
| Silhouette, 12D clustering space | 0.311 | Clear separation where clustering happens |
| Silhouette, original embeddings (cosine) | 0.027, against −0.069 for random labels of the same sizes | Real but modest structure; short company descriptions overlap |
| Stability across 3 other seeds | Adjusted Rand index 0.79 on average (minimum 0.77), 65 to 70 clusters | Cluster assignments are reproducible, not an artifact of one seed |

Cluster names are kept attached to the right cluster across reruns by matching each label's sample companies to the new clusters ([why](docs/decisions/0005-label-matching.md)).

## Analytics engineering

The dbt project in [`analytics/`](analytics) reads the pipeline's parquet and JSON files directly through DuckDB.

- **Staging** (7 models): one per source, renamed and typed.
- **Intermediate** (2): companies enriched with clusters, outcome flags and cohort age; a densified cluster by year table.
- **Marts** (6): cohort survival, outcomes by sector and by cluster, cluster momentum, Requests for Startups coverage, headline KPIs.
- **87 tests**: keys, accepted values, relationships, rate ranges, shares that sum to one, every source company accounted for, and **reconciliation tests** proving the dbt momentum and request match counts equal the ones the Python pipeline gives the map.
- **Exposures** declare both site pages, so the lineage graph runs from raw source to dashboard.

The generated docs and lineage graph are published with the site.

## Run it locally

Requires [uv](https://docs.astral.sh/uv/) and Node 22.

```bash
make setup      # install pinned Python and site dependencies
make data       # full rebuild from a fresh download
make serve      # open the site with hot reload
make check      # lint, unit tests, dbt parse and the site build, as in CI
```

`make help` lists everything else, including `make analytics` (dbt models and tests only) and `make evaluate` (cluster quality).

## Quality and operations

- **Reproducible:** pinned dependencies and model weights, a fixed random seed, and raw snapshots kept as downloaded.
- **Fail loud:** an unknown status, an unparseable batch or a row count mismatch stops the pipeline instead of producing a quietly wrong map.
- **Tested:** 87 dbt tests on every build, plus pytest for parsing, URL sanitizing, label validation and consistency between every site file.
- **CI** runs lint, tests, dbt parse and the site build on every push. GitHub Actions are pinned to commit SHAs, and secret scanning runs on every push.
- **Monthly refresh:** a scheduled workflow reruns the whole pipeline on a fresh download and opens a pull request, so new data is reviewed before it ships.
- **Status history:** every run writes a dated snapshot of each company's status to `data/snapshots/`, committed with each refresh. The source has no shutdown dates; these snapshots build the history needed for true survival analysis.

## Repository layout

```
pipeline/       numbered steps 01 to 08, config.yaml, cluster evaluation
analytics/      dbt project: models, macros, tests, exposures
site/           TypeScript map and metrics pages
data/           labels, requests, status snapshots (raw and interim data are not committed)
reports/        cluster quality results
docs/           methods, decision records, images
tests/          pytest suite
```

## Limitations

1. Descriptions are self reported and often stale for companies that shut down.
2. Status is a current snapshot without dates, so failure speed can only be approximated until the status history grows.
3. Embeddings capture wording, not business models: two companies can be neighbors because they describe themselves alike.
4. A gap can be empty because the idea is bad, not because nobody noticed it.
5. Only YC companies are counted; a request may be well served outside YC.
6. Cluster names and gap write-ups are drafted with a language model from exported samples and stored as reviewed, schema validated files. The numbers behind them are computed; the wording is a starting point, not a researched claim.

## Roadmap

- Survival curves and a time to shutdown model once the monthly status history covers enough months.
- A hand labeled evaluation set for request matching, to choose the similarity threshold by precision and recall.
- Confidence intervals on every rate and a significance test for momentum.
- A supervised failure model with explicit leakage controls.
- Time slider, shareable URL state and placing a new idea on the map in the browser.

## Data and attribution

Company data comes from [yc-oss/api](https://github.com/yc-oss/api), which republishes Y Combinator's public company directory. Requests for Startups come from [ycombinator.com/rfs](https://www.ycombinator.com/rfs) and archived copies. Neither source publishes a license; all rights to that content remain with its owners. This is an independent project, not affiliated with or endorsed by Y Combinator.

## License

Code is released under the [MIT License](LICENSE).
