// Types and loading for the JSON written by pipeline/08_build_site_data.py and 07_analytics.py.

import { eraOf } from "./colors";
import type { Dying, Trend } from "./metrics-data";

export interface Companies {
  statuses: string[];
  batches: string[];
  batch_dates: string[];
  name: string[];
  slug: string[];
  one_liner: string[];
  website: string[];
  x: number[];
  y: number[];
  cluster: number[];
  status: number[];
  batch: number[];
  sectors: string[];
  sector: number[];
}

export interface Cluster {
  id: number;
  name: string;
  description: string;
  x: number;
  y: number;
  size: number;
  status: Record<string, number>;
  batch_first: string;
  batch_last: string;
  trend: "rising" | "steady" | "cooling";
  trend_years: number[];
  trend_counts: number[];
}

export type GapType = "bridge" | "graveyard" | "rfs";

export interface Gap {
  id: string;
  type: GapType;
  title: string;
  pitch: string;
  why_now: string;
  clusters: number[];
  x: number;
  y: number;
  numbers: Record<string, number>;
  nearest: number[];
  rfs?: { title: string; list: string; posted: string | null; source: string };
}

export interface Meta {
  built: string;
  data_date: string;
  companies: number;
  clusters: number;
  gaps: number;
  rfs_requests: number;
  embedding_model: string;
  sources: Record<string, string>;
}

/** Outcome rates per cluster from the dbt mart mart_cluster_outcomes (mature cohorts only). */
export interface ClusterOutcome {
  cluster: number;
  mature_companies: number;
  failure_rate: number | null;
  acquisition_rate: number | null;
  exit_rate: number | null;
  early_failure_rate: number | null;
  median_dead_batch_year: number | null;
  funded_last_3_years: number;
  trend: "rising" | "steady" | "cooling";
  failure_rank: number;
  is_ranked: boolean;
}

export interface Data {
  companies: Companies;
  clusters: Cluster[];
  clusterById: Map<number, Cluster>;
  /** Largest first, for label priority. */
  clustersBySize: Cluster[];
  outcomes: Map<number, ClusterOutcome>;
  metrics: MetricsSlice;
  gaps: Gap[];
  meta: Meta;
  asOfYear: number;
  matureCohortYears: number;
  /** Batch year per company, derived from batch_dates. */
  year: Int16Array;
  /** Era index per company (see ERAS in colors.ts). */
  era: Int8Array;
  firstYear: number;
  lastYear: number;
  /** Status index of "Inactive". */
  inactive: number;
}

async function getJSON<T>(name: string): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${name}`);
  if (!res.ok) throw new Error(`could not load ${name}: ${res.status}`);
  return (await res.json()) as T;
}

export interface MetricsSlice {
  kpis: { as_of_year: number; mature_cohort_years: number; mature_failure_rate: number };
  dbt: { models: number; tests: number };
  clusters: ClusterOutcome[];
  dying_sectors: Dying[];
  rising: Trend[];
  cooling: Trend[];
}

export async function loadData(): Promise<Data> {
  const [companies, clusters, gaps, meta, metrics] = await Promise.all([
    getJSON<Companies>("companies.json"),
    getJSON<Cluster[]>("clusters.json"),
    getJSON<Gap[]>("gaps.json"),
    getJSON<Meta>("meta.json"),
    getJSON<MetricsSlice>("metrics.json"),
  ]);
  const batchYear = companies.batch_dates.map((d) => Number(d.slice(0, 4)));
  const year = Int16Array.from(companies.batch, (b) => batchYear[b]);
  let firstYear = Infinity, lastYear = -Infinity;
  for (const y of year) { firstYear = Math.min(firstYear, y); lastYear = Math.max(lastYear, y); }
  return {
    companies, clusters, gaps, meta, year,
    clusterById: new Map(clusters.map((c) => [c.id, c])),
    clustersBySize: [...clusters].sort((a, b) => b.size - a.size),
    outcomes: new Map(metrics.clusters.map((o) => [o.cluster, o])),
    metrics,
    asOfYear: metrics.kpis.as_of_year,
    matureCohortYears: metrics.kpis.mature_cohort_years,
    era: Int8Array.from(year, eraOf),
    firstYear, lastYear,
    inactive: companies.statuses.indexOf("Inactive"),
  };
}

export function profileUrl(slug: string): string {
  return `https://www.ycombinator.com/companies/${encodeURIComponent(slug)}`;
}

/** Only allow plain web links that came from our own data files. */
export function safeHref(u: string): string | null {
  try {
    const url = new URL(u);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
