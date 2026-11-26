{# Generic test: every non null value lies in [min_value, max_value]. #}
{% test between(model, column_name, min_value, max_value) %}
select {{ column_name }}
from {{ model }}
where {{ column_name }} < {{ min_value }} or {{ column_name }} > {{ max_value }}
{% endtest %}

{# Generic test: the model has exactly n rows. #}
{% test row_count_equals(model, n) %}
select count(*) as rows
from {{ model }}
having count(*) != {{ n }}
{% endtest %}

{# Generic test: the combination of columns is unique (a small stand in for the dbt_utils test). #}
{% test unique_combination(model, columns) %}
select {{ columns | join(', ') }}
from {{ model }}
group by {{ columns | join(', ') }}
having count(*) > 1
{% endtest %}
