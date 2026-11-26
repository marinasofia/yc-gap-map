-- One row per YC company, with typed batch fields and the top level and sub industry split out.
select
    id::integer                                   as company_id,
    slug,
    name                                          as company_name,
    status,
    batch_short                                   as batch_code,
    batch_season,
    batch_year::integer                           as batch_year,
    batch_sort::integer                           as batch_sort,
    batch_date::date                              as batch_date,
    team_size::integer                            as team_size,
    -- yc-oss lists the top level industry first and the sub industry second.
    coalesce(industries[1], 'Unspecified')        as industry,
    industries[2]                                 as sub_industry,
    len(industries)                               as industry_count
from {{ source('pipeline', 'companies') }}
