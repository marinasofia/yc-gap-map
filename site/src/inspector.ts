// The inspector: one side panel whose content follows the selection.
// Overview (linked charts and tables that filter the map), cluster, gap, or company.

import { STATUS_COLORS } from "./colors";
import { safeHref, type Data, type Gap, type GapType } from "./data";
import { button, el, fmt, link, pct, svg } from "./dom";

export const KIND: Record<GapType, string> = {
  bridge: "Empty space",
  graveyard: "Graveyard",
  rfs: "Unanswered request",
};

const TREND: Record<string, string> = { rising: "Rising", steady: "Steady", cooling: "Cooling" };

/** Counts over the companies that pass the filters. */
export interface Agg {
  /** Companies passing every filter. */
  n: number;
  /** By status index, over n. */
  status: number[];
  matureN: number;
  matureDead: number;
  /** Status counts per batch year, over companies passing every filter except the year one. */
  years: Map<number, number[]>;
}

export interface FilterView {
  years: Set<number>;
  sector: number | null;
}

export interface InspectorActions {
  overview(): void;
  selectCluster(id: number): void;
  selectCompany(i: number): void;
  openGap(gap: Gap): void;
  toggleYear(year: number): void;
  toggleSector(k: number): void;
  hoverCluster(id: number | null): void;
  previewCompany(i: number | null): void;
  copyGap(gap: Gap): Promise<boolean>;
}

type View = "overview" | "cluster" | "gap" | "company";

export class Inspector {
  view: View = "overview";
  private perYear = new Map<number, Int32Array>();
  private rankedClusters = 0;

  constructor(private root: HTMLElement, private data: Data, private act: InspectorActions) {
    const span = data.lastYear - data.firstYear + 1;
    const c = data.companies;
    for (let i = 0; i < c.cluster.length; i++) {
      const id = c.cluster[i];
      if (id < 0) continue;
      let a = this.perYear.get(id);
      if (!a) this.perYear.set(id, (a = new Int32Array(span)));
      a[data.year[i] - data.firstYear]++;
    }
    for (const o of data.outcomes.values()) if (o.is_ranked) this.rankedClusters++;
  }

  private render(view: View, nodes: Node[]): void {
    const keepScroll = view === "overview" && this.view === "overview";
    const top = this.root.scrollTop;
    this.view = view;
    this.root.replaceChildren(...nodes);
    this.root.scrollTop = keepScroll ? top : 0;
  }

  private back(): HTMLElement {
    return button("← Overview", "back", () => this.act.overview());
  }

  // Overview

  showOverview(agg: Agg, f: FilterView, filtered: boolean): void {
    const d = this.data;
    const total = d.companies.name.length;
    const st = d.companies.statuses;
    const share = (name: string) => (agg.n ? agg.status[st.indexOf(name)] / agg.n : 0);
    const matureTo = d.asOfYear - d.matureCohortYears;

    const head = el("div", undefined, "insp-head");
    head.append(el("p", filtered ? "Filtered view" : "All of YC", "eyebrow"),
      el("h2", filtered ? `${fmt(agg.n)} of ${fmt(total)} companies` : `${fmt(total)} companies, ${d.firstYear} to ${d.lastYear}`));

    const kpis = el("div", undefined, "kpis");
    const kpi = (label: string, value: string, note: string) => {
      const k = el("div", undefined, "kpi");
      k.append(el("span", label, "kpi-label"), el("strong", value), el("span", note, "kpi-note"));
      kpis.append(k);
    };
    kpi("Still active", pct(share("Active")), `${fmt(agg.status[st.indexOf("Active")] ?? 0)} companies`);
    kpi("Exited", pct(share("Acquired") + share("Public")), "acquired or public");
    kpi("Failure rate", agg.matureN ? pct(agg.matureDead / agg.matureN) : "n/a",
      agg.matureN ? `of ${fmt(agg.matureN)} from ${matureTo} or earlier` : `none from ${matureTo} or earlier`);

    const nodes: Node[] = [head, kpis, this.cohortChart(agg, f)];
    nodes.push(this.sectorTable(f));
    nodes.push(this.trendList("Rising fastest", "Share of each new batch grew most, last 3 years.", d.metrics.rising.slice(0, 5)));
    nodes.push(this.trendList("Cooling", "Share of each new batch shrank most.", d.metrics.cooling.slice(0, 5)));
    nodes.push(this.requestList());

    const foot = el("p", undefined, "insp-foot");
    const more = el("a", "Full metrics");
    more.href = "./metrics.html";
    const docs = el("a", "dbt lineage");
    docs.href = "./dbt-docs/index.html";
    foot.append(more, document.createTextNode(" · "), docs,
      document.createTextNode(` · ${d.metrics.dbt.models} models, ${d.metrics.dbt.tests} tests`));
    nodes.push(foot);
    this.render("overview", nodes);
  }

  /** Stacked columns per batch year. Click a column to filter the map to that year. */
  private cohortChart(agg: Agg, f: FilterView): HTMLElement {
    const d = this.data;
    const st = d.companies.statuses;
    const order = ["Active", "Acquired", "Public", "Inactive"].map((s) => st.indexOf(s));
    const sec = el("section", undefined, "block");
    sec.append(el("h3", "Where each batch year ended up"));
    sec.append(el("p", "Status today by batch year. Click a year to filter the map.", "block-sub"));

    const years: number[] = [];
    for (let y = d.firstYear; y <= d.lastYear; y++) years.push(y);
    const W = 320, H = 120, gap = 2, bw = W / years.length;
    const chart = svg("svg", { viewBox: `0 0 ${W} ${H + 14}`, width: "100%", class: "cohort", role: "group", "aria-label": "Status by batch year" });
    const readout = el("p", " ", "readout");
    const describe = (y: number) => {
      const v = agg.years.get(y);
      const n = v ? v.reduce((a, b) => a + b, 0) : 0;
      if (!n || !v) return `${y}: no companies`;
      return `${y}: ${fmt(n)} companies. ${pct(v[st.indexOf("Active")] / n)} active, ${pct(v[st.indexOf("Acquired")] / n)} acquired, ${pct(v[st.indexOf("Inactive")] / n)} inactive.`;
    };
    years.forEach((y, k) => {
      const v = agg.years.get(y);
      const n = v ? v.reduce((a, b) => a + b, 0) : 0;
      const g = svg("g", { class: `col${f.years.size && !f.years.has(y) ? " off" : ""}${f.years.has(y) ? " on" : ""}`, tabindex: 0, role: "button",
        "aria-label": describe(y), "aria-pressed": String(f.years.has(y)) });
      const x = k * bw + 0.5, w = Math.max(1, bw - 1.5);
      if (n && v) {
        let acc = 0;
        const shown = order.filter((s) => v[s] > 0);
        for (const s of order) {
          if (!v[s]) continue;
          const h = (v[s] / n) * H;
          const top = H - acc - h;
          const last = s === shown[shown.length - 1];
          g.append(svg("rect", { x, y: top + (last ? 0 : gap / 2), width: w, height: Math.max(0.5, h - (last ? 0 : gap / 2) - (acc ? gap / 2 : 0)),
            fill: STATUS_COLORS[st[s]], rx: last ? 1.5 : 0 }));
          acc += h;
        }
      }
      g.append(svg("rect", { x: k * bw, y: 0, width: bw, height: H + 14, class: "hit" }));
      if (y % 5 === 0 || y === d.lastYear) {
        const t = svg("text", { x: x + w / 2, y: H + 11, "text-anchor": "middle", class: "tick" });
        t.textContent = `'${String(y).slice(2)}`;
        g.append(t);
      }
      const show = () => (readout.textContent = describe(y));
      g.addEventListener("mouseenter", show);
      g.addEventListener("focus", show);
      g.addEventListener("click", () => this.act.toggleYear(y));
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          this.act.toggleYear(y);
        }
      });
      chart.append(g);
    });
    chart.addEventListener("mouseleave", () => (readout.textContent = " "));

    const legend = el("div", undefined, "mini-legend");
    for (const s of order) {
      const item = el("span");
      const sw = el("span", undefined, "swatch");
      sw.style.background = STATUS_COLORS[st[s]];
      item.append(sw, document.createTextNode(st[s]));
      legend.append(item);
    }
    sec.append(legend, chart, readout);
    return sec;
  }

  private sectorTable(f: FilterView): HTMLElement {
    const d = this.data;
    const sec = el("section", undefined, "block");
    const matureTo = d.asOfYear - d.matureCohortYears;
    sec.append(el("h3", "Sectors that die most often"));
    sec.append(el("p", `Inactive share of companies from ${matureTo} or earlier, all of YC. Click to filter.`, "block-sub"));
    const list = el("div", undefined, "rows");
    for (const r of d.metrics.dying_sectors.slice(0, 6)) {
      const k = d.companies.sectors.indexOf(r.name);
      const on = f.sector === k;
      const row = button("", `row${on ? " on" : ""}`, () => this.act.toggleSector(k));
      row.setAttribute("aria-pressed", String(on));
      const bar = el("span", undefined, "bar");
      const fill = el("span");
      fill.style.width = `${Math.round(r.failure_rate * 100)}%`;
      bar.append(fill);
      row.append(el("span", r.name, "row-name"), bar, el("span", pct(r.failure_rate), "row-val"));
      row.title = `${r.mature_companies} companies from ${matureTo} or earlier. Median batch of the dead: ${r.median_dead_batch_year ?? "n/a"}.`;
      row.setAttribute("aria-label", `${r.name}: ${pct(r.failure_rate)} failed. ${on ? "Remove filter" : "Filter the map"}.`);
      list.append(row);
    }
    sec.append(list);
    return sec;
  }

  private trendList(title: string, sub: string, rows: { cluster: number; name: string; counts: number[]; ratio: number | null }[]): HTMLElement {
    const sec = el("section", undefined, "block");
    sec.append(el("h3", title), el("p", sub, "block-sub"));
    const list = el("div", undefined, "rows");
    for (const r of rows) {
      const row = button("", "row", () => this.act.selectCluster(r.cluster));
      row.append(el("span", r.name, "row-name"), el("span", r.counts.join(" → "), "row-meta"),
        el("span", r.ratio === null ? "new" : `${r.ratio.toFixed(1)}x`, "row-val"));
      row.addEventListener("mouseenter", () => this.act.hoverCluster(r.cluster));
      row.addEventListener("mouseleave", () => this.act.hoverCluster(null));
      list.append(row);
    }
    sec.append(list);
    return sec;
  }

  private requestList(): HTMLElement {
    const sec = el("section", undefined, "block");
    sec.append(el("h3", "Unanswered requests"), el("p", "Ideas YC asked for with few or no companies since.", "block-sub"));
    const list = el("div", undefined, "rows");
    for (const g of this.data.gaps.filter((x) => x.type === "rfs").slice(0, 5)) {
      const row = button("", "row", () => this.act.openGap(g));
      row.append(el("span", g.title, "row-name"), el("span", `${g.numbers.matches_after ?? 0} since`, "row-val"));
      list.append(row);
    }
    sec.append(list);
    return sec;
  }

  // Cluster

  showCluster(id: number): void {
    const d = this.data;
    const cl = d.clusterById.get(id);
    if (!cl) return;
    const o = d.outcomes.get(id);
    const total = d.companies.name.length;
    const st = ["Active", "Acquired", "Public", "Inactive"];

    const head = el("div", undefined, "insp-head");
    const title = el("div", undefined, "title-row");
    title.append(el("h2", cl.name), el("span", TREND[cl.trend] ?? cl.trend, `trend trend-${cl.trend}`));
    head.append(el("p", "Cluster", "eyebrow"), title, el("p", cl.description, "lede"),
      el("p", `${fmt(cl.size)} companies, ${((cl.size / total) * 100).toFixed(1)}% of all YC. Batches ${cl.batch_first} to ${cl.batch_last}.`, "meta-line"));

    const bar = el("div", undefined, "mix-bar");
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", st.map((s) => `${s} ${pct((cl.status[s] ?? 0) / cl.size)}`).join(", "));
    const mix = el("div", undefined, "mix");
    for (const s of st) {
      const n = cl.status[s] ?? 0;
      if (n) {
        const seg = el("span");
        seg.style.flexGrow = String(n);
        seg.style.background = STATUS_COLORS[s];
        bar.append(seg);
      }
      const item = el("span", undefined, "mix-item");
      const sw = el("span", undefined, "swatch");
      sw.style.background = STATUS_COLORS[s];
      item.append(sw, el("span", s), el("strong", pct(n / cl.size)));
      mix.append(item);
    }

    const stats = el("dl", undefined, "stats");
    const stat = (label: string, value: string, note?: string) => {
      const box = el("div");
      box.append(el("dt", label), el("dd", value));
      if (note) box.append(el("dd", note, "note"));
      stats.append(box);
    };
    const matureTo = d.asOfYear - d.matureCohortYears;
    stat("Failure rate", pct(o?.failure_rate), o?.is_ranked ? `#${o.failure_rank} of ${this.rankedClusters} clusters` : "few old companies");
    stat("Acquired", pct(o?.acquisition_rate), `of ${o?.mature_companies ?? 0} from ${matureTo} or earlier`);
    stat("Median batch of the dead", o?.median_dead_batch_year ? String(Math.round(o.median_dead_batch_year)) : "n/a");
    stat("Funded, last 3 years", String(o?.funded_last_3_years ?? 0));

    const nodes: Node[] = [this.back(), head, bar, mix, stats, this.sparkline(id)];

    const gaps = d.gaps.filter((g) => g.clusters.includes(id));
    if (gaps.length) {
      const sec = el("section", undefined, "block");
      sec.append(el("h3", "Opportunities here"));
      const list = el("div", undefined, "rows");
      for (const g of gaps) {
        const row = button("", "row", () => this.act.openGap(g));
        row.append(el("span", g.title, "row-name"), el("span", KIND[g.type], "row-meta"));
        list.append(row);
      }
      sec.append(list);
      nodes.push(sec);
    }

    nodes.push(this.companyList("Newest companies", this.members(id).sort((a, b) => d.companies.batch[b] - d.companies.batch[a]).slice(0, 6)));
    this.render("cluster", nodes);
  }

  private members(id: number): number[] {
    const out: number[] = [];
    const cl = this.data.companies.cluster;
    for (let i = 0; i < cl.length; i++) if (cl[i] === id) out.push(i);
    return out;
  }

  private sparkline(id: number): HTMLElement {
    const d = this.data;
    const a = this.perYear.get(id) ?? new Int32Array(0);
    const fig = el("figure", undefined, "spark");
    fig.append(el("figcaption", "Companies per batch year (last 3 full years dark)"));
    const W = 320, H = 44, bw = W / Math.max(1, a.length);
    const max = Math.max(1, ...a);
    const s = svg("svg", { width: "100%", height: H, viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", "aria-hidden": "true" });
    const recent = new Set(d.clusterById.get(id)?.trend_years ?? []);
    a.forEach((v, k) => {
      if (!v) return;
      const h = Math.max(1.5, (v / max) * (H - 2));
      s.append(svg("rect", { x: k * bw + 0.5, y: H - h, width: Math.max(1, bw - 1.5), height: h, rx: 1, class: recent.has(d.firstYear + k) ? "recent" : "" }));
    });
    const axis = el("div", undefined, "axis");
    axis.append(el("span", String(d.firstYear)), el("span", String(d.lastYear)));
    fig.append(s, axis);
    return fig;
  }

  private companyList(title: string, idx: number[]): HTMLElement {
    const c = this.data.companies;
    const sec = el("section", undefined, "block");
    sec.append(el("h3", title));
    const list = el("div", undefined, "rows");
    for (const i of idx) {
      const row = button("", "row company-row", () => this.act.selectCompany(i));
      const dot = el("span", undefined, "dot");
      dot.style.background = STATUS_COLORS[c.statuses[c.status[i]]];
      const name = el("span", undefined, "row-name");
      name.append(dot, document.createTextNode(c.name[i]));
      row.append(name, el("span", c.batches[c.batch[i]], "row-meta"));
      row.title = c.one_liner[i];
      row.addEventListener("mouseenter", () => this.act.previewCompany(i));
      row.addEventListener("mouseleave", () => this.act.previewCompany(null));
      list.append(row);
    }
    sec.append(list);
    return sec;
  }

  // Gap

  showGap(gap: Gap, numbers: string[]): void {
    const c = this.data.companies;
    const head = el("div", undefined, "insp-head");
    head.append(el("p", KIND[gap.type], `eyebrow kind-${gap.type}`), el("h2", gap.title), el("p", gap.pitch, "lede"));
    const why = el("section", undefined, "block");
    why.append(el("h3", "Why now"), el("p", gap.why_now, "body"));
    const nums = el("section", undefined, "block");
    const ul = el("ul", undefined, "facts");
    numbers.forEach((t) => ul.append(el("li", t)));
    const src = gap.rfs && safeHref(gap.rfs.source);
    if (src) {
      const li = el("li");
      li.append(link(src, "Read the original request"));
      ul.append(li);
    }
    nums.append(el("h3", "The numbers"), ul);

    const near = this.companyList("Nearest existing companies", gap.nearest);
    near.querySelectorAll(".company-row").forEach((r, k) => {
      const i = gap.nearest[k];
      r.append(el("span", c.one_liner[i], "row-sub"));
    });

    const copy = button("Copy idea", "primary", async () => {
      copy.textContent = (await this.act.copyGap(gap)) ? "Copied" : "Copy failed";
      setTimeout(() => (copy.textContent = "Copy idea"), 1400);
    });
    const fine = el("p", "The pitch and why now are machine drafted from the data. Treat them as starting points, not checked facts.", "fine");
    this.render("gap", [this.back(), head, why, nums, near, copy, fine]);
  }

  // Company

  showCompany(i: number): void {
    const d = this.data;
    const c = d.companies;
    const status = c.statuses[c.status[i]];
    const head = el("div", undefined, "insp-head");
    const meta = el("p", undefined, "meta-line");
    const dot = el("span", undefined, "dot");
    dot.style.background = STATUS_COLORS[status];
    meta.append(dot, document.createTextNode(`${status} · ${c.batches[c.batch[i]]} · ${c.sectors[c.sector[i]]}`));
    head.append(el("p", "Company", "eyebrow"), el("h2", c.name[i]), el("p", c.one_liner[i], "lede"), meta);

    const links = el("div", undefined, "links");
    links.append(link(`https://www.ycombinator.com/companies/${encodeURIComponent(c.slug[i])}`, "YC profile"));
    const site = c.website[i] ? safeHref(c.website[i]) : null;
    if (site) links.append(link(site, "Website"));

    const nodes: Node[] = [this.back(), head, links];
    const cl = d.clusterById.get(c.cluster[i]);
    if (cl) {
      const sec = el("section", undefined, "block");
      sec.append(el("h3", "Cluster"));
      const row = button("", "row", () => this.act.selectCluster(cl.id));
      row.append(el("span", cl.name, "row-name"), el("span", `${fmt(cl.size)} companies`, "row-meta"));
      sec.append(row);
      nodes.push(sec);
    }
    nodes.push(this.companyList("Nearby on the map", this.nearest(i, 6)));
    this.render("company", nodes);
  }

  private nearest(i: number, k: number): number[] {
    const { x, y } = this.data.companies;
    const best: [number, number][] = [];
    for (let j = 0; j < x.length; j++) {
      if (j === i) continue;
      const dd = (x[j] - x[i]) ** 2 + (y[j] - y[i]) ** 2;
      if (best.length < k || dd < best[best.length - 1][0]) {
        best.push([dd, j]);
        best.sort((a, b) => a[0] - b[0]);
        if (best.length > k) best.pop();
      }
    }
    return best.map((b) => b[1]);
  }
}
