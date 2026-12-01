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


export interface CurvePoint {
  years: number;
  survival: number;
  lower: number;
  upper: number;
  at_risk: number | null;
}

export interface HazardRow {
  group_type: "all" | "era";
  group_name: string;
  age_band: string;
  years_at_risk: number;
  shutdowns: number;
  acquisitions: number;
  shutdown_rate: number;
  acquisition_rate: number;
}

export interface CoxTerm {
  term: string;
  level: string;
  hazard_ratio: number;
  lower: number;
  upper: number;
  p: number;
  hazard_ratio_under_5: number;
  hazard_ratio_5_plus: number;
}

export interface Survival {
  window: { first_snapshot: string; last_snapshot: string };
  companies: number;
  outcomes: Record<string, number>;
  curve: CurvePoint[];
  cox: { reference: string; companies: number; shutdowns: number; concordance: number; terms: CoxTerm[]; pooled_industries: string[] };
}

export interface Definition {
  name: string;
  definition: string;
  grain: string;
  filters: string;
  decision: string;
}

export interface ShrunkRate {
  events: number;
  raw: number | null;
  shrunk: number;
  lower: number;
  upper: number;
}

export interface MarketGrowth {
  first_year: number;
  last_year: number;
  counts: number[];
  window_companies: number;
  multiplier?: number;
  lower?: number;
  upper?: number;
  dispersion?: number;
  converged?: boolean;
  fitted?: false;
}

export interface MarketRow {
  cluster: number;
  name: string;
  mature_companies: number;
  failure: ShrunkRate;
  exit: ShrunkRate;
  survival_class: "riskier" | "safer" | "average" | "too new";
  growth: MarketGrowth;
  growth_class: "rising" | "steady" | "cooling";
  endpoint_trend: string;
  verdict: string;
  action: string;
}

export interface Markets {
  interval: number;
  min_judged: number;
  baseline: { failure: number; exit: number };
  prior_strength: { failure: number; exit: number };
  verdict_counts: Record<string, number>;
  rows: MarketRow[];
}

export interface Metrics {
  kpis: Kpis;
  dbt: { models: number; tests: number };
  cohorts: Cohort[];
  rising: Trend[];
  cooling: Trend[];
  dying_sectors: Dying[];
  dying_clusters: Dying[];
  hazard: HazardRow[];
  survival: Survival;
  markets: Markets;
  definitions: Definition[];
}

export async function loadMetrics(): Promise<Metrics> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/metrics.json`);
  if (!res.ok) throw new Error(`could not load metrics.json: ${res.status}`);
  return (await res.json()) as Metrics;
}
