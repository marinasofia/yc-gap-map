{# Counts and shares of each status over a group of companies. #}
{% macro outcome_rates() %}
    count(*)                                        as companies,
    count(*) filter (where is_active)               as active,
    count(*) filter (where is_acquired)             as acquired,
    count(*) filter (where is_public)               as public,
    count(*) filter (where is_dead)                 as inactive,
    avg(is_active::integer)                         as active_share,
    avg(is_acquired::integer)                       as acquired_share,
    avg(is_public::integer)                         as public_share,
    avg(is_dead::integer)                           as inactive_share
{% endmacro %}

{# Failure and exit numbers for a sector or cluster. Rates use mature cohorts only. #}
{% macro sector_outcomes() %}
    count(*)                                                        as companies,
    count(*) filter (where is_mature_cohort)                        as mature_companies,
    count(*) filter (where is_dead)                                 as inactive,
    avg(is_dead::integer) filter (where is_mature_cohort)           as failure_rate,
    avg(is_acquired::integer) filter (where is_mature_cohort)       as acquisition_rate,
    avg((is_acquired or is_public)::integer)
        filter (where is_mature_cohort)                             as exit_rate,
    median(batch_year) filter (where is_dead)                       as median_dead_batch_year,
    -- Status data has no death dates, so speed is read from young cohorts: the share of
    -- companies 2 to 4 years past their batch that are already inactive.
    case when count(*) filter (where cohort_age_years between 2 and 4) >= {{ var('min_early_companies') }}
        then avg(is_dead::integer) filter (where cohort_age_years between 2 and 4)
    end                                                             as early_failure_rate,
    count(*) filter (where cohort_age_years between 2 and 4)        as early_companies,
    count(*) filter (where batch_year >= {{ var('as_of_year') }} - 2) as funded_last_3_years
{% endmacro %}
