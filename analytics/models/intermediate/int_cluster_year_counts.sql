-- Companies per cluster per batch year, next to the total for that year, so a cluster's
-- share of each year's batch can be compared across years of different sizes.
with clusters as (
    select distinct cluster_id, cluster_name
    from {{ ref('int_companies_enriched') }}
    where not is_noise
),

years as (
    select batch_year, count(*) as year_total
    from {{ ref('int_companies_enriched') }}
    group by batch_year
),

counts as (
    select cluster_id, batch_year, count(*) as companies
    from {{ ref('int_companies_enriched') }}
    where not is_noise
    group by cluster_id, batch_year
)

select
    k.cluster_id,
    k.cluster_name,
    y.batch_year,
    coalesce(c.companies, 0)                        as companies,
    y.year_total,
    coalesce(c.companies, 0) / y.year_total         as share_of_year
from clusters as k
cross join years as y
left join counts as c
    on c.cluster_id = k.cluster_id and c.batch_year = y.batch_year
