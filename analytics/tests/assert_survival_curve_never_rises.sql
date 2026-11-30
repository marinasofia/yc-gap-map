-- A Kaplan Meier curve only steps down, and its interval always contains the estimate.
select *
from (
    select
        months,
        survival,
        ci_lower,
        ci_upper,
        lag(survival) over (order by months) as prev_survival
    from {{ ref('mart_survival_curve') }}
)
where survival > prev_survival + 1e-12
   or ci_lower > survival
   or ci_upper < survival
