<h1 align="center">YC Gap Map</h1>

<h3 align="center">Every Y Combinator company on one map, and the gaps between them</h3>

<p align="center">
| <a href="https://marinasofia.github.io/yc-gap-map/"><b>Live map</b></a> | <a href="https://marinasofia.github.io/yc-gap-map/metrics.html"><b>Metrics</b></a> | <a href="docs/METHODS.md"><b>Methods</b></a> | <a href="https://marinasofia.github.io/yc-gap-map/dbt-docs/"><b>dbt lineage</b></a> |
</p>

<p align="center">
<a href="https://github.com/marinasofia/yc-gap-map/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI" src="https://github.com/marinasofia/yc-gap-map/actions/workflows/ci.yml/badge.svg?branch=main&event=push"></a>
<img alt="dbt tests" src="https://img.shields.io/badge/dbt%20tests-87%20passing-2ea44f">
<img alt="Python" src="https://img.shields.io/badge/python-3.12-3776ab">
<a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

![Twenty years of YC filling the map batch by batch, colored by status](docs/images/time-slider.gif)

## About

6,331 YC companies, embedded by what they do and clustered into 63 markets. Play twenty years of batches, hover a market to see its companies, click a chart to filter the map, share any view as a link, and find three kinds of opportunity:

- **Empty space** between related markets that nobody has built
- **Graveyards**, where YC companies died years ago and new technology may change the outcome
- **Unanswered requests**, ideas YC asked founders to build that no company took on

## What the data says

- **Consumer social fails most.** 61% of mature Social companies are inactive, against 27% across YC.
- **Hardware is rising.** Drones grew 3.1x and industrial robots 2.9x as a share of each batch from 2024 to 2026.
- **7 of 147 Requests for Startups have no matching YC company,** including handheld development, asked in 2009.

## How it's built

| | |
|---|---|
| **Machine learning** | Local sentence embeddings, UMAP and HDBSCAN, with measured silhouette and seed stability |
| **Analytics engineering** | dbt on DuckDB: 15 models, 87 tests, reconciliation against the Python pipeline |
| **Data engineering** | 8 step pipeline, one command rebuild, monthly refresh by pull request |
| **App** | TypeScript and Canvas with linked views, static on GitHub Pages |

Method details are in [docs/METHODS.md](docs/METHODS.md), and design choices in [docs/decisions](docs/decisions/README.md).

## Run it

```bash
make setup   # pinned Python and site dependencies
make data    # full rebuild from a fresh download
make serve   # open the map locally
```

## Notes

Data from [yc-oss/api](https://github.com/yc-oss/api), which republishes YC's public directory, and from [YC's Requests for Startups](https://www.ycombinator.com/rfs). Statuses are self reported and undated, and cluster names and gap write-ups are machine drafted from the data. Independent project, not affiliated with Y Combinator. Code under the [MIT License](LICENSE).
