// Metrics page: KPI tiles, cohort survival chart and sector tables from metrics.json.
// All data text goes into the page through textContent, never innerHTML.

import "./style.css";
import "./metrics.css";
import { STATUS_COLORS } from "./colors";
import { loadMetrics, type Cohort, type CurvePoint, type Dying, type MarketGrowth, type Metrics, type ShrunkRate, type Survival, type Trend } from "./metrics-data";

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

const VERDICT_ORDER = ["Hot", "New and hot", "Crowding into risk", "Quiet and durable", "Steady", "Cooling", "Risky and quiet", "Too new to judge"];

function rangePct(r: ShrunkRate): string {
  return `${pct(r.shrunk)} (${pct(r.lower)} to ${pct(r.upper)})`;
}

function growthText(g: MarketGrowth): string {
  if (g.multiplier === undefined || g.lower === undefined || g.upper === undefined) {
    return `${g.window_companies} new since ${g.first_year}, too few to fit`;
  }
  const s = (x: number) => `${x >= 1 ? "+" : ""}${Math.round((x - 1) * 100)}%`;
  return `${s(g.multiplier)} a year (${s(g.lower)} to ${s(g.upper)})`;
}

function verdictTable(m: Metrics, verdict: string): void {
  const rows = m.markets.rows
    .filter((r) => verdict === "all" || r.verdict === verdict)
    .sort((a, b) => VERDICT_ORDER.indexOf(a.verdict) - VERDICT_ORDER.indexOf(b.verdict) || a.name.localeCompare(b.name));
  const actions = new Map<string, string>();
  for (const r of rows) if (!actions.has(r.verdict)) actions.set(r.verdict, r.action);
  $("verdict-actions").replaceChildren(...[...actions].map(([v, a]) => {
    const item = el("div", undefined, "verdict-action");
    const tag = el("span", v, "verdict-tag");
    tag.dataset.verdict = v;
    item.append(tag, el("span", a));
    return item;
  }));
  table("verdicts", ["Market", "Verdict", "Mature companies", "Failure rate", "Exit rate", "Share of each batch"],
    rows.map((r) => {
      const name = el("span", r.name);
      const v = el("span", r.verdict, "verdict-tag");
      v.dataset.verdict = r.verdict;
      const spark_ = el("span", undefined, "spark-cell");
      spark_.append(spark(r.growth.counts), el("span", growthText(r.growth)));
      return [name, v, num(r.mature_companies), rangePct(r.failure), rangePct(r.exit), spark_];
    }),
    [2, 3, 4]);
}

function verdicts(m: Metrics): void {
  const mk = m.markets;
  const level = Math.round(mk.interval * 100);
  $("verdict-sub").textContent =
    `Failure and exit rates are for companies from batches at least 5 years old, pulled toward the YC average (${pct(mk.baseline.failure)} failed, ` +
    `${pct(mk.baseline.exit)} exited) in proportion to how little evidence a market has. Ranges are ${level}% intervals. ` +
    `A market is riskier or safer than YC only when its whole range is on one side of the average. Share of each batch is the yearly change in the market's share ` +
    `of new YC companies, fitted over the last six full batch years; it counts as rising or cooling only when its range excludes zero.`;
  const sel = $("verdict-filter") as HTMLSelectElement;
  const opts = [["all", `All ${mk.rows.length} markets`]].concat(
    VERDICT_ORDER.filter((v) => mk.verdict_counts[v]).map((v) => [v, `${v} (${mk.verdict_counts[v]})`]),
  );
  sel.replaceChildren(...opts.map(([value, label]) => {
    const o = el("option", label);
    o.value = value;
    return o;
  }));
  sel.addEventListener("change", () => verdictTable(m, sel.value));
  verdictTable(m, "all");
}

/** Survival curve with its 95 percent interval as a band, plus a crosshair tooltip. */
function survivalChart(curve: CurvePoint[]): void {
  const box = $("surv-chart");
  const W = Math.max(300, box.clientWidth);
  const H = W < 560 ? 220 : 260;
  const m = { top: 10, right: 12, bottom: 30, left: 40 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;
  const maxYears = curve[curve.length - 1].years;
  const lo = Math.max(0, Math.floor(Math.min(...curve.map((p) => p.lower)) * 10) / 10 - 0.1);
  const x = (years: number) => m.left + (years / maxYears) * iw;
  const y = (s: number) => m.top + ih * (1 - (s - lo) / (1 - lo));

  const root = svg("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": "Line chart: share of companies not yet shut down by years since batch, with a 95 percent interval" });
  for (let t = lo; t <= 1.0001; t += 0.1) {
    const yy = y(t);
    root.append(svg("line", { x1: m.left, x2: W - m.right, y1: yy, y2: yy, class: Math.abs(t - lo) < 1e-6 ? "axis" : "grid" }));
    const lab = svg("text", { x: m.left - 8, y: yy + 4, "text-anchor": "end", class: "tick" });
    lab.textContent = `${Math.round(t * 100)}%`;
    root.append(lab);
  }
  const step = iw / maxYears < 30 ? 3 : 1;
  for (let yr = 0; yr <= maxYears; yr += step) {
    const lab = svg("text", { x: x(yr), y: H - 10, "text-anchor": "middle", class: "tick" });
    lab.textContent = yr === 0 ? "batch" : `${yr}y`;
    root.append(lab);
  }
  const band = curve.map((p) => `${x(p.years)},${y(p.upper)}`).join(" ") + " " +
    [...curve].reverse().map((p) => `${x(p.years)},${y(p.lower)}`).join(" ");
  root.append(svg("polygon", { points: band, class: "surv-band" }));
  root.append(svg("polyline", { points: curve.map((p) => `${x(p.years)},${y(p.survival)}`).join(" "), class: "surv-line" }));

  const cross = svg("line", { y1: m.top, y2: m.top + ih, class: "crosshair", visibility: "hidden" });
  const dot = svg("circle", { r: 4.5, class: "surv-dot", visibility: "hidden" });
  root.append(cross, dot);
  const hit = svg("rect", { x: m.left, y: m.top, width: iw, height: ih, class: "hit" });
  hit.addEventListener("pointermove", (e: PointerEvent) => {
    const rect = root.getBoundingClientRect();
    const yr = Math.round(((e.clientX - rect.left - m.left) / iw) * maxYears);
    const p = curve[Math.max(0, Math.min(curve.length - 1, yr))];
    for (const a of [cross, dot]) a.setAttribute("visibility", "visible");
    cross.setAttribute("x1", String(x(p.years)));
    cross.setAttribute("x2", String(x(p.years)));
    dot.setAttribute("cx", String(x(p.years)));
    dot.setAttribute("cy", String(y(p.survival)));
    const head = el("strong", p.years === 0 ? "At the batch" : `${p.years} years after the batch`);
    const row = (k: string, v: string) => {
      const r = el("div", undefined, "tip-row");
      r.append(el("span", k), el("span", v, "tip-val"));
      return r;
    };
    showTip([head, row("Not shut down", pct(p.survival, 1)), row("95% interval", `${pct(p.lower, 1)} to ${pct(p.upper, 1)}`),
      row("Companies at risk", p.at_risk === null ? "n/a" : num(p.at_risk))], e.clientX, e.clientY);
  });
  hit.addEventListener("pointerleave", () => {
    for (const a of [cross, dot]) a.setAttribute("visibility", "hidden");
    hideTip();
  });
  root.append(hit);
  box.replaceChildren(root);
}

function survivalTables(m: Metrics): void {
  const s: Survival = m.survival;
  const at = (yr: number) => s.curve.find((p) => p.years === yr);
  const y5 = at(5), y10 = at(10);
  $("surv-sub").textContent = `Share of companies not yet shut down at each age since their batch, from ${num(s.companies)} companies ` +
    `tracked monthly from ${s.window.first_snapshot} to ${s.window.last_snapshot}. Acquisitions end a company's record without counting as a shutdown.`;
  if (y5 && y10) {
    $("surv-note").textContent = `${pct(1 - y5.survival)} shut down within 5 years and ${pct(1 - y10.survival)} within 10 ` +
      `(95% interval ${pct(1 - y10.upper)} to ${pct(1 - y10.lower)}), if the shutdown rates seen in this window held at every age. ` +
      `Kaplan Meier with late entry: a 2015 company joins the risk set at age 9, when tracking began.`;
  }

  // Age bands as rows, eras as columns; blank where an era was never that age in the window.
  const all = m.hazard.filter((h) => h.group_type === "all");
  const eras = [...new Set(m.hazard.filter((h) => h.group_type === "era").map((h) => h.group_name))].sort();
  const cell = (era: string, band: string) => {
    const h = m.hazard.find((r) => r.group_type === "era" && r.group_name === era && r.age_band === band);
    return h ? pct(h.shutdown_rate, 1) : "";
  };
  table("hazard", ["Age (years)", "All", ...eras.map((e) => e.replace(" and later", "+").replace(" to ", " to "))],
    all.map((h) => [h.age_band, pct(h.shutdown_rate, 1), ...eras.map((e) => cell(e, h.age_band))]),
    [1, ...eras.map((_, i) => i + 2)]);

  const c = s.cox;
  $("cox-sub").textContent = `Hazard ratio of shutdown against ${c.reference} companies of the same age (Cox model, ${num(c.shutdowns)} shutdowns). ` +
    `Above 1 means riskier; * marks an interval that excludes 1. Concordance ${c.concordance.toFixed(2)}: industry explains only a little of who shuts down.`;
  const terms = [...c.terms].sort((a, b) => b.hazard_ratio - a.hazard_ratio);
  table("cox", ["Industry", "Hazard ratio", "95% interval", "Under 5y", "5y and older"],
    terms.map((t) => {
      const name = el("span", t.level);
      if (t.lower > 1 || t.upper < 1) name.append(el("span", " *", "sig"));
      return [name, `${t.hazard_ratio.toFixed(2)}x`, `${t.lower.toFixed(2)} to ${t.upper.toFixed(2)}`,
        `${t.hazard_ratio_under_5.toFixed(2)}x`, `${t.hazard_ratio_5_plus.toFixed(2)}x`];
    }),
    [1, 2, 3, 4]);

  table("surv-table", ["Years since batch", "Not shut down", "95% interval", "Companies at risk"],
    s.curve.map((p) => [String(p.years), pct(p.survival, 1), `${pct(p.lower, 1)} to ${pct(p.upper, 1)}`,
      p.at_risk === null ? "n/a" : num(p.at_risk)]),
    [1, 2, 3]);
}

function definitions(m: Metrics): void {
  $("defs").replaceChildren(
    ...m.definitions.map((d) => {
      const item = el("details", undefined, "def");
      item.append(el("summary", d.name));
      const dl = el("dl");
      for (const [k, v] of [["Definition", d.definition], ["One value is", d.grain], ["Left out", d.filters], ["Answers", d.decision]]) {
        dl.append(el("dt", k), el("dd", v));
      }
      item.append(dl);
      return item;
    }),
  );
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
  survivalChart(m.survival.curve);
  survivalTables(m);
  verdicts(m);
  definitions(m);
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      cohortChart(m.cohorts);
      survivalChart(m.survival.curve);
    }, 120);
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

  const credit = $("credit");
  const docs = el("a", "dbt docs and lineage");
  docs.href = "./dbt-docs/index.html";
  credit.replaceChildren(
    document.createTextNode(`Computed by ${m.dbt.models} dbt models and checked by ${m.dbt.tests} data tests on every build. See the `),
    docs,
    document.createTextNode(". Statuses come from YC's public directory and can lag. Market and cluster names are machine drafted. Independent project, not affiliated with Y Combinator."),
  );
}

loadMetrics()
  .then(setup)
  .catch((err) => {
    console.error(err);
    $("intro").textContent = "Could not load the metrics.";
  });
