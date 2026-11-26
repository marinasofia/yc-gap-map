-- Failure and exit rates by map cluster (similar companies by description embedding).
-- Rates use mature cohorts only. Noise points are left out.
with agg as (
    select
        cluster_id,
        any_value(cluster_name)             as cluster_name,
        {{ sector_outcomes() }}
    from {{ ref('int_companies_enriched') }}
    where not is_noise
    group by cluster_id
)

select
    a.*,
    m.trend,
    a.mature_companies >= {{ var('min_sector_companies') }}  as is_ranked,
    rank() over (
        order by case when a.mature_companies >= {{ var('min_sector_companies') }} then a.failure_rate end desc nulls last
    )                                                       as failure_rank
from agg as a
left join {{ ref('mart_cluster_momentum') }} as m using (cluster_id)
