-- Momentum per cluster: its share of each batch year over the last N full years.
-- rising if the share grew by rising_ratio or more from the first to the last year,
-- cooling if it fell to cooling_ratio or less, otherwise steady. Same rules as 06_gaps.py.
with year_totals as (
    select batch_year, max(year_total) as year_total
    from {{ ref('int_cluster_year_counts') }}
    group by batch_year
),

-- The newest year counts only if it already has at least half of the year before it
-- (otherwise only its first batch is in).
last_year as (
    select
        case
            when t.year_total < 0.5 * coalesce(p.year_total, 0) then t.batch_year - 1
            else t.batch_year
        end as last_year
    from year_totals as t
    left join year_totals as p on p.batch_year = t.batch_year - 1
    where t.batch_year = (select max(batch_year) from year_totals)
),

window_counts as (
    select c.*
    from {{ ref('int_cluster_year_counts') }} as c, last_year as l
    where c.batch_year between l.last_year - {{ var('momentum_years') }} + 1 and l.last_year
),

summary as (
    select
        cluster_id,
        any_value(cluster_name)                                 as cluster_name,
        min(batch_year)                                         as first_year,
        max(batch_year)                                         as last_year,
        list(companies order by batch_year)                     as counts,
        list(round(share_of_year, 4) order by batch_year)       as shares,
        sum(companies)::bigint                                  as window_companies,
        arg_min(share_of_year, batch_year)                      as first_share,
        arg_max(share_of_year, batch_year)                      as last_share
    from window_counts
    group by cluster_id
)

select
    cluster_id,
    cluster_name,
    first_year,
    last_year,
    counts,
    shares,
    window_companies,
    case when first_share > 0 then round(last_share / first_share, 3) end   as share_ratio,
    case
        when window_companies < {{ var('momentum_min_companies') }} then 'steady'
        when first_share = 0 and last_share > 0 then 'rising'
        when last_share / first_share >= {{ var('rising_ratio') }} then 'rising'
        when last_share / first_share <= {{ var('cooling_ratio') }} then 'cooling'
        else 'steady'
    end                                                                     as trend
from summary
