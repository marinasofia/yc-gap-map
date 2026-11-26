-- The map's momentum labels come from 06_gaps.py, the metrics page's from dbt.
-- They must agree for every cluster, on both the label and the yearly counts.
select coalesce(d.cluster_id, p.cluster_id) as cluster_id, d.trend as dbt_trend, p.trend as python_trend
from {{ ref('mart_cluster_momentum') }} as d
full outer join {{ ref('stg_python_momentum') }} as p using (cluster_id)
where d.trend is distinct from p.trend
   or d.counts::varchar is distinct from p.counts::varchar
