-- Every group type in the life table counts each shutdown and acquisition exactly once,
-- and spells end after they start.
with spells as (
    select
        count(*) filter (where is_shutdown)              as shutdowns,
        count(*) filter (where outcome = 'Acquired')     as acquisitions,
        count(*) filter (where exit_months <= entry_months) as bad_spells
    from {{ ref('mart_survival_spells') }}
),

life_table as (
    select group_type, sum(shutdowns) as shutdowns, sum(acquisitions) as acquisitions
    from {{ ref('mart_shutdown_hazard') }}
    group by group_type
)

select l.group_type, l.shutdowns, s.shutdowns as expected_shutdowns, s.bad_spells
from life_table as l, spells as s
where l.shutdowns != s.shutdowns or l.acquisitions != s.acquisitions or s.bad_spells > 0
