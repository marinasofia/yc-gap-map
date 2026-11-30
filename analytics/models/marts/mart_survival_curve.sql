-- Kaplan Meier curve of time to shutdown, with late entry. Acquisitions and listings
-- are censored (cause specific).
--
-- Observation covers only August 2024 onward, so this is a synthetic cohort: the share
-- of companies that would still be running at each age if the shutdown rates seen in
-- that window applied at every age. Era comparisons are in mart_shutdown_hazard instead,
-- because an old cohort is only observed at old ages.
--
-- At each shutdown time t the risk set is every company that entered before t and was
-- still Active at t. S(t) is the running product of (1 - shutdowns / at risk), summed in
-- log space. The 95 percent interval uses Greenwood's variance on the log(-log S) scale,
-- the same method as the lifelines library, which pipeline/survival.py checks.
with spells as (
    select entry_months, exit_months, is_shutdown
    from {{ ref('mart_survival_spells') }}
),

event_times as (
    select exit_months as t, count(*) as shutdowns
    from spells
    where is_shutdown
    group by all
),

steps as (
    select
        e.t,
        e.shutdowns,
        count(*)                                        as at_risk
    from event_times as e
    inner join spells as s
        on s.entry_months < e.t and s.exit_months >= e.t
    group by all
),

running as (
    select
        *,
        exp(sum(ln(1 - shutdowns / at_risk)) over w)                        as survival,
        sum(shutdowns / (at_risk * (at_risk - shutdowns))) over w           as greenwood
    from steps
    window w as (order by t rows unbounded preceding)
)

select
    t                                                   as months,
    shutdowns,
    at_risk,
    survival,
    -- log(-log) interval; undefined while survival is exactly 1 or 0.
    case when survival > 0 and survival < 1 then
        pow(survival, exp(1.959964 * sqrt(greenwood) / abs(ln(survival))))
    end                                                 as ci_lower,
    case when survival > 0 and survival < 1 then
        pow(survival, exp(-1.959964 * sqrt(greenwood) / abs(ln(survival))))
    end                                                 as ci_upper
from running
order by months
