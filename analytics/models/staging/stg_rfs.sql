-- One row per Request for Startups topic. first_batch (for example W10) is the first
-- batch that could have answered it; it becomes a sort key that matches stg_companies.
with requests as (
    select unnest(requests) as r
    from {{ source('pipeline', 'rfs') }}
)

select
    r.id                                            as rfs_id,
    r.title                                         as rfs_title,
    r.list                                          as rfs_list,
    r.posted                                        as posted,
    r.date_basis                                    as date_basis,
    upper(r.first_batch)                            as first_batch_code,
    (2000 + substr(r.first_batch, 2, 2)::integer) * 4
        + case upper(substr(r.first_batch, 1, 1))
            when 'W' then 0 when 'X' then 1 when 'S' then 2 when 'F' then 3
          end                                       as first_batch_sort
from requests
