// Types and loading for the JSON written by pipeline/07_build_site_data.py.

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
  rfs?: { title: string; list: string; posted: string; source: string };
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

export interface Data {
  companies: Companies;
  clusters: Cluster[];
  gaps: Gap[];
  meta: Meta;
  /** Batch year per company, derived from batch_dates. */
  year: Int16Array;
  /** Status index of "Inactive". */
  inactive: number;
}

async function getJSON<T>(name: string): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${name}`);
  if (!res.ok) throw new Error(`could not load ${name}: ${res.status}`);
  return (await res.json()) as T;
}

export async function loadData(): Promise<Data> {
  const [companies, clusters, gaps, meta] = await Promise.all([
    getJSON<Companies>("companies.json"),
    getJSON<Cluster[]>("clusters.json"),
    getJSON<Gap[]>("gaps.json"),
    getJSON<Meta>("meta.json"),
  ]);
  const batchYear = companies.batch_dates.map((d) => Number(d.slice(0, 4)));
  const year = Int16Array.from(companies.batch, (b) => batchYear[b]);
  return { companies, clusters, gaps, meta, year, inactive: companies.statuses.indexOf("Inactive") };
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
