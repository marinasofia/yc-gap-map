// Canvas 2D scatter map: pan, zoom, filters, cluster focus with animated spokes, labels and gap layers.

import { ACCENT, DEAD, STATUS_COLORS, clusterColor, eraColor } from "./colors";
import type { Data, Gap, GapType } from "./data";

export type ColorMode = "status" | "year" | "cluster";

export interface MapState {
  colorMode: ColorMode;
  layers: Record<GapType, boolean>;
  /** Status indexes hidden by the legend filter. */
  hiddenStatus: Set<number>;
  /** Era indexes hidden by the legend filter. */
  hiddenEra: Set<number>;
  /** Batch years to show, picked in the cohort chart. Empty means all. */
  years: Set<number>;
  /** Sector index to show, picked in the sector table. Null means all. */
  sector: number | null;
  selectedGap: Gap | null;
  /** Cluster in the spotlight: its spokes stay drawn and other companies fade. */
  selectedCluster: number | null;
  selectedCompany: number | null;
  /** Time slider: only batches up to this index (into companies.batches) are shown. */
  maxBatch: number;
  /** While the time slider plays, the newest batch is drawn larger so it reads as arriving. */
  pulseBatch: number | null;
}

export interface MapHandlers {
  onHoverCompany(i: number | null, clientX: number, clientY: number): void;
  onHoverGap(gap: Gap | null, clientX: number, clientY: number): void;
  onHoverCluster(id: number | null): void;
  onClickCompany(i: number): void;
  onClickGap(gap: Gap): void;
  onClickCluster(id: number): void;
  onClickEmpty(): void;
  /** Called after every redraw; the page debounces it to keep the URL in sync with the view. */
  onViewChange?(): void;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface View {
  cx: number;
  cy: number;
  zoom: number;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type Hit =
  | { kind: "gap"; gap: Gap; box: Box }
  | { kind: "cluster"; id: number; box: Box };

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 40;
const FONT = "Inter, system-ui, -apple-system, Segoe UI, sans-serif";
const CLUSTER_FONT = `500 11px ${FONT}`;
const FOCUS_FONT = `600 12px ${FONT}`;
const PILL_FONT = `600 11.5px ${FONT}`;
const INK = "#1d1d1f";
const MUTED = "#6e6e73";
const SPOKE_MS = 560;
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** How many gaps of each type get a label at a zoom level. Gaps are listed best first. */
function gapLabelLimit(zoom: number): number {
  if (zoom < 1.8) return 5;
  if (zoom < 3) return 10;
  return Infinity;
}

export class GapMap {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private base = 1;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private extent = { x0: 0, y0: 0, w: 1, h: 1 };
  private view: View = { cx: 0, cy: 0, zoom: 1 };
  private colors: string[] = [];
  private graveClusters = new Set<number>();
  private highlight = new Set<number>();
  private members = new Map<number, number[]>();
  private gapRank = new Map<Gap, number>();
  private hoverCompany: number | null = null;
  private hoverGap: Gap | null = null;
  private hoverCluster: number | null = null;
  private externalCluster: number | null = null;
  private spokeCluster: number | null = null;
  private spokeStart = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; moved: boolean } | null = null;
  private pinch: { dist: number; zoom: number } | null = null;
  private frame = 0;
  private anim = 0;
  private hits: Hit[] = [];
  /** Companies passing the filters per cluster, counted on each draw. Empty clusters lose their label. */
  private shownPerCluster = new Map<number, number>();
  private bridgeHits: { gap: Gap; x: number; y: number; r: number }[] = [];

  constructor(
    private canvas: HTMLCanvasElement,
    private data: Data,
    private state: MapState,
    private handlers: MapHandlers,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas 2d is not available");
    this.ctx = ctx;
    for (const g of data.gaps) if (g.type === "graveyard") g.clusters.forEach((c) => this.graveClusters.add(c));
    const perType: Record<string, number> = {};
    for (const g of data.gaps) this.gapRank.set(g, (perType[g.type] = (perType[g.type] ?? -1) + 1));
    const cl = data.companies.cluster;
    for (let i = 0; i < cl.length; i++) {
      if (cl[i] < 0) continue;
      let m = this.members.get(cl[i]);
      if (!m) this.members.set(cl[i], (m = []));
      m.push(i);
    }
    this.computeExtent();
    this.recolor();
    this.resize();
    this.view = this.homeView();
    window.addEventListener("resize", () => this.resize());
    this.bindInput();
  }

  setState(next: Partial<MapState>): void {
    const modeChanged = next.colorMode !== undefined && next.colorMode !== this.state.colorMode;
    Object.assign(this.state, next);
    if (modeChanged) this.recolor();
    if ("selectedGap" in next) this.highlight = new Set(this.state.selectedGap?.nearest ?? []);
    if ("selectedCluster" in next) this.startSpokes();
    this.requestDraw();
  }

  /** Space covered by UI cards, so the map centers in what is left. */
  setInsets(insets: Insets): void {
    const first = this.insets.left === 0 && this.insets.top === 0;
    this.insets = insets;
    this.resize();
    if (first) this.view = this.homeView();
    this.requestDraw();
  }

  /** Highlight a cluster from outside the canvas, for example the cluster list. */
  setExternalCluster(id: number | null): void {
    if (id === this.externalCluster) return;
    this.externalCluster = id;
    this.startSpokes();
  }

  /** Ring one company from outside the canvas, for example a hovered list row. */
  previewCompany(i: number | null): void {
    if (i === this.hoverCompany) return;
    this.hoverCompany = i;
    this.requestDraw();
  }

  /** Where a cluster's center is on screen, or null if it is off screen. */
  clusterScreen(id: number): { x: number; y: number } | null {
    const cl = this.data.clusterById.get(id);
    if (!cl) return null;
    const x = this.sx(cl.x), y = this.sy(cl.y);
    return x < 0 || y < 0 || x > this.w || y > this.h ? null : { x, y };
  }

  /** The current view, for the shareable URL. */
  getView(): View {
    return { ...this.view };
  }

  /** Jump to a view without animation, for example from a shared URL. */
  setView(v: View): void {
    if (![v.cx, v.cy, v.zoom].every(Number.isFinite)) return;
    this.view = { cx: v.cx, cy: v.cy, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom)) };
    this.requestDraw();
  }

  get zoom(): number {
    return this.view.zoom;
  }

  /** Animate the view to a world point. */
  flyTo(x: number, y: number, zoom: number): void {
    const from = { ...this.view };
    const to = { cx: x, cy: y, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) };
    if (reducedMotion()) {
      this.view = to;
      this.requestDraw();
      return;
    }
    const t0 = performance.now();
    cancelAnimationFrame(this.anim);
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / 650);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      // Interpolate zoom in log space so it feels even.
      this.view = {
        cx: from.cx + (to.cx - from.cx) * e,
        cy: from.cy + (to.cy - from.cy) * e,
        zoom: Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * e),
      };
      this.draw();
      if (t < 1) this.anim = requestAnimationFrame(step);
    };
    this.anim = requestAnimationFrame(step);
  }

  /**
   * Fly so a cluster's companies fill the visible area. The box uses the 5th to 95th
   * percentile of positions, so a few far outliers do not shrink the view. reserveRight
   * keeps that many pixels on the right free for the cluster card.
   */
  fitCluster(id: number, reserveRight = 0): void {
    const m = this.members.get(id);
    if (!m?.length) return;
    const { x, y } = this.data.companies;
    const q = (vals: number[], p: number) => vals[Math.min(vals.length - 1, Math.max(0, Math.round(p * (vals.length - 1))))];
    const xs = m.map((i) => x[i]).sort((a, b) => a - b);
    const ys = m.map((i) => y[i]).sort((a, b) => a - b);
    const x0 = q(xs, 0.05), x1 = q(xs, 0.95), y0 = q(ys, 0.05), y1 = q(ys, 0.95);
    const aw = Math.max(200, this.availW() - reserveRight), ah = this.availH();
    const zoom = Math.min(8, Math.max(1, (Math.min(aw / Math.max(0.5, x1 - x0), ah / Math.max(0.5, y1 - y0)) * 0.75) / this.base));
    // Put the box center at the middle of the free area, not the middle of the screen.
    const targetX = this.insets.left + aw / 2;
    const cx = (x0 + x1) / 2 - (targetX - this.centerPx().x) / (this.base * zoom);
    this.flyTo(cx, (y0 + y1) / 2, zoom);
  }

  zoomBy(f: number): void {
    const { x, y } = this.centerPx();
    this.zoomAt(x, y, this.view.zoom * f);
  }

  resetView(): void {
    const h = this.homeView();
    this.flyTo(h.cx, h.cy, h.zoom);
  }

  // Geometry

  private computeExtent(): void {
    const { x, y } = this.data.companies;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < x.length; i++) {
      x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]);
      y0 = Math.min(y0, y[i]); y1 = Math.max(y1, y[i]);
    }
    this.extent = { x0, y0, w: x1 - x0, h: y1 - y0 };
  }

  private homeView(): View {
    return { cx: this.extent.x0 + this.extent.w / 2, cy: this.extent.y0 + this.extent.h / 2, zoom: 1 };
  }

  private availW(): number {
    return Math.max(200, this.w - this.insets.left - this.insets.right);
  }

  private availH(): number {
    return Math.max(200, this.h - this.insets.top - this.insets.bottom);
  }

  private centerPx(): { x: number; y: number } {
    return { x: this.insets.left + this.availW() / 2, y: this.insets.top + this.availH() / 2 };
  }

  private resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.base = Math.min(this.availW() / this.extent.w, this.availH() / this.extent.h) * 0.9;
    this.draw();
  }

  private get scale(): number {
    return this.base * this.view.zoom;
  }

  private sx(x: number): number {
    return this.centerPx().x + (x - this.view.cx) * this.scale;
  }

  private sy(y: number): number {
    return this.centerPx().y - (y - this.view.cy) * this.scale;
  }

  private worldAt(px: number, py: number): { x: number; y: number } {
    const c = this.centerPx();
    return { x: this.view.cx + (px - c.x) / this.scale, y: this.view.cy - (py - c.y) / this.scale };
  }

  private dotRadius(): number {
    // Smaller dots on phones, where the whole map fits in a few hundred pixels.
    const k = this.w < 720 ? 0.72 : 1;
    return Math.min(7, Math.max(1.8 * k, 1.8 * k * Math.pow(this.view.zoom, 0.55)));
  }

  // Colors and filters

  private recolor(): void {
    const c = this.data.companies;
    const n = c.name.length;
    if (this.state.colorMode === "cluster") {
      this.colors = Array.from({ length: n }, (_, i) => clusterColor(c.cluster[i]));
    } else if (this.state.colorMode === "status") {
      this.colors = Array.from({ length: n }, (_, i) => STATUS_COLORS[c.statuses[c.status[i]]] ?? DEAD);
    } else {
      this.colors = Array.from({ length: n }, (_, i) => eraColor(this.data.era[i]));
    }
  }

  /** A company passes every filter except the batch year one (the cohort chart uses this). */
  passesExceptYears(i: number): boolean {
    const c = this.data.companies;
    const s = this.state;
    return (
      c.batch[i] <= s.maxBatch &&
      !s.hiddenStatus.has(c.status[i]) &&
      !s.hiddenEra.has(this.data.era[i]) &&
      (s.sector === null || c.sector[i] === s.sector)
    );
  }

  /** A company passes every filter. */
  passes(i: number): boolean {
    return this.passesExceptYears(i) && (this.state.years.size === 0 || this.state.years.has(this.data.year[i]));
  }

  private colorOf(i: number): string {
    const c = this.data.companies;
    if (this.state.colorMode !== "status" && this.state.layers.graveyard && c.status[i] === this.data.inactive && this.graveClusters.has(c.cluster[i])) {
      return DEAD;
    }
    return this.colors[i];
  }

  /** The cluster whose spokes are drawn: hover on the map wins, then a hovered list row, then the selection. */
  private activeCluster(): number | null {
    if (this.hoverCluster !== null) return this.hoverCluster;
    if (this.externalCluster !== null) return this.externalCluster;
    return this.state.selectedCluster;
  }

  private startSpokes(): void {
    const id = this.activeCluster();
    if (id !== this.spokeCluster) {
      this.spokeCluster = id;
      this.spokeStart = performance.now();
      this.handlers.onHoverCluster(id);
    }
    this.requestDraw();
  }

  // Drawing

  requestDraw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  private draw(): void {
    const { ctx, w, h } = this;
    const c = this.data.companies;
    ctx.clearRect(0, 0, w, h);
    const r = this.dotRadius();
    const pad = 20;
    this.hits = [];
    this.bridgeHits = [];
    const active = this.activeCluster();
    const dimAll = this.state.selectedGap !== null;

    if (this.state.layers.bridge) this.drawBridges(active !== null);

    // Batch dots by color: one path per color is much faster than one per dot.
    const back = new Map<string, number[]>();
    const front = new Map<string, number[]>();
    const pulse = new Map<string, number[]>();
    this.shownPerCluster.clear();
    for (let i = 0; i < c.x.length; i++) {
      if (!this.passes(i)) continue;
      this.shownPerCluster.set(c.cluster[i], (this.shownPerCluster.get(c.cluster[i]) ?? 0) + 1);
      const px = this.sx(c.x[i]), py = this.sy(c.y[i]);
      if (px < -pad || py < -pad || px > w + pad || py > h + pad) continue;
      const target = active !== null && c.cluster[i] === active ? front : c.batch[i] === this.state.pulseBatch ? pulse : back;
      const col = this.colorOf(i);
      let b = target.get(col);
      if (!b) target.set(col, (b = []));
      b.push(px, py);
    }
    this.fillDots(back, r, active !== null ? 0.16 : dimAll ? 0.4 : 0.88);
    if (pulse.size) this.fillDots(pulse, r * 1.9, 1);

    let progress = 1;
    if (active !== null) {
      progress = reducedMotion() ? 1 : Math.min(1, (performance.now() - this.spokeStart) / SPOKE_MS);
      this.drawSpokes(active, progress);
      this.fillDots(front, r + 0.4, 0.95);
    }

    // Nearest companies of the selected gap.
    for (const i of this.highlight) {
      ctx.beginPath();
      ctx.arc(this.sx(c.x[i]), this.sy(c.y[i]), r + 2.5, 0, Math.PI * 2);
      ctx.fillStyle = this.colors[i];
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    for (const i of [this.state.selectedCompany, this.hoverCompany]) {
      if (i === null || !this.passes(i)) continue;
      ctx.beginPath();
      ctx.arc(this.sx(c.x[i]), this.sy(c.y[i]), r + 3, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    const placed: Box[] = [];
    if (active !== null) this.drawFocusLabel(active, placed);
    this.drawGapMarkers(placed, active !== null);
    this.drawClusterLabels(placed, active);

    if (progress < 1) this.requestDraw();
    this.handlers.onViewChange?.();
  }

  private fillDots(buckets: Map<string, number[]>, r: number, alpha: number): void {
    const { ctx } = this;
    ctx.globalAlpha = alpha;
    for (const [col, pts] of buckets) {
      ctx.fillStyle = col;
      ctx.beginPath();
      for (let k = 0; k < pts.length; k += 2) {
        ctx.moveTo(pts[k] + r, pts[k + 1]);
        ctx.arc(pts[k], pts[k + 1], r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** Thin lines from the cluster center to each of its companies, growing outward. */
  private drawSpokes(id: number, progress: number): void {
    const cl = this.data.clusterById.get(id);
    const m = this.members.get(id);
    if (!cl || !m) return;
    const { ctx } = this;
    const c = this.data.companies;
    const ox = this.sx(cl.x), oy = this.sy(cl.y);
    let maxD = 1;
    const pts: number[] = [];
    for (const i of m) {
      if (!this.passes(i)) continue;
      const px = this.sx(c.x[i]), py = this.sy(c.y[i]);
      const d = Math.hypot(px - ox, py - oy);
      maxD = Math.max(maxD, d);
      pts.push(px, py, d);
    }
    ctx.lineWidth = 0.75;
    ctx.strokeStyle = this.state.colorMode === "cluster" ? clusterColor(id) : "rgba(29, 29, 31, 0.28)";
    ctx.globalAlpha = this.state.colorMode === "cluster" ? 0.7 : 1;
    ctx.beginPath();
    for (let k = 0; k < pts.length; k += 3) {
      // Near companies first: each line starts after a delay set by its distance.
      const local = Math.min(1, Math.max(0, (progress - 0.45 * (pts[k + 2] / maxD)) / 0.55));
      if (local <= 0) continue;
      const e = 1 - Math.pow(1 - local, 3);
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + (pts[k] - ox) * e, oy + (pts[k + 1] - oy) * e);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    // Center marker.
    ctx.beginPath();
    ctx.arc(ox, oy, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
  }

  private glowRadius(): number {
    return Math.max(18, Math.min(70, 26 * Math.pow(this.view.zoom, 0.6)));
  }

  private drawBridges(quiet: boolean): void {
    const { ctx } = this;
    const R = this.glowRadius();
    for (const g of this.data.gaps) {
      if (g.type !== "bridge") continue;
      const x = this.sx(g.x), y = this.sy(g.y);
      const on = g === this.state.selectedGap || g === this.hoverGap;
      const a = quiet ? 0.12 : on ? 0.5 : 0.28;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, R);
      grad.addColorStop(0, `rgba(232, 85, 58, ${a})`);
      grad.addColorStop(0.55, `rgba(232, 85, 58, ${a * 0.4})`);
      grad.addColorStop(1, "rgba(232, 85, 58, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fill();
      this.bridgeHits.push({ gap: g, x, y, r: R * 0.6 });
    }
  }

  private drawGapMarkers(placed: Box[], quiet: boolean): void {
    const { ctx } = this;
    const limit = gapLabelLimit(this.view.zoom);
    const shown = this.data.gaps.filter((g) => {
      if (!this.state.layers[g.type]) return false;
      const x = this.sx(g.x), y = this.sy(g.y);
      return x > -300 && y > -40 && x < this.w + 40 && y < this.h + 40;
    });
    // Markers first, and they reserve their space, so no label is drawn over a marker.
    for (const g of shown) {
      const x = this.sx(g.x), y = this.sy(g.y);
      const on = g === this.state.selectedGap || g === this.hoverGap;
      ctx.globalAlpha = quiet && !on ? 0.35 : 1;
      if (g.type === "rfs") this.pin(x, y, on);
      else if (g.type === "graveyard") this.headstone(x, y, on);
      ctx.globalAlpha = 1;
      if (g.type === "bridge") continue;
      const markerBox = { x0: x - 7, y0: g.type === "rfs" ? y - 21 : y - 8, x1: x + 7, y1: y + 7 };
      placed.push(markerBox);
      this.hits.push({ kind: "gap", gap: g, box: markerBox });
    }
    // Selected and hovered labels first so they always win the space, then by rank.
    const order = [...shown].sort((a, b) => Number(this.isOn(b)) - Number(this.isOn(a)) || (this.gapRank.get(a) ?? 0) - (this.gapRank.get(b) ?? 0));
    for (const g of order) {
      const on = this.isOn(g);
      if (!on && (quiet || (this.gapRank.get(g) ?? 0) >= limit)) continue;
      const x = this.sx(g.x), y = this.sy(g.y);
      const ay = g.type === "rfs" ? y - 15 : y;
      const box = g.type === "bridge"
        ? this.pill(g.title, x, ay, g.type, on, placed, "center")
        : this.pill(g.title, x + 10, ay, g.type, on, placed, "left") ?? this.pill(g.title, x - 10, ay, g.type, on, placed, "right");
      if (box) this.hits.push({ kind: "gap", gap: g, box });
    }
  }

  private isOn(g: Gap): boolean {
    return g === this.state.selectedGap || g === this.hoverGap;
  }

  private pin(x: number, y: number, on: boolean): void {
    const { ctx } = this;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - 11);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y - 15, on ? 5.5 : 4.5, 0, Math.PI * 2);
    ctx.fillStyle = ACCENT;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
  }

  private headstone(x: number, y: number, on: boolean): void {
    const { ctx } = this;
    const s = on ? 1.2 : 1;
    ctx.fillStyle = "#5c5c61";
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 5 * s, y + 6 * s);
    ctx.lineTo(x - 5 * s, y - 2 * s);
    ctx.arc(x, y - 2 * s, 5 * s, Math.PI, 0);
    ctx.lineTo(x + 5 * s, y + 6 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  /** A gap label: white pill with a colored edge, or filled when selected. Skipped if it would overlap. */
  private pill(text: string, x: number, y: number, type: GapType, on: boolean, placed: Box[], align: "left" | "center" | "right"): Box | null {
    const { ctx } = this;
    ctx.font = PILL_FONT;
    const tw = ctx.measureText(text).width;
    const pw = tw + 16, ph = 22;
    const x0 = align === "left" ? x : align === "right" ? x - pw : x - pw / 2;
    const box = { x0, y0: y - ph / 2, x1: x0 + pw, y1: y + ph / 2 };
    // Only draw labels that fit fully on screen.
    if (!this.inView(box, 4)) return null;
    if (!on && overlaps(placed, box)) return null;
    placed.push(box);
    const edge = type === "graveyard" ? "#5c5c61" : ACCENT;
    ctx.beginPath();
    ctx.roundRect(box.x0, box.y0, pw, ph, ph / 2);
    ctx.fillStyle = on ? edge : "rgba(255, 255, 255, 0.96)";
    ctx.shadowColor = "rgba(0, 0, 0, 0.12)";
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 1;
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = edge;
    ctx.stroke();
    ctx.fillStyle = on ? "#fff" : INK;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, box.x0 + 8, y + 0.5);
    return box;
  }

  /** A label box lies fully inside the area not covered by the bars and the inspector. */
  private inView(b: Box, pad: number): boolean {
    const top = Math.max(0, this.insets.top - 8);
    return b.x0 >= pad && b.x1 <= this.w - this.insets.right + 8 - pad && b.y0 >= top + pad && b.y1 <= this.h - pad;
  }

  /** Quiet grey text with a white halo, skipped if it would overlap. */
  private text(text: string, x: number, y: number, placed: Box[]): Box | null {
    const { ctx } = this;
    const tw = ctx.measureText(text).width;
    const box = { x0: x - tw / 2 - 3, y0: y - 8, x1: x + tw / 2 + 3, y1: y + 8 };
    if (!this.inView(box, 2)) return null;
    if (overlaps(placed, box)) return null;
    placed.push(box);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = "rgba(250, 250, 248, 0.95)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = MUTED;
    ctx.fillText(text, x, y);
    return box;
  }

  private drawFocusLabel(id: number, placed: Box[]): void {
    const cl = this.data.clusterById.get(id);
    if (!cl) return;
    const { ctx } = this;
    ctx.font = FOCUS_FONT;
    const label = cl.name;
    const tw = ctx.measureText(label).width;
    const pw = tw + 20, ph = 26;
    // Same spot as the quiet label, so hovering or clicking the name never moves it.
    const x = this.sx(cl.x), y = this.sy(cl.y);
    const box = { x0: x - pw / 2, y0: y - ph / 2, x1: x + pw / 2, y1: y + ph / 2 };
    placed.push(box);
    ctx.beginPath();
    ctx.roundRect(box.x0, box.y0, pw, ph, 8);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x, y + 0.5);
    this.hits.push({ kind: "cluster", id, box });
  }

  private drawClusterLabels(placed: Box[], active: number | null): void {
    this.ctx.font = CLUSTER_FONT;
    // Bigger clusters claim space first; more names appear as you zoom in.
    const limit = Math.round(14 * Math.pow(this.view.zoom, 1.3));
    let shown = 0;
    for (const cl of this.data.clustersBySize) {
      if (shown >= limit) break;
      if (cl.id === active || !this.shownPerCluster.get(cl.id)) continue;
      const box = this.text(cl.name, this.sx(cl.x), this.sy(cl.y), placed);
      if (box) {
        shown++;
        this.hits.push({ kind: "cluster", id: cl.id, box });
      }
    }
  }

  // Input

  private hitTest(px: number, py: number): { gap?: Gap; company?: number; cluster?: number } {
    for (let k = this.hits.length - 1; k >= 0; k--) {
      const hit = this.hits[k];
      const b = hit.box;
      if (px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1) {
        return hit.kind === "gap" ? { gap: hit.gap } : { cluster: hit.id };
      }
    }
    const c = this.data.companies;
    const reach = Math.max(7, this.dotRadius() + 4);
    const near = 26;
    let best = -1, bestD = near * near;
    for (let i = 0; i < c.x.length; i++) {
      if (!this.passes(i)) continue;
      const dx = this.sx(c.x[i]) - px, dy = this.sy(c.y[i]) - py;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    for (const g of this.bridgeHits) {
      if (Math.hypot(px - g.x, py - g.y) <= g.r && (best < 0 || bestD > reach * reach)) return { gap: g.gap };
    }
    if (best < 0) return {};
    const cluster = c.cluster[best] >= 0 ? c.cluster[best] : undefined;
    return bestD <= reach * reach ? { company: best, cluster } : { cluster };
  }

  private zoomAt(px: number, py: number, zoom: number): void {
    const before = this.worldAt(px, py);
    this.view.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    const after = this.worldAt(px, py);
    this.view.cx += before.x - after.x;
    this.view.cy += before.y - after.y;
    this.requestDraw();
  }

  private bindInput(): void {
    const el = this.canvas;
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      cancelAnimationFrame(this.anim);
      const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018));
      this.zoomAt(e.offsetX, e.offsetY, this.view.zoom * k);
    }, { passive: false });

    el.addEventListener("pointerdown", (e) => {
      el.setPointerCapture(e.pointerId);
      cancelAnimationFrame(this.anim);
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (this.pointers.size === 1) this.dragStart = { x: e.offsetX, y: e.offsetY, moved: false };
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.view.zoom };
        if (this.dragStart) this.dragStart.moved = true;
      }
    });

    el.addEventListener("pointermove", (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) {
        if (e.pointerType === "mouse") this.hover(e);
        return;
      }
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (this.pointers.size === 2 && this.pinch) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, this.pinch.zoom * (d / this.pinch.dist));
        return;
      }
      if (this.dragStart && Math.hypot(e.offsetX - this.dragStart.x, e.offsetY - this.dragStart.y) > 4) this.dragStart.moved = true;
      if (this.dragStart?.moved) {
        this.view.cx -= (e.offsetX - prev.x) / this.scale;
        this.view.cy += (e.offsetY - prev.y) / this.scale;
        el.style.cursor = "grabbing";
        this.handlers.onHoverCompany(null, 0, 0);
        this.requestDraw();
      }
    });

    const end = (e: PointerEvent) => {
      const wasTap = this.pointers.size === 1 && this.dragStart && !this.dragStart.moved;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (this.pointers.size === 0) {
        el.style.cursor = "";
        if (wasTap && e.type === "pointerup") this.click(e);
        this.dragStart = null;
      }
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("pointerleave", () => {
      if (this.pointers.size) return;
      this.setHover(null, null, null);
      this.handlers.onHoverCompany(null, 0, 0);
      this.handlers.onHoverGap(null, 0, 0);
    });
    el.addEventListener("dblclick", (e) => this.zoomAt(e.offsetX, e.offsetY, this.view.zoom * 2));
  }

  private setHover(company: number | null, gap: Gap | null, cluster: number | null): void {
    if (company === this.hoverCompany && gap === this.hoverGap && cluster === this.hoverCluster) return;
    this.hoverCompany = company;
    this.hoverGap = gap;
    this.hoverCluster = cluster;
    this.startSpokes();
  }

  private hover(e: PointerEvent): void {
    const hit = this.hitTest(e.offsetX, e.offsetY);
    this.setHover(hit.company ?? null, hit.gap ?? null, hit.gap ? null : hit.cluster ?? null);
    this.canvas.style.cursor = hit.company !== undefined || hit.gap || hit.cluster !== undefined ? "pointer" : "";
    this.handlers.onHoverGap(hit.gap ?? null, e.clientX, e.clientY);
    this.handlers.onHoverCompany(hit.gap ? null : hit.company ?? null, e.clientX, e.clientY);
  }

  private click(e: PointerEvent): void {
    const hit = this.hitTest(e.offsetX, e.offsetY);
    if (hit.gap) this.handlers.onClickGap(hit.gap);
    else if (hit.company !== undefined) this.handlers.onClickCompany(hit.company); else if (hit.cluster !== undefined) this.handlers.onClickCluster(hit.cluster);
    else this.handlers.onClickEmpty();
  }
}

function overlaps(placed: Box[], b: Box): boolean {
  return placed.some((p) => p.x0 < b.x1 && b.x0 < p.x1 && p.y0 < b.y1 && b.y0 < p.y1);
}
