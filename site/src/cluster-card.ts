// The cluster card: what a cluster is, how its companies did, and how fast it is growing.
// All data text goes into the page through textContent, never innerHTML.

import { STATUS_COLORS } from "./colors";
import type { Data } from "./data";

const SVG = "http://www.w3.org/2000/svg";
const ORDER = ["Active", "Acquired", "Public", "Inactive"];
const TREND: Record<string, string> = { rising: "Rising", steady: "Steady", cooling: "Cooling" };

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

const pct = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : `${Math.round(x * 100)}%`);

export class ClusterCard {
  /** Companies per batch year per cluster, index 0 is data.firstYear. */
  private perYear = new Map<number, Int32Array>();

  constructor(private root: HTMLElement, private data: Data, private onClear: () => void) {
    const span = data.lastYear - data.firstYear + 1;
    const c = data.companies;
    for (let i = 0; i < c.cluster.length; i++) {
      const id = c.cluster[i];
      if (id < 0) continue;
      let a = this.perYear.get(id);
      if (!a) this.perYear.set(id, (a = new Int32Array(span)));
      a[data.year[i] - data.firstYear]++;
    }
  }

  hide(): void {
    this.root.hidden = true;
    this.root.classList.remove("pinned");
  }

  show(id: number, pinned: boolean): void {
    const d = this.data;
    const cl = d.clusterById.get(id);
    if (!cl) return this.hide();
    const o = d.outcomes.get(id);
    const total = d.companies.name.length;

    const head = el("div", undefined, "cc-head");
    const title = el("h2", cl.name);
    const badge = el("span", TREND[cl.trend] ?? cl.trend, `trend trend-${cl.trend}`);
    head.append(title, badge);

    const facts = el("p", `${cl.size.toLocaleString("en-US")} companies, ${((cl.size / total) * 100).toFixed(1)}% of all YC. Batches ${cl.batch_first} to ${cl.batch_last}.`, "cc-facts");

    // Status mix: one segmented bar plus the four values, so identity is never color alone.
    const bar = el("div", undefined, "cc-bar");
    bar.setAttribute("role", "img");
    const parts = ORDER.map((s) => ({ s, n: cl.status[s] ?? 0 }));
    bar.setAttribute("aria-label", parts.map((p) => `${p.s} ${pct(p.n / cl.size)}`).join(", "));
    for (const p of parts) {
      if (!p.n) continue;
      const seg = el("span");
      seg.style.flexGrow = String(p.n);
      seg.style.background = STATUS_COLORS[p.s];
      bar.append(seg);
    }
    const mix = el("div", undefined, "cc-mix");
    for (const p of parts) {
      const item = el("span", undefined, "cc-mix-item");
      const sw = el("span", undefined, "swatch");
      sw.style.background = STATUS_COLORS[p.s];
      item.append(sw, el("span", p.s), el("strong", pct(p.n / cl.size)));
      mix.append(item);
    }

    const stats = el("dl", undefined, "cc-stats");
    const stat = (label: string, value: string, note?: string) => {
      const box = el("div");
      box.append(el("dt", label), el("dd", value));
      if (note) box.append(el("dd", note, "cc-note"));
      stats.append(box);
    };
    const matureTo = d.asOfYear - d.matureCohortYears;
    stat("Failure rate", pct(o?.failure_rate), o?.is_ranked ? `#${o.failure_rank} of ${this.rankedCount()} clusters` : "too few old companies");
    stat("Acquired", pct(o?.acquisition_rate), `of ${o?.mature_companies ?? 0} from ${matureTo} or earlier`);
    stat("Dead companies' median batch", o?.median_dead_batch_year ? String(Math.round(o.median_dead_batch_year)) : "n/a");
    stat("Funded in the last 3 years", String(o?.funded_last_3_years ?? 0));

    const spark = this.sparkline(id);

    const foot = el("div", undefined, "cc-foot");
    if (pinned) {
      const b = el("button", "Show all clusters", "link-btn");
      b.type = "button";
      b.addEventListener("click", this.onClear);
      foot.append(b);
    } else {
      foot.append(el("span", "Click the name to focus on this cluster.", "cc-hint"));
    }

    this.root.replaceChildren(head, el("p", cl.description, "cc-desc"), facts, bar, mix, stats, spark, foot);
    this.root.classList.toggle("pinned", pinned);
    this.root.hidden = false;
  }

  private rankedCount(): number {
    let n = 0;
    for (const o of this.data.outcomes.values()) if (o.is_ranked) n++;
    return n;
  }

  /** Companies per batch year, one hue; the last three full years carry the momentum. */
  private sparkline(id: number): HTMLElement {
    const d = this.data;
    const a = this.perYear.get(id) ?? new Int32Array(0);
    const wrap = el("figure", undefined, "cc-spark");
    const cap = el("figcaption", "Companies per batch year");
    const W = 280, H = 44, n = a.length;
    const max = Math.max(1, ...a);
    const bw = W / n;
    const s = svg("svg", { width: "100%", height: H, viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", "aria-hidden": "true" });
    const cl = d.clusterById.get(id);
    const recent = new Set(cl?.trend_years ?? []);
    a.forEach((v, k) => {
      if (!v) return;
      const h = Math.max(1.5, (v / max) * (H - 2));
      s.append(svg("rect", { x: k * bw + 0.5, y: H - h, width: Math.max(1, bw - 1.5), height: h, rx: 1,
        class: recent.has(d.firstYear + k) ? "recent" : "" }));
    });
    const axis = el("div", undefined, "cc-axis");
    axis.append(el("span", String(d.firstYear)), el("span", String(d.lastYear)));
    wrap.append(cap, s, axis);
    return wrap;
  }
}
