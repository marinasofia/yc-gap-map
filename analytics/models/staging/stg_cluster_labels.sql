select
    cluster::integer    as cluster_id,
    name                as cluster_name,
    description         as cluster_description
from {{ source('pipeline', 'cluster_labels') }}
