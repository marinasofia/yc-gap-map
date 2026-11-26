-- Cluster per company. Cluster -1 means HDBSCAN left the company as noise.
select
    slug,
    cluster::integer        as cluster_id,
    cluster = -1            as is_noise,
    core                    as is_core_point,
    round(x, 3)             as map_x,
    round(y, 3)             as map_y
from {{ source('pipeline', 'clusters') }}
