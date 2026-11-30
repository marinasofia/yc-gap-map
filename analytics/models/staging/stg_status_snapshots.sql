-- One row per company per monthly snapshot. The snapshot date comes from the file name.
select
    slug,
    batch_short                                                         as batch_code,
    status,
    regexp_extract(filename, 'statuses_(\d{4}-\d{2}-\d{2})\.csv$', 1)::date as snapshot_date
from {{ source('pipeline', 'status_snapshots') }}
