-- Inputs for the market verdicts (pipeline/markets.py), one row per map cluster.
--
-- 1. Failure and exit rates shrunk toward the YC average (empirical Bayes, beta binomial).
--    A cluster with 12 mature companies and 6 dead shows 50%, but most of that distance from
--    the average is luck. The prior is a beta distribution fitted by the method of moments
--    to clusters with at least market_min_judged mature companies:
--      mean        p     = total events / total mature companies
--      spread      tau2  = weighted variance of cluster rates minus the variance that
--                          sampling alone would produce, p(1 - p) * clusters / companies
--      strength    m     = p(1 - p) / tau2 - 1, the prior's worth in companies
--    and each cluster's shrunk rate is (events + p * m) / (mature companies + m).
--    markets.py recomputes all of this in Python, stops the run if any value differs, and
--    adds the posterior intervals, which need a beta quantile function SQL does not have.
-- 2. Companies per batch year over the last market_trend_years full years, next to each
--    year's total, for the share trend regression in markets.py. The last full year is the
--    one mart_cluster_momentum uses.
with outcomes as (
    select
        cluster_id,
        any_value(cluster_name)                                         as cluster_name,
        count(*) filter (where is_mature_cohort)                        as mature_companies,
        count(*) filter (where is_mature_cohort and is_dead)            as failures,
        count(*) filter (where is_mature_cohort and (is_acquired or is_public)) as exits
    from {{ ref('int_companies_enriched') }}
    where not is_noise
    group by cluster_id
),

{% for kind in ['failure', 'exit'] %}
{{ kind }}_base as (
    select
        sum({{ kind }}s) / sum(mature_companies)                        as p,
        count(*)                                                        as clusters,
        sum(mature_companies)                                           as companies
    from outcomes
    where mature_companies >= {{ var('market_min_judged') }}
),

{{ kind }}_prior as (
    select
        b.p,
        greatest(
            sum(o.mature_companies * power(o.{{ kind }}s / o.mature_companies - b.p, 2)) / b.companies
                - b.p * (1 - b.p) * b.clusters / b.companies,
            1e-4
        )                                                               as tau2
    from outcomes as o, {{ kind }}_base as b
    where o.mature_companies >= {{ var('market_min_judged') }}
    group by b.p, b.clusters, b.companies
),

{{ kind }}_strength as (
    select p, tau2, p * (1 - p) / tau2 - 1 as m from {{ kind }}_prior
),
{% endfor %}

last_year as (
    select max(last_year) as last_year from {{ ref('mart_cluster_momentum') }}
),

trend as (
    select
        c.cluster_id,
        min(c.batch_year)                                               as trend_first_year,
        max(c.batch_year)                                               as trend_last_year,
        list(c.companies order by c.batch_year)                         as trend_counts,
        list(c.year_total order by c.batch_year)                        as trend_totals
    from {{ ref('int_cluster_year_counts') }} as c, last_year as l
    where c.batch_year between l.last_year - {{ var('market_trend_years') }} + 1 and l.last_year
    group by c.cluster_id
)

select
    o.cluster_id,
    o.cluster_name,
    o.mature_companies,
    o.failures,
    o.exits,
    o.mature_companies >= {{ var('market_min_judged') }}                as is_judged,
    f.p                                                                 as failure_prior_mean,
    f.m                                                                 as failure_prior_strength,
    (o.failures + f.p * f.m) / (o.mature_companies + f.m)              as failure_shrunk,
    e.p                                                                 as exit_prior_mean,
    e.m                                                                 as exit_prior_strength,
    (o.exits + e.p * e.m) / (o.mature_companies + e.m)                 as exit_shrunk,
    t.trend_first_year,
    t.trend_last_year,
    t.trend_counts,
    t.trend_totals
from outcomes as o
cross join failure_strength as f
cross join exit_strength as e
left join trend as t using (cluster_id)
