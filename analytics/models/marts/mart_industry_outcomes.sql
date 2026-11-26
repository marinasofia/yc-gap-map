-- Failure and exit rates by sector. A sector is the sub industry when yc-oss gives one,
-- otherwise the top level industry. Rates use mature cohorts only.
with companies as (
    select
        *,
        coalesce(sub_industry, industry)    as sector
    from {{ ref('int_companies_enriched') }}
),

agg as (
    select
        sector,
        any_value(industry)                 as industry,
        {{ sector_outcomes() }}
    from companies
    group by sector
)

select
    *,
    mature_companies >= {{ var('min_sector_companies') }}    as is_ranked,
    rank() over (
        order by case when mature_companies >= {{ var('min_sector_companies') }} then failure_rate end desc nulls last
    )                                                       as failure_rank
from agg
