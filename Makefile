# Common tasks. Run `make help` for the list.
.DEFAULT_GOAL := help
.PHONY: help setup data analytics site-data evaluate test dbt-fixtures lint format site serve check clean

DBT := cd analytics && uv run dbt
PY_DIRS := pipeline tests analytics/fixtures
FIXTURE_VARS := '{interim_dir: fixtures/data, rfs_path: fixtures/data/rfs.json, snapshots_dir: fixtures/data/snapshots, rfs_reviews_path: fixtures/data/rfs_reviews.csv, as_of_year: 2026, golden: true}'
# DuckDB file for the synthetic build only, relative to analytics/. CI points it at a temp folder.
FIXTURE_DB ?= fixtures/fixtures.duckdb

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

dbt-fixtures: ## Build every dbt model, contract and test on synthetic data (what CI runs)
	uv run python analytics/fixtures/make_fixtures.py
	cd analytics && YCGAP_DUCKDB=$(FIXTURE_DB) uv run dbt build --profiles-dir . --vars $(FIXTURE_VARS)
	cd analytics && uv run python ../pipeline/survival.py $(FIXTURE_DB)
	cd analytics && uv run python ../pipeline/markets.py $(FIXTURE_DB)

lint: ## Lint and format checks for Python
	uv run ruff check $(PY_DIRS)
	uv run ruff format --check $(PY_DIRS)

format: ## Format Python code
	uv run ruff format $(PY_DIRS)
	uv run ruff check --fix $(PY_DIRS)

site: ## Type check and build the static site into site/dist
	npm run build --prefix site

serve: ## Run the site locally with hot reload
	npm run dev --prefix site

check: lint test dbt-fixtures site ## Everything CI runs

clean: ## Remove build output (keeps downloaded and cached data)
	rm -rf site/dist analytics/target analytics/logs
