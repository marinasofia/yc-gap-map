-- For each Request for Startups topic: how many companies with a matching description
-- were funded in or after the first batch that could answer it. Matching is a rough filter
-- (about 1 in 5 matches is right, see reports/rfs_matching_eval.json), so a request is only
-- called unanswered when matching finds nothing and a review of its closest companies found no answer either.
with batches as (
    select distinct batch_code, batch_sort
    from {{ ref('stg_companies') }}
),

matches as (
    select
        m.rfs_id,
        count(*) filter (where c.batch_sort >= r.first_batch_sort)  as matches_after,
        count(*) filter (where c.batch_sort < r.first_batch_sort)   as matches_before,
        max(m.similarity) filter (where c.batch_sort >= r.first_batch_sort) as best_similarity_after
    from {{ ref('stg_rfs_matches') }} as m
    inner join {{ ref('stg_companies') }} as c using (slug)
    inner join {{ ref('stg_rfs') }} as r using (rfs_id)
    group by m.rfs_id
),

reviewed as (
    select
        v.rfs_id,
        count(*) filter (where v.answers_request and c.batch_sort >= r.first_batch_sort) as reviewed_answers
    from {{ ref('stg_rfs_reviews') }} as v
    inner join {{ ref('stg_companies') }} as c using (slug)
    inner join {{ ref('stg_rfs') }} as r using (rfs_id)
    group by v.rfs_id
),

since as (
    select
        r.rfs_id,
        count(b.batch_code) as batches_since
    from {{ ref('stg_rfs') }} as r
    left join batches as b on b.batch_sort >= r.first_batch_sort
    group by r.rfs_id
)

select
    r.rfs_id,
    r.rfs_title,
    r.rfs_list,
    r.posted,
    r.first_batch_code,
    s.batches_since,
    coalesce(m.matches_after, 0)                            as matches_after,
    coalesce(m.matches_before, 0)                           as matches_before,
    m.best_similarity_after,
    coalesce(v.reviewed_answers, 0)                         as reviewed_answers,
    s.batches_since < {{ var('rfs_min_batches_since') }}    as is_too_new,
    case
        when s.batches_since < {{ var('rfs_min_batches_since') }} then 'too new'
        when coalesce(m.matches_after, 0) + coalesce(v.reviewed_answers, 0) = 0 then 'unanswered'
        when coalesce(m.matches_after, 0) + coalesce(v.reviewed_answers, 0) <= {{ var('rfs_thin_max_matches') }} then 'thin'
        else 'covered'
    end                                                     as coverage
from {{ ref('stg_rfs') }} as r
inner join since as s using (rfs_id)
left join matches as m using (rfs_id)
left join reviewed as v using (rfs_id)
