// Types for metrics.json, written by pipeline/07_analytics.py from the dbt marts.

export interface Kpis {
  as_of_year: number;
  mature_cohort_years: number;
  companies: number;
  clusters: number;
  batches: number;
  first_year: number;
  last_year: number;
  active_share: number;
  exit_share: number;
  mature_failure_rate: number;
  mature_companies: number;
  rising_clusters: number;
  cooling_clusters: number;
  rfs_judged: number;
  rfs_unanswered: number;
  rfs_thin: number;
}

export interface Cohort {
  year: number;
  companies: number;
  active: number;
  acquired: number;
  public: number;
  inactive: number;
}

export interface Trend {
  cluster: number;
  name: string;
  first_year: number;
  last_year: number;
  counts: number[];
  ratio: number | null;
}

export interface Dying {
  name: string;
  industry?: string;
  cluster?: number;
  trend?: string;
  mature_companies: number;
  failure_rate: number;
  early_failure_rate: number | null;
  acquisition_rate: number;
  median_dead_batch_year: number | null;
  funded_last_3_years: number;
}

export interface Rfs {
  id: string;
  title: string;
  list: string;
  first_batch: string;
  batches_since: number;
  matches_after: number;
}

export interface Metrics {
  kpis: Kpis;
  dbt: { models: number; tests: number; seconds: number };
  cohorts: Cohort[];
  rising: Trend[];
  cooling: Trend[];
  dying_sectors: Dying[];
  dying_clusters: Dying[];
  rfs: { coverage: { coverage: string; requests: number }[]; unanswered: Rfs[] };
}

export async function loadMetrics(): Promise<Metrics> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/metrics.json`);
  if (!res.ok) throw new Error(`could not load metrics.json: ${res.status}`);
  return (await res.json()) as Metrics;
}
