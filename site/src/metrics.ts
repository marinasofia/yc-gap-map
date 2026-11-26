// Metrics page: KPI tiles, cohort survival chart and sector tables from metrics.json.
// All data text goes into the page through textContent, never innerHTML.

import "./style.css";
import "./metrics.css";
import { STATUS_COLORS } from "./colors";
import { loadMetrics, type Cohort, type Dying, type Metrics, type Trend } from "./metrics-data";

const SVG = "http://www.w3.org/2000/svg";
const STACK: (keyof Cohort & ("active" | "acquired" | "public" | "inactive"))[] = ["active", "acquired", "public", "inactive"];
const STACK_LABEL: Record<string, string> = { active: "Active", acquired: "Acquired", public: "Public", inactive: "Inactive" };

const $ = <T extends HTMLElement>(id: string) => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

const pct = (x: number | null, digits = 0) => (x === null ? "n/a" : `${(x * 100).toFixed(digits)}%`);
const num = (x: number) => x.toLocaleString("en-US");

// Tooltip shared by the chart.
const tip = () => $("tip");
function showTip(nodes: Node[], x: number, y: number): void {
  const t = tip();
  t.replaceChildren(...nodes);
  t.hidden = false;
  const w = t.offsetWidth;
  const h = t.offsetHeight;
  const left = x + 14 + w > window.innerWidth - 8 ? x - w - 14 : x + 14;
  const top = Math.min(window.innerHeight - h - 8, Math.max(8, y - h / 2));
  t.style.left = `${left}px`;
  t.style.top = `${top}px`;
}
const hideTip = () => (tip().hidden = true);

function tiles(m: Metrics): void {
  const k = m.kpis;
  const matureTo = k.as_of_year - k.mature_cohort_years;
  const items: [string, string, string][] = [
    ["Companies", num(k.companies), `${k.batches} batches, ${k.first_year} to ${k.last_year}`],
    ["Still active", pct(k.active_share), "of every YC company ever funded"],
    ["Exited", pct(k.exit_share), "acquired or public"],
    ["Failure rate, mature cohorts", pct(k.mature_failure_rate), `inactive, of ${num(k.mature_companies)} companies from ${matureTo} or earlier`],
    ["Rising clusters", String(k.rising_clusters), `${k.cooling_clusters} cooling, of ${k.clusters}, over the last three years`],
    ["Unanswered requests", `${k.rfs_unanswered} of ${k.rfs_judged}`, `RFS topics with no similar company funded since; ${k.rfs_thin} more with 1 to 5`],
  ];
  $("tiles").replaceChildren(
    ...items.map(([label, value, note]) => {
      const t = el("div", undefined, "tile");
      t.append(el("p", label, "tile-label"), el("p", value, "tile-value"), el("p", note, "tile-note"));
      return t;
    }),
  );
}

function legend(): void {
  $("cohort-legend").replaceChildren(
    ...STACK.map((s) => {
      const item = el("span", undefined, "key");
      const sw = el("span", undefined, "swatch");
      sw.style.background = STATUS_COLORS[STACK_LABEL[s]];
      item.append(sw, document.createTextNode(STACK_LABEL[s]));
      return item;
    }),
  );
}

/** 100% stacked columns, one per batch year. Rebuilt on resize so it always fits its box. */
function cohortChart(cohorts: Cohort[]): void {
  const box = $("cohort-chart");
  const W = Math.max(300, box.clientWidth);
  const H = W < 560 ? 220 : 280;
  const m = { top: 8, right: 4, bottom: 26, left: 40 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;
  const band = iw / cohorts.length;
  const bw = Math.min(24, band * 0.72);
  const GAP = 2;
  const R = 4;

  const root = svg("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": "Stacked columns: share of each batch year's companies by status today" });

  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const y = m.top + ih * (1 - t);
    root.append(svg("line", { x1: m.left, x2: W - m.right, y1: y, y2: y, class: t === 0 ? "axis" : "grid" }));
    const lab = svg("text", { x: m.left - 8, y: y + 4, "text-anchor": "end", class: "tick" });
    lab.textContent = `${t * 100}%`;
    root.append(lab);
  }

  const every = band < 22 ? (band < 12 ? 5 : 3) : 1;
  cohorts.forEach((c, i) => {
    const cx = m.left + band * i + band / 2;
    const x = cx - bw / 2;
    const g = svg("g", { class: "col" });
    // Stack bottom up; 2px surface gap between segments, rounded top on the last visible one.
    let acc = 0;
    const visible = STACK.filter((s) => c[s] > 0);
    for (const s of STACK) {
      const v = c[s];
      if (v <= 0) continue;
      const y0 = m.top + ih * (1 - acc);
      const y1 = m.top + ih * (1 - acc - v);
      acc += v;
      const isTop = s === visible[visible.length - 1];
      const bottom = y0 - (acc - v > 0 ? GAP / 2 : 0);
      const top = y1 + (isTop ? 0 : GAP / 2);
      const h = bottom - top;
      if (h <= 0.5) continue;
      const r = isTop ? Math.min(R, h, bw / 2) : 0;
      const d = `M${x},${bottom}V${top + r}${r ? `Q${x},${top} ${x + r},${top}` : ""}H${x + bw - r}${r ? `Q${x + bw},${top} ${x + bw},${top + r}` : ""}V${bottom}Z`;
      g.append(svg("path", { d, fill: STATUS_COLORS[STACK_LABEL[s]] }));
    }
    // Label every Nth year, plus the last one unless it would collide with the previous label.
    const last = cohorts.length - 1;
    if (i === last || (i % every === 0 && last - i >= every)) {
      const lab = svg("text", { x: cx, y: H - 8, "text-anchor": "middle", class: "tick" });
      lab.textContent = every > 1 || band < 34 ? `'${String(c.year).slice(2)}` : String(c.year);
      g.append(lab);
    }
    // Hit target: the whole band, taller and wider than the column.
    const hit = svg("rect", { x: m.left + band * i, y: m.top, width: band, height: ih, class: "hit" });
    const onMove = (e: PointerEvent) => {
      g.classList.add("hover");
      const head = el("strong", `${c.year} cohort`);
      const sub = el("div", `${num(c.companies)} companies`, "tip-sub");
      const rows = [...STACK].reverse().map((s) => {
        const row = el("div", undefined, "tip-row");
        const sw = el("span", undefined, "swatch");
        sw.style.background = STATUS_COLORS[STACK_LABEL[s]];
        row.append(sw, el("span", STACK_LABEL[s]), el("span", pct(c[s], 1), "tip-val"));
        return row;
      });
      showTip([head, sub, ...rows], e.clientX, e.clientY);
    };
    hit.addEventListener("pointermove", onMove);
    hit.addEventListener("pointerleave", () => {
      g.classList.remove("hover");
      hideTip();
    });
    g.append(hit);
    root.append(g);
  });
  box.replaceChildren(root);
}

function table(id: string, head: string[], rows: (string | Node)[][], numeric: number[] = []): void {
  const t = $(id);
  const thead = el("thead");
  const tr = el("tr");
  head.forEach((h, i) => tr.append(el("th", h, numeric.includes(i) ? "num" : undefined)));
  thead.append(tr);
  const tbody = el("tbody");
  for (const r of rows) {
    const row = el("tr");
    r.forEach((v, i) => {
      const td = el("td", undefined, numeric.includes(i) ? "num" : undefined);
      td.append(typeof v === "string" ? document.createTextNode(v) : v);
      row.append(td);
    });
    tbody.append(row);
  }
  t.replaceChildren(thead, tbody);
}

function cohortTable(cohorts: Cohort[]): void {
  table("cohort-table", ["Batch year", "Companies", "Active", "Acquired", "Public", "Inactive"],
    cohorts.map((c) => [String(c.year), num(c.companies), pct(c.active, 1), pct(c.acquired, 1), pct(c.public, 1), pct(c.inactive, 1)]),
    [1, 2, 3, 4, 5]);
}

/** Tiny inline column chart of yearly counts, one hue, for the trend tables. */
function spark(counts: number[]): SVGSVGElement {
  const max = Math.max(1, ...counts);
  const w = 6, gap = 3, h = 18;
  const s = svg("svg", { width: counts.length * (w + gap), height: h, class: "spark", "aria-hidden": "true" });
  counts.forEach((c, i) => {
    const bh = Math.max(1, (c / max) * h);
    s.append(svg("rect", { x: i * (w + gap), y: h - bh, width: w, height: bh, rx: 1.5 }));
  });
  return s;
}

function trendRows(rows: Trend[]): (string | Node)[][] {
  return rows.map((r) => {
    const cell = el("span", undefined, "spark-cell");
    cell.append(spark(r.counts), el("span", r.counts.join(", ")));
    return [r.name, cell, r.ratio === null ? "new" : `${r.ratio.toFixed(1)}x`];
  });
}

function rateBar(rate: number): HTMLElement {
  const wrap = el("span", undefined, "rate");
  const bar = el("span", undefined, "rate-bar");
  const fill = el("span", undefined, "rate-fill");
  fill.style.width = `${Math.round(rate * 100)}%`;
  bar.append(fill);
  wrap.append(bar, el("span", pct(rate)));
  return wrap;
}

function dyingTable(m: Metrics, mode: "sectors" | "clusters"): void {
  const rows = mode === "sectors" ? m.dying_sectors : m.dying_clusters;
  const second = (r: Dying) => (mode === "sectors" ? r.industry ?? "" : r.trend ?? "");
  table("dying", [mode === "sectors" ? "Sector" : "Cluster", mode === "sectors" ? "Industry" : "Trend", "Mature companies",
    "Failure rate", "Failed within 2 to 4 years", "Acquired", "Median batch of dead", "Funded last 3 years"],
    rows.map((r) => [r.name, second(r), num(r.mature_companies), rateBar(r.failure_rate), pct(r.early_failure_rate),
      pct(r.acquisition_rate), r.median_dead_batch_year === null ? "n/a" : String(Math.round(r.median_dead_batch_year)),
      num(r.funded_last_3_years)]),
    [2, 3, 4, 5, 6, 7]);
}

function setup(m: Metrics): void {
  const k = m.kpis;
  const matureTo = k.as_of_year - k.mature_cohort_years;
  $("intro").textContent = `Outcomes of ${num(k.companies)} YC companies by batch, industry and map cluster, as of ${k.as_of_year}. ` +
    `Built with dbt on DuckDB from the same data as the map.`;
  tiles(m);
  legend();
  cohortChart(m.cohorts);
  cohortTable(m.cohorts);
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => cohortChart(m.cohorts), 120);
  });

  const r0 = m.rising[0];
  if (r0) $("rising-sub").textContent = `Map clusters whose share of each batch grew most from ${r0.first_year} to ${r0.last_year}. Counts are companies per year; share change is versus the whole batch, so a flat count in a growing batch is cooling.`;
  table("rising", ["Cluster", "Companies per year", "Share change"], trendRows(m.rising), [2]);
  table("cooling", ["Cluster", "Companies per year", "Share change"], trendRows(m.cooling), [2]);

  $("dying-sub").textContent = `Share of companies from ${matureTo} or earlier that are now inactive. Sectors with fewer than 30 such companies are left out. ` +
    `"Failed within 2 to 4 years" is the share of companies 2 to 4 years past their batch that are already inactive.`;
  const seg = $("dying-mode");
  const buttons = [...seg.querySelectorAll<HTMLButtonElement>("button")];
  buttons.forEach((b) =>
    b.addEventListener("click", () => {
      buttons.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      dyingTable(m, b.dataset.mode === "clusters" ? "clusters" : "sectors");
    }),
  );
  dyingTable(m, "sectors");

  const cov = $("rfs-coverage");
  const order = ["unanswered", "thin", "covered", "too new"];
  const covMap = new Map(m.rfs.coverage.map((c) => [c.coverage, c.requests]));
  cov.replaceChildren(
    ...order.map((c) => {
      const chip = el("span", undefined, `chip chip-${c.replace(" ", "-")}`);
      chip.append(el("strong", num(covMap.get(c) ?? 0)), document.createTextNode(` ${c}`));
      return chip;
    }),
  );
  table("rfs", ["Request", "List", "First batch", "Batches since", "Similar companies since"],
    m.rfs.unanswered.map((r) => [r.title, r.list, r.first_batch, String(r.batches_since), String(r.matches_after)]), [3, 4]);

  const credit = $("credit");
  const docs = el("a", "dbt docs and lineage");
  docs.href = "./dbt-docs/index.html";
  credit.replaceChildren(
    document.createTextNode(`Computed by ${m.dbt.models} dbt models and checked by ${m.dbt.tests} data tests on every build. See the `),
    docs,
    document.createTextNode(". Statuses come from YC's public directory and can lag. Independent project, not affiliated with Y Combinator."),
  );
}

loadMetrics()
  .then(setup)
  .catch((err) => {
    console.error(err);
    $("intro").textContent = "Could not load the metrics.";
  });
