-- Every non noise cluster on the map has a name.
select distinct cluster_id
from {{ ref('int_companies_enriched') }}
where not is_noise and cluster_name is null
