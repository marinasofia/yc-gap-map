<h1 align="center">YC Gap Map</h1>

<h3 align="center">Every Y Combinator company on one map, and the gaps between them</h3>

<p align="center">
| <a href="https://marinasofia.github.io/yc-gap-map/"><b>Live map</b></a> | <a href="https://marinasofia.github.io/yc-gap-map/metrics.html"><b>Metrics</b></a> | <a href="docs/one-pager.md"><b>One pager</b></a> | <a href="docs/METHODS.md"><b>Methods</b></a> | <a href="https://marinasofia.github.io/yc-gap-map/dbt-docs/"><b>dbt lineage</b></a> |
</p>

<p align="center">
<a href="https://github.com/marinasofia/yc-gap-map/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI" src="https://github.com/marinasofia/yc-gap-map/actions/workflows/ci.yml/badge.svg?branch=main&event=push"></a>
<img alt="dbt tests" src="https://img.shields.io/badge/dbt%20tests-119%20passing-2ea44f">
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

Founders choosing what to build and investors choosing where to look ask the same three questions: is a market open, is it crowded, and do companies in it survive? Each finding below answers one, with what to do about it.

- **Consumer social fails most.** 61% of 99 mature Social companies are inactive, against 27% across YC. *So what:* a social pitch needs a clear reason this time is different. The graveyard layer lists the companies that tried.
- **Years 2 to 5 are the danger zone.** Shutdown risk peaks at about 6% a year, then falls under half that after year 8. Consumer startups shut down 1.4x as often as B2B startups of the same age (95% interval 1.04 to 1.97). *So what:* plan runway for the peak, not for year one.
- **Hardware is crowding in.** Drones grew from 6 to 27 companies a year (3.1x as a share of each batch) and industrial robots 2.9x, from 2024 to 2026. *So what:* a new entrant competes with the newest batches; look for the empty space next to these clusters instead.
- **Only 1 of 147 Requests for Startups has no YC company found building it:** development on handhelds, asked in 2009. Automatic matching flagged 7; reading the closest companies found answers for 6. *So what:* almost everything YC asks for gets built, so an idea's presence on the list is not evidence of a gap.

Every number has a written definition and an expected range that the build checks: see the [metric spec](analytics/metric_spec.yml).

## How it's built

| | |
|---|---|
| **Machine learning** | Local sentence embeddings, UMAP and HDBSCAN, with measured silhouette and seed stability; request matching evaluated on 180 labeled pairs |
| **Statistics** | Survival analysis on status history rebuilt from git: Kaplan Meier with late entry, Cox model |
| **Analytics engineering** | dbt on DuckDB: 21 models, 119 tests, golden questions with known answers, reconciliation against the Python pipeline |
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

Data from [yc-oss/api](https://github.com/yc-oss/api), which republishes YC's public directory (monthly status history rebuilt from its git history), and from [YC's Requests for Startups](https://www.ycombinator.com/rfs). Statuses are self reported, status history starts in August 2024, the directory has no funding data, so effects are stated in companies and rates rather than dollars, and cluster names and gap write-ups are machine drafted from the data. Independent project, not affiliated with Y Combinator. Code under the [MIT License](LICENSE).
