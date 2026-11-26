-- No company is lost between the source and the cohort mart.
select 1
from (select sum(companies) as n from {{ ref('mart_cohort_survival') }}) as m,
     (select count(*) as n from {{ source('pipeline', 'companies') }}) as s
where m.n != s.n
