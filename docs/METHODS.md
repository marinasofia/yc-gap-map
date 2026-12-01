# Methods

How YC Gap Map turns a public list of companies into a map, a set of gap candidates, and a tested analytics layer. Every number below comes from the 2026-11-10 data snapshot; rerunning the pipeline on a newer snapshot changes them.

## 1. Data sources

| Source | What it holds | How it is collected | Known issues |
|---|---|---|---|
| [yc-oss/api](https://github.com/yc-oss/api) `companies/all.json` | Every company in YC's public directory: name, one liner, description, batch, status, industries, tags, team size, website | `pipeline/01_fetch.py`, saved with a date stamp in `data/raw/` | Scraped from YC's directory and published without a license. Descriptions are self reported. Status is a current snapshot with no dates. |
| YC Requests for Startups | 158 requests from the numbered lists of 2009 to 2012, the 2014, 2015, 2018 and 2020 lists, and every list from 2024 on | Collected from ycombinator.com/rfs and archived copies into `data/rfs.json` | Older lists only have archive dates, so the first batch that could answer a request is approximate. |

Status values in the snapshot: Active 4,413, Inactive 1,109, Acquired 842, Public 23.

## 2. Pipeline

One command rebuilds everything: `uv run python pipeline/run_all.py`. Each numbered step reads the previous step's output, so any step can be rerun on its own. All thresholds live in `pipeline/config.yaml`.

```
01_fetch ─► 02_clean ─► 03_embed ─► 04_cluster ─► 05_label_export ─► 06_gaps ─► 07_analytics (dbt) ─► 08_build_site_data
 raw JSON    parquet     vectors     map + ids     samples to name    gaps      marts + tests          site JSON
```

### 2.1 Fetch (`01_fetch.py`)
Downloads `all.json` with retries and resume support, refuses anything above 50 MB, checks that every record has `id`, `name`, `slug`, `batch` and `status`, and saves the raw file unchanged. Keeping raw files makes every later step reproducible from a known input.

### 2.2 Clean (`02_clean.py`)
1. Keeps the fields the project uses and normalizes whitespace.
2. Drops duplicate slugs and ids.
3. Maps status to four values and fails loudly on anything new, so an upstream change cannot slip through.
4. Parses batch names (`Winter 2012`, `X25`) into season, year, a sortable key (`year * 4 + season`) and a start date. Only batches listed in config may fail to parse; any other failure stops the run.
5. Drops companies with neither a one liner nor a description, since they cannot be placed on the map.
6. Builds the text to embed: one liner, the first 500 characters of the description, and the tags.

Result: 6,331 companies.

### 2.3 Embed (`03_embed.py`)
Each company's text becomes a 384 dimension vector from `sentence-transformers/all-MiniLM-L6-v2`, run locally on CPU. The model is pinned to a Hugging Face commit, so every rebuild uses identical weights. Vectors are L2 normalized, so a dot product equals cosine similarity. A cache keyed by `sha256(model@revision + text)` makes reruns instant and recomputes only companies whose text changed.

Why this model: it is small, fast on a laptop, and strong on short descriptive text. `BAAI/bge-small-en-v1.5` is a config switch away; comparing the two is on the roadmap.

### 2.4 Map and clusters (`04_cluster.py`)
Two UMAP projections of the same vectors, both with cosine distance and a fixed seed:

| Projection | Purpose | Settings |
|---|---|---|
| 2D | The map | `n_neighbors=15`, `min_dist=0.1` |
| 12D | Clustering | `n_neighbors=30`, `min_dist=0.0` |

Clustering runs on the 12D projection, not the 2D one, because squeezing to two dimensions distorts distances. `min_dist=0.0` packs similar points tightly, which helps density clustering.

**HDBSCAN** (`min_cluster_size=15`, `min_samples=10`, leaf selection) finds dense groups without a preset number of clusters and labels sparse points as noise instead of forcing them into a group. The default "excess of mass" selection collapsed the data into two giant clusters; leaf selection gives 63 clusters of useful size.

HDBSCAN leaves many points as noise. A **soft assignment** step gives each noise point the majority cluster of its 15 nearest core points, if at least 60% of them agree. Points without a clear majority stay as noise and show as grey dots.

For each cluster the step saves the normalized centroid of its core points, size, batch range and status mix.

### 2.5 Cluster names (`05_label_export.py`)
For each cluster, the 15 companies closest to its centroid are exported with the cluster's size, status mix, batch range and top tags. Names (two to four words) and one sentence descriptions are drafted with a language model from these samples and stored in `data/labels/clusters.json`. No model is called at build time; the labels are files in git, so every change is reviewable.

Cluster ids change whenever the data changes. Each label keeps the slugs of its 15 sample companies, and `common.match_labels` gives a label to the current cluster holding the most of them (at least 5, greedy, best overlap first). Unmatched clusters are logged so they can be named.

`08_build_site_data.py` validates every label against a schema (types, lengths, no forbidden characters) before it reaches the site.

### 2.6 Gaps (`06_gaps.py`)

**A. Empty space between related markets.** For every pair of clusters:
1. Relatedness is the cosine similarity of their centroids. Pairs between 0.45 and 0.80 are kept: related, but not the same market.
2. The midpoint of the two centroids is normalized back onto the unit sphere. Pairs whose midpoint sits within 0.85 of a third cluster's centroid are skipped, because that space is already taken.
3. The valley ratio is the number of companies within 0.60 of the midpoint divided by the number within 0.60 of the sparser of the two centroids. A low ratio means a gap between two populated markets.
4. Score = relatedness × (1 − min(valley ratio, 1)). The top 30 are kept as candidates.

**B. Graveyards.** A cluster is flagged when at least 30% of its companies are inactive, at least 8 have died, the median batch year of the dead is 2019 or earlier, and no more than 25% of the cluster was funded since 2022. These are markets that failed years ago and were then abandoned; the question is whether newer technology changes the outcome.

**C. Unanswered requests.** Each request (title plus the first 600 characters) is embedded with the same model. A company answers it if its similarity is at least 0.45 and it was funded in or after the first batch that could respond. Requests with fewer than 3 batches since posting are marked too new to judge. The threshold was lowered from 0.50, which left 53 of 147 requests with almost no matches. Matching was then evaluated (below), and every request it left empty was checked by reading its ten closest companies funded after posting. A request counts as unanswered only if both find nothing. Of 147 judged requests, 1 has no answering company (development on handhelds, 2009) and 40 have one to five; matching alone said 7 and 34. Request coverage stays in the warehouse and is validated below, but the result is no longer shown on the site: the evaluation (Section 3) found the matching too unreliable to put in front of a user.

**D. Momentum.** For each cluster, its share of every batch year over the last three full years. Shares, not counts, are used because recent batch years range from 488 to 841 companies. The newest year counts only once it has at least half the companies of the year before. Rising means the share grew by 25% or more, cooling means it fell by 20% or more, and clusters with fewer than 15 companies in the window are steady. Result: 13 rising, 37 steady, 13 cooling.

Candidates are written to a readable file and reviewed. Anything YC already clearly funds under another name is dropped, and the kept gaps get a title, pitch, why now and nearest companies in `data/labels/gaps.json`.

### 2.7 Analytics layer (`analytics/`, run by `07_analytics.py`)
A dbt project on DuckDB, both local and free. Sources are read straight from the pipeline's parquet and JSON files.

| Layer | Models | Role |
|---|---|---|
| Staging | `stg_companies`, `stg_cluster_assignments`, `stg_cluster_labels`, `stg_rfs`, `stg_rfs_matches`, `stg_python_momentum`, `stg_python_rfs` | One model per source: rename, cast, split industries. |
| Intermediate | `int_companies_enriched`, `int_cluster_year_counts` | Join companies to clusters, add outcome flags and cohort age, densify cluster by year counts. |
| Marts | `mart_cohort_survival`, `mart_industry_outcomes`, `mart_cluster_outcomes`, `mart_cluster_momentum`, `mart_rfs_coverage`, `mart_kpis`, `mart_survival_spells`, `mart_survival_curve`, `mart_shutdown_hazard`, `mart_market_rates` | The tables the metrics page and the map read, except `mart_rfs_coverage`, which is kept and tested but no longer published to the site. |

22 models and 132 tests. Tests cover keys (unique, not null), allowed values for status, season, trend and coverage, foreign keys between models, value ranges for every rate, and these project specific checks:

- Every cohort's status shares sum to 1, and the cohort mart accounts for every source company.
- **Reconciliation:** momentum labels and RFS match counts computed in dbt must equal the ones the Python pipeline computed. Both use the same parameters, passed from `config.yaml` as dbt vars. The test was checked by changing a parameter and confirming that it fails.

`07_analytics.py` runs `dbt build` (any failing test stops the pipeline), exports the marts to `site/public/data/metrics.json`, and publishes the dbt docs and lineage graph as a static page. dbt's anonymous usage tracking is turned off.

### 2.8 Metric definitions

| Metric | Definition | Why |
|---|---|---|
| Failure rate | Inactive companies ÷ companies in cohorts at least 5 years old (batch year ≤ data year − 5) | Young cohorts have not had time to fail. Mixing them in makes sectors full of new companies look healthy. |
| Acquisition rate, exit rate | Acquired (or acquired plus public) ÷ the same mature cohorts | Same denominator, so the rates are comparable. |
| Early failure rate | Inactive share of companies 2 to 4 years past their batch, shown only with at least 10 such companies | The data has no shutdown dates, so this is a proxy for how fast a sector fails. |
| Median dead batch year | Median batch year of a group's inactive companies | When the failures happened. |
| Sector | Sub industry from yc-oss, or the top level industry when there is none | Top level industries (B2B, Consumer) are too broad to compare. |
| Ranking | Sectors and clusters with fewer than 30 mature companies are not ranked | Small groups produce extreme rates by chance. |

### 2.9 Survival analysis (`backfill_status_history.py`, survival marts, `survival.py`)
The source has only current status, but its repository commits the full company list almost daily since August 2024. The backfill takes the first commit of each month (25 snapshots, plus one per pipeline run) in the same format as the pipeline's own snapshots ([decision 0008](decisions/0008-survival-from-git-history.md)).

| Step | What it does |
|---|---|
| `int_status_changes` | Every status change between consecutive snapshots, dated to the midpoint of the gap. |
| `mart_survival_spells` | One row per company that was Active when first seen (4,794). Time is age in months since the batch. A company enters at its age when tracking began (late entry); companies that left before August 2024 are excluded. The first change ends the spell: Inactive is a shutdown (330), Acquired or Public a competing exit (266), the rest are censored. |
| `mart_survival_curve` | Kaplan Meier curve of time to shutdown with a Greenwood 95% interval on the log minus log scale, computed in SQL. |
| `mart_shutdown_hazard` | Shutdowns and acquisitions per company year at risk by age band, for all companies, each era and each sector. |
| `survival.py` | Refits the curve in lifelines and stops the run if the SQL differs by more than 1e-6. Fits a Cox model by industry with late entry, and checks proportional hazards by refitting before and after age 5. |

Results: 21% of companies shut down within 5 years and 35% within 10 (95% interval 31% to 38%), if the 2024 to 2026 rates held at every age. Shutdown risk peaks at about 6% a year between ages 2 and 5 and falls below 1% after 12. Consumer companies shut down 1.43 times as often as B2B companies of the same age (95% interval 1.04 to 1.97); Healthcare, Industrials and Fintech about half to two thirds as often. Concordance is 0.57, so industry explains little of who shuts down.

### 2.10 Market verdicts (`mart_market_rates`, `markets.py`)
A verdict for each of the 63 markets, built from two estimates that each carry an interval.

**Shrunk failure and exit rates (empirical Bayes).** A market with 12 mature companies and 6 dead shows 50%, but most of that distance from the average is luck. Each market's rate is pulled toward the YC average by a beta prior fitted to the markets by the method of moments: the prior's spread is the weighted variance of the market rates minus the variance binomial sampling alone would produce. Only markets with at least 10 mature companies shape the prior. Result: the failure prior has mean 27.4% and is worth 20 companies, so a market with 20 mature companies lands halfway between its own rate and the average; the exit prior (22.4%) is worth 46. Consumer social moves from 53% to 49%, music sharing from 72% to 52%. The SQL computes the shrunk rates, and `markets.py` recomputes them and stops the run if any value differs by more than 1e-9, then adds the 95% posterior interval. A market is riskier or safer than YC only when its whole interval is on one side of the average; markets with fewer than 10 mature companies are too new to judge.

**Share trend with an interval.** The momentum layer (2.6 D) compares two endpoint years. Here each market's companies per batch year are regressed on the batch totals with a binomial model, logit(share) linear in the year, over the last six full batch years (2021 to 2026). exp(slope) is the yearly growth of the share's odds, close to the share's own growth when shares are small. When counts vary more than a binomial allows, standard errors are inflated by the Pearson dispersion (quasi binomial), so a noisy market does not look certain. A market is rising or cooling only when the 95% interval excludes no change; markets with fewer than 15 companies in the window are not fitted and count as steady.

The two methods disagree often, and that is the point. Of 13 markets the endpoint rule calls rising, the regression confirms 9; of 37 it calls steady, the regression calls 17 cooling and 6 rising, because six years of steady decline can hide behind two similar endpoint years.

**Verdict.** Growth class times survival class gives one of eight verdicts, each with what to do about it: Hot 13, New and hot 2, Crowding into risk 0, Quiet and durable 3, Steady 20, Cooling 14, Risky and quiet 7, Too new to judge 4. The metrics page lists every market with both intervals.

**Caveats.** With 63 markets and 95% intervals, about three markets per class can land outside the average by chance alone. Verdicts are a screen for where to look, not a ranking to trust to the decimal.

### 2.11 Site (`site/`)
A static TypeScript and Canvas app with no backend, hosted on GitHub Pages. The map draws all companies on one canvas with color batching for speed. Filters, the inspector and the charts share one state, so clicking a chart bar or a table row filters the map, and the overview numbers recompute in the browser with the same definitions as the dbt marts. All data text is inserted with `textContent`, website URLs are validated in the pipeline and again in the browser, and a strict Content Security Policy blocks inline and third party scripts.

## 3. Validation

- **Pipeline:** each step fails loudly on unexpected input (unknown status, unparseable batch, mismatched row counts).
- **dbt:** 132 data tests on every build. The marts the site and the Python models read have enforced contracts, so a dropped, renamed or retyped column fails the build. A freshness check warns when the snapshot is over 35 days old and fails after 60.
- **CI without real data:** raw and interim data are not committed, so CI generates a small synthetic dataset with the same shape (`analytics/fixtures/make_fixtures.py`) and runs the full dbt build on it: every model, contract and test, including the reconciliation tests, whose expected values come from the pipeline's own functions. The fixture covers every case the marts handle: rising, steady and cooling clusters, and covered, thin, unanswered and too new requests.
- **Golden questions:** on the synthetic data, nine answers are known in advance by construction (the company count, three momentum labels including one decided by the minimum size rule, and five request coverage results, two of them set by the review file). `analytics/tests/golden/assert_golden_answers.sql` checks them on every CI build, so a logic change that moves any of them fails.
- **Market verdicts:** the shrunk rates are computed in SQL and in Python and must agree to 1e-9. Unit tests check the prior against a hand computed example, the regression against the exact two year solution, that noise widens the interval, and that every pair of classes has a verdict.
- **Metric spec:** `analytics/metric_spec.yml` defines each headline number once (definition, grain, filters, source, expected range, the decision it serves). The metrics page shows the definitions, and `tests/test_metric_spec.py` fails if a published value leaves its range.
- **Request matching evaluation:** `pipeline/eval_rfs_matching.py` draws 180 company and request pairs, the same number from each similarity band, and each pair is judged by reading both texts against one rule: the company builds what the request asks for. Reweighted by how many pairs each band holds, at the 0.45 threshold about 19% of matches are right (95% bootstrap interval 10 to 28%) and about 26% of real answers are found (13 to 52%). No threshold does well, so the threshold stays and matching is treated as a first filter (`reports/rfs_matching_eval.json`).
- **Python:** pytest covers batch parsing, URL sanitizing, label validation, config to dbt parameter passing, and consistency between every site JSON file.
- **Review:** gap candidates are read before labeling, and each label records whether the candidate was kept, so dropped candidates stay visible in git.

## 4. Limitations

1. Descriptions are self reported and often outdated for dead companies.
2. Status history starts in August 2024. The survival curve assumes the 2024 to 2026 shutdown rates apply at every age, change dates are accurate to about a month (February to May 2026 has no snapshots), and a status change in YC's directory can lag the real shutdown.
3. An embedding captures wording, not business model. Two companies can be close because they describe themselves alike.
4. A gap can be empty because the idea is bad, not because nobody noticed it.
5. Only YC companies count. A request YC calls unanswered may be well served outside YC.
6. Pitch and why now text for each gap is machine drafted from the data and is a starting point, not a researched claim.
