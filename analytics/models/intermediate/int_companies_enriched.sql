-- Companies joined to their cluster and cluster name, with outcome flags and cohort age.
select
    c.company_id,
    c.slug,
    c.company_name,
    c.status,
    c.batch_code,
    c.batch_year,
    c.batch_sort,
    c.batch_date,
    c.team_size,
    c.industry,
    c.sub_industry,
    a.cluster_id,
    a.is_noise,
    l.cluster_name,
    c.status = 'Active'                                         as is_active,
    c.status = 'Inactive'                                       as is_dead,
    c.status = 'Acquired'                                       as is_acquired,
    c.status = 'Public'                                         as is_public,
    {{ var('as_of_year') }} - c.batch_year                      as cohort_age_years,
    {{ var('as_of_year') }} - c.batch_year
        >= {{ var('mature_cohort_years') }}                     as is_mature_cohort
from {{ ref('stg_companies') }} as c
inner join {{ ref('stg_cluster_assignments') }} as a using (slug)
left join {{ ref('stg_cluster_labels') }} as l using (cluster_id)
