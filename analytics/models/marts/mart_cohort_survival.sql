-- Outcome mix of each batch year: what share of the cohort is Active, Acquired, Public
-- or Inactive today.
select
    batch_year,
    {{ var('as_of_year') }} - batch_year    as cohort_age_years,
    {{ outcome_rates() }}
from {{ ref('int_companies_enriched') }}
group by batch_year
order by batch_year
