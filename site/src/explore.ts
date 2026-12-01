// Explorer, "ring of fire": every market on a target. The selected criterion ranks markets and
// the top of the ranking sits in the middle; wedges are regions of related markets. Clicking a
// market opens it, with its companies split into three groups by what happened to them.
// All data text goes in through textContent.

import "./explore.css";
import { byId, el, fmt, link, pct } from "./dom";

interface Companies {
  statuses: string[];
  batches: string[];
  batch_dates: string[];
  name: string[];
  slug: string[];
  cluster: number[];
  status: number[];
  batch: number[];
}
interface Market {
  id: number;
  name: string;
  size: number;
  batch_first: string;
  region: number;
  trend_counts: number[];
}
interface Region {
  id: number;
  name: string;
  markets: number[];
}
interface Outcome {
  cluster: number;
  mature_companies: number;
  failure_rate: number | null;
  acquisition_rate: number | null;
  is_ranked: boolean;
}
interface Metrics {
  kpis: { companies: number; as_of_year: number; mature_cohort_years: number; mature_failure_rate: number; active_share: number; exit_share: number };
  clusters: Outcome[];
}

type Status = "Active" | "Acquired" | "Public" | "Inactive";
type Group = "live" | "exit" | "dead";
const GROUP_OF: Record<Status, Group> = { Active: "live", Acquired: "exit", Public: "exit", Inactive: "dead" };
const GROUP_COLOR: Record<Group, string> = { live: "#1f6f50", exit: "#2f5f9e", dead: "#c2410c" };
const GROUP_LABEL: Record<Group, string> = { live: "still operating", exit: "acquired or public", dead: "shut down" };
const BG = "#fbfbf9";
const INK = "#141414";
const MUTED = "#86868b";
const UNRANKED = "#d9d5cd";
// Cool to hot, sampled from the ColorBrewer YlOrRd scale.
const HEAT = ["#fed976", "#feb24c", "#fd8d3c", "#fc4e2a", "#e31a1c", "#bd0026"];
const SANS = "'Helvetica Neue', Helvetica, Arial, sans-serif";

async function load<T>(file: string): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${file}`);
  if (!res.ok) throw new Error(`could not load ${file}: ${res.status}`);
  return (await res.json()) as T;
}

function wilson(p: number, n: number): [number, number] {
  const z = 1.96;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(",")})`;
}
/** Heat colour for a ring radius in [0, 1]: hottest at the centre. */
function heat(r: number): string {
  const t = Math.max(0, Math.min(1, 1 - r / 0.95)) * (HEAT.length - 1);
  const i = Math.min(HEAT.length - 2, Math.floor(t));
  return mix(HEAT[i], HEAT[i + 1], t - i);
}

async function main(): Promise<void> {
  const [c, markets, regions, metrics] = await Promise.all([
    load<Companies>("companies.json"),
    load<Market[]>("clusters.json"),
    load<Region[]>("regions.json"),
    load<Metrics>("metrics.json"),
  ]);
  const K = metrics.kpis;
  const YC = K.mature_failure_rate;
  const matureTo = K.as_of_year - K.mature_cohort_years;
  const outcome = new Map(metrics.clusters.map((o) => [o.cluster, o]));
  const market = new Map(markets.map((m) => [m.id, m]));
  const year = c.batch.map((b) => Number(c.batch_dates[b].slice(0, 4)));
  const statusOf = (i: number) => c.statuses[c.status[i]] as Status;
  const members = new Map<number, number[]>();
  c.cluster.forEach((k, i) => {
    if (k < 0) return;
    if (!members.has(k)) members.set(k, []);
    members.get(k)!.push(i);
  });
  const perYear = new Map<number, number>();
  year.forEach((y) => perYear.set(y, (perYear.get(y) ?? 0) + 1));
  const yearOf = (batch: string) => {
    const i = c.batches.indexOf(batch);
    return i >= 0 ? c.batch_dates[i].slice(0, 4) : batch;
  };

  // ---- criteria: each returns a value (higher = hotter) or null when it cannot be judged
  const shareGrowth = (id: number): number | null => {
    const idx = members.get(id) ?? [];
    if (idx.length < 30) return null;
    const a = idx.filter((i) => year[i] === 2024).length / (perYear.get(2024) ?? 1);
    const b = idx.filter((i) => year[i] === 2026).length / (perYear.get(2026) ?? 1);
    return a > 0 ? b / a : null;
  };
  const ranked = (id: number) => outcome.get(id)?.is_ranked ?? false;
  const MODES = {
    active: {
      label: "Most active",
      blurb: "Most new YC companies in 2024 to 2026. The busiest markets sit in the middle.",
      value: (id: number): number | null => market.get(id)!.trend_counts.reduce((s, v) => s + v, 0),
      show: (v: number) => `${fmt(v)} new companies, 2024 to 2026`,
    },
    growing: {
      label: "Fastest growing",
      blurb: "Biggest rise in share of each new YC batch from 2024 to 2026, for markets with 30 or more companies.",
      value: shareGrowth,
      show: (v: number) => `${v.toFixed(1)}x its 2024 share of new companies`,
    },
    shutdowns: {
      label: "Most shut downs",
      blurb: `Highest share of companies from ${matureTo} or earlier that have shut down. Young markets sit on the grey rim.`,
      value: (id: number): number | null => (ranked(id) ? outcome.get(id)!.failure_rate : null),
      show: (v: number) => `${pct(v)} shut down`,
    },
    acquired: {
      label: "Most acquired",
      blurb: `Highest share of companies from ${matureTo} or earlier that were acquired.`,
      value: (id: number): number | null => (ranked(id) ? outcome.get(id)!.acquisition_rate : null),
      show: (v: number) => `${pct(v)} acquired`,
    },
    lasting: {
      label: "Longest lasting",
      blurb: `Lowest share of companies from ${matureTo} or earlier that have shut down.`,
      value: (id: number): number | null => {
        const f = outcome.get(id)?.failure_rate;
        return ranked(id) && f !== null && f !== undefined ? 1 - f : null;
      },
      show: (v: number) => `${pct(v)} still going or exited`,
    },
  };
  type Mode = keyof typeof MODES;
  const modeKeys = Object.keys(MODES) as Mode[];

  // ---- ring layout in unit space: wedge per region, radius by rank
  interface Spot {
    x: number;
    y: number;
    r: number;
    rank: number | null;
    value: number | null;
  }
  const wedges: { reg: Region; a0: number; a1: number }[] = [];
  {
    let a0 = Math.PI / 2;
    for (const reg of regions) {
      const span = (2 * Math.PI * reg.markets.length) / markets.length;
      wedges.push({ reg, a0, a1: a0 + span });
      a0 += span;
    }
  }
  function layout(m: Mode): Map<number, Spot> {
    const val = new Map(markets.map((k) => [k.id, MODES[m].value(k.id)]));
    const order = markets.filter((k) => val.get(k.id) !== null).sort((a, b) => val.get(b.id)! - val.get(a.id)!);
    const rank = new Map(order.map((k, i) => [k.id, i]));
    const n = Math.max(1, order.length - 1);
    const out = new Map<number, Spot>();
    for (const w of wedges) {
      // Fixed spacing inside the wedge, by size, so a market keeps its angle across criteria.
      const ms = w.reg.markets.map((id) => market.get(id)!).sort((a, b) => b.size - a.size);
      ms.forEach((k, j) => {
        const ang = w.a0 + (w.a1 - w.a0) * (0.08 + 0.84 * ((j * 0.618034) % 1));
        const rk = rank.get(k.id);
        const r = rk === undefined ? 1.04 : 0.12 + 0.78 * Math.pow(rk / n, 0.85);
        out.set(k.id, { x: r * Math.cos(ang), y: r * Math.sin(ang), r, rank: rk ?? null, value: val.get(k.id) ?? null });
      });
    }
    return out;
  }

  // ---- state
  const params = new URL(location.href).searchParams;
  let mode: Mode = modeKeys.includes(params.get("view") as Mode) ? (params.get("view") as Mode) : "active";
  let spots = layout(mode);
  const shown = new Map([...spots].map(([k, v]) => [k, { ...v }])); // animated positions
  let hover: number | null = null;
  let open: number | null = null; // market opened in the detail view
  let openT = 0; // 0 ring, 1 detail (animated)
  let hoverCompany: number | null = null;

  // ---- canvas
  const canvas = byId<HTMLCanvasElement>("map");
  const stage = byId<HTMLDivElement>("stage");
  const ctx = canvas.getContext("2d")!;
  let W = 0, H = 0, dpr = 1, S = 1, CX = 0, CY = 0;
  function resize(): void {
    const r = stage.getBoundingClientRect();
    W = r.width;
    H = r.height;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    const top = 64; // room for the toggles
    S = Math.min(W / (W < 640 ? 3.4 : 2.9), (H - top) / 2.45);
    CX = W / 2;
    CY = top + (H - top) / 2;
  }
  const px = (s: { x: number }) => CX + s.x * S;
  const py = (s: { y: number }) => CY - s.y * S;
  const maxSize = Math.max(...markets.map((m) => m.size));
  const rad = (m: Market) => Math.max(3.5, Math.sqrt(m.size / maxSize) * S * 0.085);

  // ---- detail layout: the open market's companies in three groups
  interface Dot {
    i: number;
    x: number;
    y: number;
    g: Group;
  }
  let dots: Dot[] = [];
  const groupInfo: { g: Group; x: number; y: number; n: number; rr: number }[] = [];
  function detailLayout(id: number): void {
    const idx = [...(members.get(id) ?? [])].sort((a, b) => c.batch[b] - c.batch[a]);
    const groups: Group[] = ["live", "exit", "dead"];
    const by = new Map(groups.map((g) => [g, idx.filter((i) => GROUP_OF[statusOf(i)] === g)]));
    const biggest = Math.max(...groups.map((g) => by.get(g)!.length), 1);
    const maxR = Math.min(W * 0.13, H * 0.25);
    const step = Math.min(13, maxR / Math.sqrt(biggest + 0.5));
    dots = [];
    groupInfo.length = 0;
    groups.forEach((g, k) => {
      const gx = W * (0.2 + 0.3 * k);
      const gy = H * 0.56;
      const list = by.get(g)!;
      list.forEach((i, j) => {
        const r = step * Math.sqrt(j + 0.5);
        const t = j * 2.399963; // golden angle: newest at the centre, older outward
        dots.push({ i, x: gx + r * Math.cos(t), y: gy + r * Math.sin(t), g });
      });
      groupInfo.push({ g, x: gx, y: gy, n: list.length, rr: step * Math.sqrt(list.length + 0.5) });
    });
  }

  // ---- drawing
  function draw(): void {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
    if (openT < 0.99) drawRing(1 - openT);
    if (open !== null && openT > 0.01) drawDetail(openT);
  }

  function drawRing(alpha: number): void {
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(CX, CY, 0, CX, CY, S);
    g.addColorStop(0, "rgba(227,26,28,0.30)");
    g.addColorStop(0.35, "rgba(253,141,60,0.22)");
    g.addColorStop(0.7, "rgba(254,217,118,0.16)");
    g.addColorStop(1, "rgba(254,217,118,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(CX, CY, S, 0, 7);
    ctx.fill();
    ctx.strokeStyle = "rgba(134,134,139,0.45)";
    ctx.lineWidth = 0.7;
    ctx.setLineDash([2, 4]);
    for (const r of [0.33, 0.62, 0.95]) {
      ctx.beginPath();
      ctx.arc(CX, CY, r * S, 0, 7);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(134,134,139,0.28)";
    for (const w of wedges) {
      ctx.beginPath();
      ctx.moveTo(CX + 0.1 * S * Math.cos(w.a0), CY - 0.1 * S * Math.sin(w.a0));
      ctx.lineTo(CX + 1.12 * S * Math.cos(w.a0), CY - 1.12 * S * Math.sin(w.a0));
      ctx.stroke();
    }
    const narrow = W < 640;
    ctx.font = `600 ${narrow ? 9 : 11}px ${SANS}`;
    ctx.fillStyle = MUTED;
    ctx.textBaseline = "middle";
    for (const w of wedges) {
      const am = (w.a0 + w.a1) / 2;
      const cos = Math.cos(am);
      ctx.textAlign = cos > 0.2 ? "left" : cos < -0.2 ? "right" : "center";
      // On a phone, the first part of the name only ("Finance", "Biotech").
      const name = narrow ? w.reg.name.split(/,| and /)[0] : w.reg.name;
      ctx.fillText(name.toUpperCase(), CX + 1.15 * S * cos, CY - 1.12 * S * Math.sin(am));
    }
    ctx.textAlign = "center";
    const order = [...markets].sort((a, b) => shown.get(b.id)!.r - shown.get(a.id)!.r);
    for (const m of order) {
      const s = shown.get(m.id)!;
      const on = hover === m.id;
      ctx.fillStyle = s.rank === null ? UNRANKED : heat(s.r);
      ctx.strokeStyle = on ? INK : BG;
      ctx.lineWidth = on ? 2 : 1.4;
      ctx.beginPath();
      ctx.arc(px(s), py(s), rad(m) * (on ? 1.12 : 1), 0, 7);
      ctx.fill();
      ctx.stroke();
    }
    // Numbered badges on the top six, matching the list in the panel.
    ctx.font = `700 10.5px ${SANS}`;
    for (const m of markets) {
      const s = shown.get(m.id)!;
      if (s.rank === null || s.rank > 5) continue;
      ctx.fillStyle = INK;
      ctx.strokeStyle = BG;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px(s), py(s), 8.5, 0, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.fillText(String(s.rank + 1), px(s), py(s) + 0.5);
    }
    if (hover !== null) {
      const m = market.get(hover)!;
      const s = shown.get(hover)!;
      ctx.font = `600 13px ${SANS}`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = BG;
      ctx.fillStyle = INK;
      const y = py(s) - rad(m) - 12;
      ctx.strokeText(m.name, px(s), y);
      ctx.fillText(m.name, px(s), y);
    }
    ctx.globalAlpha = 1;
  }

  function drawDetail(e: number): void {
    const m = market.get(open!)!;
    const s = shown.get(open!)!;
    const fx = px(s), fy = py(s);
    const hubX = W / 2, hubY = Math.max(110, H * 0.17);
    ctx.lineWidth = 0.6;
    for (const d of dots) {
      ctx.strokeStyle = GROUP_COLOR[d.g];
      ctx.globalAlpha = 0.07 * e; // very faint: they connect without crowding
      ctx.beginPath();
      ctx.moveTo(hubX, hubY);
      ctx.lineTo(fx + (d.x - fx) * e, fy + (d.y - fy) * e);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const d of dots) {
      ctx.fillStyle = GROUP_COLOR[d.g];
      ctx.strokeStyle = BG;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(fx + (d.x - fx) * e, fy + (d.y - fy) * e, d.i === hoverCompany ? 7 : 4.6, 0, 7);
      ctx.fill();
      ctx.stroke();
    }
    ctx.globalAlpha = e;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(hubX, hubY, 4, 0, 7);
    ctx.fill();
    ctx.font = `600 16px ${SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(m.name, hubX, hubY - 10);
    for (const gi of groupInfo) {
      ctx.textBaseline = "top";
      ctx.font = "400 30px Charter, Georgia, serif";
      ctx.fillStyle = GROUP_COLOR[gi.g];
      ctx.fillText(fmt(gi.n), gi.x, gi.y + gi.rr + 14);
      ctx.font = `400 13px ${SANS}`;
      ctx.fillStyle = "#3a3a3a";
      ctx.fillText(GROUP_LABEL[gi.g], gi.x, gi.y + gi.rr + 50);
    }
    ctx.globalAlpha = 1;
  }

  // ---- animation
  let anim = 0;
  function animate(ms: number, step: (e: number) => void, done?: () => void): void {
    const id = ++anim;
    const t0 = performance.now();
    const tick = (now: number) => {
      if (id !== anim) return;
      const u = Math.min(1, (now - t0) / ms);
      step(1 - Math.pow(1 - u, 3));
      draw();
      if (u < 1) requestAnimationFrame(tick);
      else done?.();
    };
    requestAnimationFrame(tick);
  }
  function setMode(next: Mode): void {
    if (next === mode && open === null) return;
    if (open !== null) closeNow();
    mode = next;
    const from = new Map([...shown].map(([k, v]) => [k, { ...v }]));
    spots = layout(mode);
    animate(650, (e) => {
      for (const [k, to] of spots) {
        const f = from.get(k)!;
        shown.set(k, { x: f.x + (to.x - f.x) * e, y: f.y + (to.y - f.y) * e, r: f.r + (to.r - f.r) * e, rank: to.rank, value: to.value });
      }
    });
    renderToggles();
    renderPanel();
    writeUrl();
  }
  const back = byId<HTMLButtonElement>("back");
  function openMarket(id: number, company: number | null = null): void {
    open = id;
    hover = null;
    hoverCompany = company;
    detailLayout(id);
    animate(700, (e) => (openT = e));
    back.hidden = false;
    renderPanel();
    writeUrl();
  }
  function closeNow(): void {
    open = null;
    openT = 0;
    hoverCompany = null;
    back.hidden = true;
    showTip(null);
  }
  function closeMarket(): void {
    if (open === null) return;
    hoverCompany = null;
    showTip(null);
    back.hidden = true;
    animate(
      500,
      (e) => (openT = 1 - e),
      () => {
        open = null;
        renderPanel();
        writeUrl();
        draw();
      },
    );
  }

  // ---- toggles
  const toggleBox = byId<HTMLDivElement>("toggles");
  function renderToggles(): void {
    toggleBox.replaceChildren(
      ...modeKeys.map((k) => {
        const b = el("button", MODES[k].label, "x-toggle");
        b.type = "button";
        b.setAttribute("aria-pressed", String(k === mode));
        b.addEventListener("click", () => setMode(k));
        return b;
      }),
    );
  }

  // ---- panel
  const panel = byId<HTMLElement>("panel");
  function counts(idx: number[]): [Group, number][] {
    return (["live", "exit", "dead"] as Group[]).map((g) => [g, idx.filter((i) => GROUP_OF[statusOf(i)] === g).length]);
  }
  function stack(parts: [Group, number][], total: number): HTMLElement {
    const bar = el("div", undefined, "x-stack");
    for (const [g, v] of parts) {
      const seg = el("span");
      seg.style.width = `${(v / Math.max(1, total)) * 100}%`;
      seg.style.background = GROUP_COLOR[g];
      bar.append(seg);
    }
    return bar;
  }
  function countRows(parts: [Group, number][]): HTMLElement {
    const box = el("div", undefined, "x-counts");
    for (const [g, v] of parts) {
      const row = el("div", undefined, "x-count");
      const n = el("span", fmt(v), "x-count-n");
      n.style.color = GROUP_COLOR[g];
      row.append(n, el("span", GROUP_LABEL[g]));
      box.append(row);
    }
    return box;
  }
  function shutdownBlock(id: number): Node[] {
    const o = outcome.get(id);
    if (!o || !o.is_ranked || o.failure_rate === null) {
      return [el("p", `Too new to judge shut-downs: only ${o?.mature_companies ?? 0} of its companies are from ${matureTo} or earlier.`, "x-fine")];
    }
    const p = o.failure_rate;
    const [lo, hi] = wilson(p, o.mature_companies);
    const verdict = lo > YC ? `${(p / YC).toFixed(1)} times the YC average of ${pct(YC)}` : hi < YC ? `well below the YC average of ${pct(YC)}` : `close to the YC average of ${pct(YC)}`;
    const big = el("div", undefined, "x-big");
    const n = el("span", pct(p), "x-big-n");
    n.style.color = lo > YC ? GROUP_COLOR.dead : hi < YC ? GROUP_COLOR.live : INK;
    big.append(n, el("p", `of its companies from ${matureTo} or earlier have shut down`), el("p", verdict, "x-muted"));
    return [big, el("p", `95% confidence interval ${pct(lo)} to ${pct(hi)}, based on ${o.mature_companies} companies.`, "x-fine")];
  }
  function head(m: Market, n: number): HTMLElement {
    const h = el("div", undefined, "x-head");
    h.append(el("h2", m.name), el("p", `${fmt(n)} companies since ${yearOf(m.batch_first)}`, "x-muted"));
    return h;
  }

  function renderPanel(): void {
    if (open !== null) return renderOpen(open);
    if (hover !== null) return renderHover(hover);
    const M = MODES[mode];
    const h = el("div", undefined, "x-head");
    h.append(el("h2", M.label), el("p", M.blurb, "x-muted"));
    const list = el("ol", undefined, "x-rank");
    const top = markets
      .filter((m) => spots.get(m.id)!.rank !== null)
      .sort((a, b) => spots.get(a.id)!.rank! - spots.get(b.id)!.rank!)
      .slice(0, 6);
    for (const m of top) {
      const s = spots.get(m.id)!;
      const b = el("button", undefined, "x-rank-item");
      b.type = "button";
      const text = el("span", undefined, "x-rank-text");
      text.append(el("span", m.name, "x-rank-name"), el("span", M.show(s.value!), "x-rank-v"));
      b.append(el("span", String(s.rank! + 1), "x-rank-n"), text);
      b.addEventListener("click", () => openMarket(m.id));
      b.addEventListener("mouseenter", () => {
        hover = m.id;
        draw();
      });
      b.addEventListener("mouseleave", () => {
        hover = null;
        draw();
      });
      const li = el("li");
      li.append(b);
      list.append(li);
    }
    const nodes: Node[] = [h, list, el("p", "Each circle is a market, sized by its companies. Wedges are regions of related markets. Distance from the centre is the rank; the angle inside a wedge only spaces circles apart.", "x-hint")];
    const unranked = markets.filter((m) => spots.get(m.id)!.rank === null).length;
    if (unranked) nodes.push(el("p", `${unranked} markets cannot be ranked on this criterion and sit on the grey rim.`, "x-fine"));
    panel.replaceChildren(...nodes);
  }

  function renderHover(id: number): void {
    const m = market.get(id)!;
    const s = spots.get(id)!;
    const idx = members.get(id) ?? [];
    const label = MODES[mode].label.toLowerCase();
    const rankLine = s.rank === null ? `Not ranked on ${label}` : `#${s.rank + 1} on ${label}: ${MODES[mode].show(s.value!)}`;
    const parts = counts(idx);
    panel.replaceChildren(head(m, idx.length), el("p", rankLine, "x-rankline"), ...shutdownBlock(id), el("h3", "Where all of them are today"), stack(parts, idx.length), countRows(parts), el("p", "Click to open this market.", "x-hint"));
  }

  function renderOpen(id: number): void {
    const m = market.get(id)!;
    const idx = members.get(id) ?? [];
    const parts = counts(idx);
    const list = el("ol", undefined, "x-list");
    for (const i of [...idx].sort((a, b) => c.batch[b] - c.batch[a])) {
      const li = el("li");
      const dot = el("span", undefined, "x-dot");
      dot.style.background = GROUP_COLOR[GROUP_OF[statusOf(i)]];
      li.append(dot, link(`https://www.ycombinator.com/companies/${encodeURIComponent(c.slug[i])}`, c.name[i]), el("span", c.batches[c.batch[i]], "x-batch"));
      li.addEventListener("mouseenter", () => {
        hoverCompany = i;
        draw();
      });
      li.addEventListener("mouseleave", () => {
        hoverCompany = null;
        draw();
      });
      list.append(li);
    }
    panel.replaceChildren(head(m, idx.length), ...shutdownBlock(id), el("h3", "Where all of them are today"), stack(parts, idx.length), countRows(parts), el("h3", "Companies, newest first"), list);
  }

  // ---- tooltip
  const tip = byId<HTMLDivElement>("tip");
  function showTip(i: number | null, x = 0, y = 0): void {
    if (i === null) {
      tip.hidden = true;
      return;
    }
    const g = GROUP_OF[statusOf(i)];
    const line = el("span", `${c.batches[c.batch[i]]}  ·  ${GROUP_LABEL[g]}`);
    line.style.color = GROUP_COLOR[g];
    tip.replaceChildren(el("strong", c.name[i]), line);
    tip.hidden = false;
    tip.style.left = `${Math.min(x + 14, W - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.max(8, y - tip.offsetHeight - 10)}px`;
  }

  // ---- hit testing
  function marketAt(x: number, y: number): number | null {
    let best: number | null = null, bd = Infinity;
    for (const m of markets) {
      const s = shown.get(m.id)!;
      const d = Math.hypot(px(s) - x, py(s) - y);
      if (d <= Math.max(rad(m), 9) && d < bd) {
        best = m.id;
        bd = d;
      }
    }
    return best;
  }
  function dotAt(x: number, y: number): number | null {
    let best: number | null = null, bd = 9;
    for (const d of dots) {
      const dd = Math.hypot(d.x - x, d.y - y);
      if (dd < bd) {
        best = d.i;
        bd = dd;
      }
    }
    return best;
  }

  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (open !== null) {
      const i = dotAt(x, y);
      if (i !== hoverCompany) {
        hoverCompany = i;
        draw();
      }
      showTip(i, x, y);
      canvas.style.cursor = i !== null ? "pointer" : "default";
      return;
    }
    const m = marketAt(x, y);
    canvas.style.cursor = m !== null ? "pointer" : "default";
    if (m !== hover) {
      hover = m;
      draw();
      renderPanel();
    }
  });
  canvas.addEventListener("pointerleave", () => {
    showTip(null);
    if (open === null && hover !== null) {
      hover = null;
      draw();
      renderPanel();
    }
  });
  canvas.addEventListener("click", (e) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (open !== null) {
      const i = dotAt(x, y);
      if (i !== null) window.open(`https://www.ycombinator.com/companies/${encodeURIComponent(c.slug[i])}`, "_blank", "noopener,noreferrer");
      return;
    }
    const m = marketAt(x, y);
    if (m !== null) openMarket(m);
  });
  back.addEventListener("click", () => closeMarket());
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMarket();
    if (e.key === "/" && document.activeElement !== search) {
      e.preventDefault();
      search.focus();
    }
  });

  // ---- search
  const search = byId<HTMLInputElement>("search");
  const results = byId<HTMLUListElement>("results");
  type Hit = { kind: "market"; id: number } | { kind: "company"; i: number };
  let hits: Hit[] = [];
  function renderResults(): void {
    const q = search.value.trim().toLowerCase();
    if (q.length < 2) {
      results.hidden = true;
      search.setAttribute("aria-expanded", "false");
      return;
    }
    const ms: Hit[] = markets.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 4).map((m) => ({ kind: "market", id: m.id }));
    const cs: Hit[] = [];
    for (let i = 0; i < c.name.length && cs.length < 6; i++) if (c.cluster[i] >= 0 && c.name[i].toLowerCase().includes(q)) cs.push({ kind: "company", i });
    hits = [...ms, ...cs];
    results.replaceChildren(
      ...hits.map((h) => {
        const li = el("li");
        li.setAttribute("role", "option");
        if (h.kind === "market") li.append(el("strong", market.get(h.id)!.name), el("span", "market", "x-kind"));
        else li.append(el("strong", c.name[h.i]), el("span", market.get(c.cluster[h.i])?.name ?? "", "x-kind"));
        li.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          choose(h);
        });
        return li;
      }),
    );
    if (!hits.length) results.replaceChildren(el("li", "No matches", "x-none"));
    results.hidden = false;
    search.setAttribute("aria-expanded", "true");
  }
  function choose(h: Hit): void {
    results.hidden = true;
    search.value = "";
    if (h.kind === "market") openMarket(h.id);
    else openMarket(c.cluster[h.i], h.i);
  }
  search.addEventListener("input", renderResults);
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && hits.length) choose(hits[0]);
    if (e.key === "Escape") {
      search.value = "";
      results.hidden = true;
    }
  });
  search.addEventListener("blur", () => (results.hidden = true));

  // ---- shareable state: ?view=<criterion>&market=<name>
  function writeUrl(): void {
    const u = new URL(location.href);
    u.searchParams.set("view", mode);
    if (open === null) u.searchParams.delete("market");
    else u.searchParams.set("market", market.get(open)!.name);
    history.replaceState(null, "", u);
  }

  byId("foot").replaceChildren(
    document.createTextNode(`Shut-down and acquisition rates use companies from ${matureTo} or earlier. Data: `),
    link("https://github.com/yc-oss/api", "yc-oss"),
    document.createTextNode(" from YC's public directory. Market names are machine drafted. Independent project, not affiliated with Y Combinator."),
  );

  new ResizeObserver(() => {
    resize();
    if (open !== null) detailLayout(open);
    draw();
  }).observe(stage);
  resize();
  renderToggles();
  renderPanel();
  draw();
  const start = markets.find((m) => m.name === params.get("market"));
  if (start) openMarket(start.id);
}

main().catch((err) => {
  console.error(err);
  byId("panel").textContent = "Could not load the data.";
});
