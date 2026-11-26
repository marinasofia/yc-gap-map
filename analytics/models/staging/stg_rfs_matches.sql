select
    rfs_id,
    slug,
    similarity
from {{ source('pipeline', 'rfs_matches') }}
