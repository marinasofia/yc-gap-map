# Common tasks. Run `make help` for the list.
.DEFAULT_GOAL := help
.PHONY: help setup data analytics site-data evaluate test lint format site serve check clean

DBT := cd analytics && uv run dbt

help: ## Show this list
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  %-12s %s\n", $$1, $$2}'

setup: ## Install Python and site dependencies from the lockfiles
	uv sync --frozen
	npm ci --prefix site

data: ## Rebuild everything from a fresh download (steps 01 to 08)
	uv run python pipeline/run_all.py

analytics: ## Rebuild the dbt models, run every data test, export metrics.json
	uv run python pipeline/07_analytics.py

site-data: ## Rebuild the site JSON from the current interim data
	uv run python pipeline/08_build_site_data.py

evaluate: ## Measure cluster quality and seed stability (about 2 minutes)
	uv run python pipeline/evaluate_clusters.py

test: ## Unit and consistency tests
	uv run pytest

lint: ## Lint and format checks for Python, plus dbt project parsing
	uv run ruff check pipeline tests
	uv run ruff format --check pipeline tests
	$(DBT) parse --profiles-dir . --quiet

format: ## Format Python code
	uv run ruff format pipeline tests
	uv run ruff check --fix pipeline tests

site: ## Type check and build the static site into site/dist
	npm run build --prefix site

serve: ## Run the site locally with hot reload
	npm run dev --prefix site

check: lint test site ## Everything CI runs

clean: ## Remove build output (keeps downloaded and cached data)
	rm -rf site/dist analytics/target analytics/logs
