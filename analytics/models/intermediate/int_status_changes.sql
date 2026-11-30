-- Every observed status change: the company had from_status in one snapshot and
-- to_status in the next. The change happened somewhere between the two dates.
with ordered as (
    select
        slug,
        status,
        snapshot_date,
        lag(status) over w          as prev_status,
        lag(snapshot_date) over w   as prev_date
    from {{ ref('stg_status_snapshots') }}
    window w as (partition by slug order by snapshot_date)
)

select
    slug,
    prev_status                     as from_status,
    status                          as to_status,
    prev_date                       as last_seen_before,
    snapshot_date                   as first_seen_after,
    prev_date + (datediff('day', prev_date, snapshot_date) // 2)::integer as changed_on_estimate
from ordered
where prev_status is not null and prev_status != status
