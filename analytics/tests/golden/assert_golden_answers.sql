{{ config(enabled = var('golden', false), tags = ['golden']) }}
-- Golden questions: answers known in advance on the synthetic fixture data
-- (analytics/fixtures/make_fixtures.py). Rerun on every build in CI, so a change that
-- moves any of them fails loudly. Each row returned is a wrong answer.
--
-- How the answers are known:
--   228 companies: the fixture's per year counts add up to 214 clustered companies,
--     plus 13 noise and 1 company from next year's batch.
--   Robots grow every year by construction, so they must be rising; Payments' share
--   shrinks as batches grow, so cooling; Social has under 15 companies in the window,
--   so the minimum size rule must label it steady.
--   The handheld request only has matches funded before it was posted: unanswered.
--   The thin tools request has exactly two matches after posting: thin.
--   The new request was posted in 2026: too new to judge.
--   The reviewed gap has no matches, but the review file names one answering company: thin,
--   not unanswered. The handheld request's review only rejects a company: still unanswered.
with answers as (
    select 'companies' as question, (select companies::varchar from {{ ref('mart_kpis') }}) as got, '228' as expected
    union all
    select 'robots trend', (select trend from {{ ref('mart_cluster_momentum') }} where cluster_name = 'Synthetic Robots'), 'rising'
    union all
    select 'payments trend', (select trend from {{ ref('mart_cluster_momentum') }} where cluster_name = 'Synthetic Payments'), 'cooling'
    union all
    select 'social trend (too small)', (select trend from {{ ref('mart_cluster_momentum') }} where cluster_name = 'Synthetic Social'), 'steady'
    union all
    select 'handheld request', (select coverage from {{ ref('mart_rfs_coverage') }} where rfs_id = 'fixture-handheld-dev'), 'unanswered'
    union all
    select 'thin tools matches', (select matches_after::varchar from {{ ref('mart_rfs_coverage') }} where rfs_id = 'fixture-thin-tools'), '2'
    union all
    select 'reviewed gap', (select coverage from {{ ref('mart_rfs_coverage') }} where rfs_id = 'fixture-reviewed-gap'), 'thin'
    union all
    select 'reviewed gap answers', (select reviewed_answers::varchar from {{ ref('mart_rfs_coverage') }} where rfs_id = 'fixture-reviewed-gap'), '1'
    union all
    select 'new request', (select coverage from {{ ref('mart_rfs_coverage') }} where rfs_id = 'fixture-new-idea'), 'too new'
)

select *
from answers
where got is distinct from expected
