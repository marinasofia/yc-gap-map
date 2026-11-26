-- RFS match counts the Python pipeline computed for the map. Only used to reconcile.
with r as (
    select unnest(rfs) as r
    from {{ source('pipeline', 'gaps_computed') }}
)

select
    r.rfs_id            as rfs_id,
    r.matches_after     as matches_after,
    r.batches_since     as batches_since,
    r.too_new           as too_new
from r
