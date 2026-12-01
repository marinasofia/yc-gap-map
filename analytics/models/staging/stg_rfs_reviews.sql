-- Companies read against a request that matching left unanswered, and whether they answer it.
select
    rfs_id,
    slug,
    answers_request::integer = 1    as answers_request,
    note
from {{ source('pipeline', 'rfs_reviews') }}
