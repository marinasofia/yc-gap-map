-- RFS match counts and batches since posting agree with what 06_gaps.py gave the map.
select coalesce(d.rfs_id, p.rfs_id) as rfs_id
from {{ ref('mart_rfs_coverage') }} as d
full outer join {{ ref('stg_python_rfs') }} as p using (rfs_id)
where d.matches_after is distinct from p.matches_after
   or d.batches_since is distinct from p.batches_since
   or d.is_too_new is distinct from p.too_new
