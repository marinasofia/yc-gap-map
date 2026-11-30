-- Annual shutdown and acquisition rates by company age, for every company, each era of
-- batches and each sector: a life table built from person time at risk.
--
-- Each spell's months at risk are split across age bands, so a company observed from age
-- 4.5 to 6.5 adds 0.5 years to "3 to 5" and 1.5 years to "5 to 8". A shutdown counts in
-- the band where it happened. Rate = events / years at risk, comparable across groups
-- because every group is compared at the same ages.
with bands as (
    select * from (values
        (0, 0, 12, '0 to 1'),
        (1, 12, 24, '1 to 2'),
        (2, 24, 36, '2 to 3'),
        (3, 36, 60, '3 to 5'),
        (4, 60, 96, '5 to 8'),
        (5, 96, 144, '8 to 12'),
        (6, 144, 1000, '12 and older')
    ) as b (band_order, lo, hi, age_band)
),

spells as (
    select 'all' as group_type, 'All companies' as group_name, entry_months, exit_months, outcome
    from {{ ref('mart_survival_spells') }}
    union all
    select 'era', era, entry_months, exit_months, outcome
    from {{ ref('mart_survival_spells') }}
    union all
    select 'sector', sector, entry_months, exit_months, outcome
    from {{ ref('mart_survival_spells') }}
),

split as (
    select
        s.group_type,
        s.group_name,
        b.band_order,
        b.age_band,
        greatest(0, least(s.exit_months, b.hi) - greatest(s.entry_months, b.lo)) / 12     as years_at_risk,
        s.exit_months > b.lo and s.exit_months <= b.hi                                  as ends_here,
        s.outcome
    from spells as s
    inner join bands as b
        on s.entry_months < b.hi and s.exit_months > b.lo
)

select
    group_type,
    group_name,
    band_order,
    age_band,
    count(*)                                                        as companies,
    sum(years_at_risk)                                              as years_at_risk,
    count(*) filter (where ends_here and outcome = 'Inactive')      as shutdowns,
    count(*) filter (where ends_here and outcome = 'Acquired')      as acquisitions,
    count(*) filter (where ends_here and outcome = 'Inactive') / sum(years_at_risk)    as shutdown_rate,
    count(*) filter (where ends_here and outcome = 'Acquired') / sum(years_at_risk)    as acquisition_rate,
    sum(years_at_risk) >= {{ var('min_hazard_years') }}             as is_reliable
from split
group by all
order by group_type, group_name, band_order
