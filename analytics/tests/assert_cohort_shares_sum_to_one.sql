-- Every cohort's four status shares add up to 1.
select batch_year
from {{ ref('mart_cohort_survival') }}
where abs(active_share + acquired_share + public_share + inactive_share - 1) > 1e-9
