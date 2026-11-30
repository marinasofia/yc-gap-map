-- One row per company that was Active when it first appeared in a status snapshot: the
-- input to every survival model. Time is measured in months since the batch started.
--
-- Snapshots only begin in August 2024, so a company founded in 2015 enters observation
-- at age 9 (late entry, or left truncation). Companies already Inactive, Acquired or
-- Public in their first snapshot left before observation began and are excluded.
-- The first status change ends the spell: Inactive is the event of interest, Acquired
-- and Public are competing exits, and companies still Active are censored at their
-- last snapshot. A change is dated to the midpoint between the two snapshots around it.
with first_seen as (
    select
        slug,
        min(snapshot_date)                              as first_seen_date,
        max(snapshot_date)                              as last_seen_date,
        arg_min(status, snapshot_date)                  as first_status
    from {{ ref('stg_status_snapshots') }}
    group by slug
),

first_exit as (
    select
        slug,
        arg_min(to_status, first_seen_after)            as exit_status,
        min(changed_on_estimate)                        as exit_date
    from {{ ref('int_status_changes') }}
    where from_status = 'Active'
    group by slug
),

spells as (
    select
        c.slug,
        c.cluster_id,
        c.cluster_name,
        coalesce(c.sub_industry, c.industry)            as sector,
        c.industry,
        c.batch_year,
        c.batch_date,
        case
            when c.batch_year <= 2011 then '2005 to 2011'
            when c.batch_year <= 2015 then '2012 to 2015'
            when c.batch_year <= 2019 then '2016 to 2019'
            when c.batch_year <= 2022 then '2020 to 2022'
            else '2023 and later'
        end                                             as era,
        c.team_size,
        f.first_seen_date,
        coalesce(x.exit_date, f.last_seen_date)         as end_date,
        coalesce(x.exit_status, 'Censored')             as outcome,
        greatest(f.first_seen_date, c.batch_date)       as entry_date
    from {{ ref('int_companies_enriched') }} as c
    inner join first_seen as f using (slug)
    left join first_exit as x using (slug)
    where f.first_status = 'Active'
)

select
    slug,
    cluster_id,
    cluster_name,
    sector,
    industry,
    batch_year,
    era,
    team_size,
    batch_date,
    entry_date,
    end_date,
    outcome,
    outcome = 'Inactive'                                            as is_shutdown,
    round(datediff('day', batch_date, entry_date) / 30.4375, 3)     as entry_months,
    round(datediff('day', batch_date, end_date) / 30.4375, 3)       as exit_months
from spells
where end_date > entry_date
