-- Headline numbers for the metrics page, one row.
with c as (
    select
        count(*)                                                    as companies,
        count(distinct cluster_id) filter (where not is_noise)      as clusters,
        count(distinct batch_code)                                  as batches,
        min(batch_year)                                             as first_year,
        max(batch_year)                                             as last_year,
        avg(is_active::integer)                                     as active_share,
        avg((is_acquired or is_public)::integer)                    as exit_share,
        avg(is_dead::integer) filter (where is_mature_cohort)       as mature_failure_rate,
        count(*) filter (where is_mature_cohort)                    as mature_companies
    from {{ ref('int_companies_enriched') }}
),

m as (
    select
        count(*) filter (where trend = 'rising')    as rising_clusters,
        count(*) filter (where trend = 'cooling')   as cooling_clusters
    from {{ ref('mart_cluster_momentum') }}
),

r as (
    select
        count(*) filter (where not is_too_new)                  as rfs_judged,
        count(*) filter (where coverage = 'unanswered')         as rfs_unanswered,
        count(*) filter (where coverage = 'thin')               as rfs_thin
    from {{ ref('mart_rfs_coverage') }}
)

select
    {{ var('as_of_year') }} as as_of_year,
    {{ var('mature_cohort_years') }} as mature_cohort_years,
    c.*, m.*, r.*
from c, m, r
