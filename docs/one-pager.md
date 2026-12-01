# YC Gap Map: one page summary

**Question.** Founders choosing what to build and investors choosing where to look ask the same three things: is a market open, is it crowded, and do companies in it survive? YC Gap Map answers from YC's own record: 6,331 companies across 50 batches since 2005, grouped into 63 markets by what they do.

## Three things the data says

1. **Survival peaks in danger between years 2 and 5.** About 6% of companies shut down each year at that age, under half that after year 8 and under 1% after year 12. Over ten years, 35% shut down (95% interval 31% to 38%). Consumer startups shut down 1.4x as often as B2B startups of the same age.
2. **Consumer social is the clearest graveyard.** 61% of 99 mature Social companies are inactive, against 27% across YC, and only 5 were funded in the last three years.
3. **Attention is moving to hardware.** Drones went from 6 to 27 companies a year from 2024 to 2026 (3.1x as a share of each batch); industrial robots grew 2.9x. And only 1 of 147 Requests for Startups has no YC company found building it.

## What I would do with it

| If you are | Then |
|---|---|
| A founder picking a market | Start from the empty space next to rising clusters (for example drones that inspect the grid). Avoid a crowded rising cluster unless you have a niche the map shows empty. Budget runway for years 2 to 5. |
| An investor scanning for gaps | Use the graveyard list as a "why now" filter: a market that failed before 2019 and has had few new companies since is either dead or newly possible, and the dead companies are the reference set to study. |

## How it was built

Local sentence embeddings of every description, UMAP and HDBSCAN to find markets (checked against random labels and across random seeds), a tested dbt warehouse (21 models, 119 tests, golden questions, contracts), and survival analysis on monthly status history rebuilt from the data source's git history (Kaplan Meier with late entry, Cox model). Every headline number has a written definition and an expected range that the build checks.

## Gaps and next steps

- Statuses come from YC's directory and can lag a real shutdown. Status history starts in August 2024.
- No funding data, so effects are in companies and rates, not dollars.
- A market can be empty because the idea is bad. The gap list is a starting point for research, not a verdict.
- Request matching by description similarity is rough: about 19% of its matches are right and it finds about 26% of real answers, so every "unanswered" request is checked by reading its closest companies.
- Next: a comparison of embedding models and intervals on momentum.

## What I would check with internal data

Funding and revenue by market, to size each gap in dollars; actual shutdown dates instead of directory updates; and founder background, to separate the market from the team in the survival model.

Live map: https://marinasofia.github.io/yc-gap-map/ · Methods: [METHODS.md](METHODS.md)
