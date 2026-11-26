-- Momentum labels the Python pipeline computed for the map. Only used to reconcile.
with m as (
    select unnest(momentum) as m
    from {{ source('pipeline', 'gaps_computed') }}
)

select
    m.cluster::integer  as cluster_id,
    m.trend             as trend,
    m.counts            as counts
from m
