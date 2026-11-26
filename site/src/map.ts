// Canvas 2D scatter map with pan, zoom, hover, labels, and the three gap layers.

import { ACCENT, DEAD, STATUS_COLORS, clusterColor, yearColor } from "./colors";
import type { Data, Gap, GapType } from "./data";

export type ColorMode = "cluster" | "status" | "year";

export interface MapState {
  colorMode: ColorMode;
  layers: Record<GapType, boolean>;
  onlyDead: boolean;
  selectedGap: Gap | null;
}

export interface MapHandlers {
  onHoverCompany(i: number | null, clientX: number, clientY: number): void;
  onHoverGap(gap: Gap | null, clientX: number, clientY: number): void;
  onClickCompany(i: number, pointerType: string, clientX: number, clientY: number): void;
  onClickGap(gap: Gap): void;
  onClickEmpty(): void;
}

interface View {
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

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 40;
const LABEL_FONT = "600 11.5px Inter, system-ui, -apple-system, Segoe UI, sans-serif";
const GAP_FONT = "600 12px Inter, system-ui, -apple-system, Segoe UI, sans-serif";

export class GapMap {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private base = 1;
  private home: View = { cx: 0, cy: 0, zoom: 1 };
  private view: View = { cx: 0, cy: 0, zoom: 1 };
  private colors: string[] = [];
  private graveClusters = new Set<number>();
  private highlight = new Set<number>();
  private hoverCompany: number | null = null;
  private hoverGap: Gap | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; moved: boolean } | null = null;
  private pinch: { dist: number; zoom: number } | null = null;
  private frame = 0;
  private anim = 0;
  private gapHits: { gap: Gap; x: number; y: number; r: number }[] = [];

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
    this.computeHome();
    this.view = { ...this.home };
    this.recolor();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.bindInput();
  }

  setState(next: Partial<MapState>): void {
    const modeChanged = next.colorMode !== undefined && next.colorMode !== this.state.colorMode;
    Object.assign(this.state, next);
    if (modeChanged) this.recolor();
    if ("selectedGap" in next) this.highlight = new Set(this.state.selectedGap?.nearest ?? []);
    this.requestDraw();
  }

  /** Animate the view to a world point. */
  flyTo(x: number, y: number, zoom: number): void {
    const from = { ...this.view };
    const to = { cx: x, cy: y, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) };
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

  get zoom(): number {
    return this.view.zoom;
  }

  // Geometry

  private computeHome(): void {
    const { x, y } = this.data.companies;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < x.length; i++) {
      x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]);
      y0 = Math.min(y0, y[i]); y1 = Math.max(y1, y[i]);
    }
    this.home = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, zoom: 1 };
    this.extent = { w: x1 - x0, h: y1 - y0 };
  }

  private extent = { w: 1, h: 1 };

  private resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.base = Math.min(this.w / this.extent.w, this.h / this.extent.h) * 0.86;
    this.draw();
  }

  private get scale(): number {
    return this.base * this.view.zoom;
  }

  private sx(x: number): number {
    return this.w / 2 + (x - this.view.cx) * this.scale;
  }

  private sy(y: number): number {
    return this.h / 2 - (y - this.view.cy) * this.scale;
  }

  private worldAt(px: number, py: number): { x: number; y: number } {
    return { x: this.view.cx + (px - this.w / 2) / this.scale, y: this.view.cy - (py - this.h / 2) / this.scale };
  }

  private dotRadius(): number {
    return Math.min(7, Math.max(1.7, 1.7 * Math.pow(this.view.zoom, 0.55)));
  }

  // Colors

  private recolor(): void {
    const c = this.data.companies;
    const n = c.name.length;
    if (this.state.colorMode === "cluster") {
      this.colors = Array.from({ length: n }, (_, i) => clusterColor(c.cluster[i]));
    } else if (this.state.colorMode === "status") {
      this.colors = Array.from({ length: n }, (_, i) => STATUS_COLORS[c.statuses[c.status[i]]] ?? DEAD);
    } else {
      let lo = Infinity, hi = -Infinity;
      for (const y of this.data.year) { lo = Math.min(lo, y); hi = Math.max(hi, y); }
      this.colors = Array.from({ length: n }, (_, i) => yearColor((this.data.year[i] - lo) / Math.max(1, hi - lo)));
    }
  }

  private visible(i: number): boolean {
    return !this.state.onlyDead || this.data.companies.status[i] === this.data.inactive;
  }

  private colorOf(i: number): string {
    const c = this.data.companies;
    if (this.state.layers.graveyard && c.status[i] === this.data.inactive && this.graveClusters.has(c.cluster[i])) return DEAD;
    return this.colors[i];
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
    this.gapHits = [];

    if (this.state.layers.bridge) this.drawBridges();

    // Batch dots by color: one path per color is much faster than one per dot.
    const buckets = new Map<string, number[]>();
    for (let i = 0; i < c.x.length; i++) {
      if (!this.visible(i)) continue;
      const px = this.sx(c.x[i]), py = this.sy(c.y[i]);
      if (px < -pad || py < -pad || px > w + pad || py > h + pad) continue;
      const col = this.colorOf(i);
      let b = buckets.get(col);
      if (!b) buckets.set(col, (b = []));
      b.push(px, py);
    }
    const dim = this.state.selectedGap !== null;
    ctx.globalAlpha = dim ? 0.45 : 0.9;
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

    // Nearest companies of the selected gap.
    for (const i of this.highlight) {
      ctx.beginPath();
      ctx.arc(this.sx(c.x[i]), this.sy(c.y[i]), r + 2.5, 0, Math.PI * 2);
      ctx.fillStyle = this.colors[i];
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#1d1d1f";
      ctx.stroke();
    }

    if (this.hoverCompany !== null && this.visible(this.hoverCompany)) {
      const i = this.hoverCompany;
      ctx.beginPath();
      ctx.arc(this.sx(c.x[i]), this.sy(c.y[i]), r + 3, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#1d1d1f";
      ctx.stroke();
    }

    const placed: Box[] = [];
    this.drawGapMarkers(placed);
    this.drawClusterLabels(placed);
  }

  private glowRadius(): number {
    return Math.max(18, Math.min(70, 26 * Math.pow(this.view.zoom, 0.6)));
  }

  private drawBridges(): void {
    const { ctx } = this;
    const R = this.glowRadius();
    for (const g of this.data.gaps) {
      if (g.type !== "bridge") continue;
      const x = this.sx(g.x), y = this.sy(g.y);
      const active = g === this.state.selectedGap || g === this.hoverGap;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, R);
      grad.addColorStop(0, `rgba(232, 85, 58, ${active ? 0.5 : 0.3})`);
      grad.addColorStop(0.55, `rgba(232, 85, 58, ${active ? 0.22 : 0.12})`);
      grad.addColorStop(1, "rgba(232, 85, 58, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fill();
      this.gapHits.push({ gap: g, x, y, r: R * 0.6 });
    }
  }

  private drawGapMarkers(placed: Box[]): void {
    const { ctx } = this;
    ctx.font = GAP_FONT;
    ctx.textBaseline = "middle";
    for (const g of this.data.gaps) {
      const on = this.state.layers[g.type];
      if (!on) continue;
      const x = this.sx(g.x), y = this.sy(g.y);
      const active = g === this.state.selectedGap || g === this.hoverGap;
      if (g.type === "rfs") {
        // Pin: a stem and a head, with the head above the point.
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y - 12);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y - 15, active ? 5.5 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = ACCENT;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#fff";
        ctx.stroke();
        this.gapHits.push({ gap: g, x, y: y - 12, r: 11 });
        this.label(g.title, x + 9, y - 15, placed, active, "left");
      } else if (g.type === "graveyard") {
        // Small headstone.
        const s = active ? 1.2 : 1;
        ctx.fillStyle = "#6e6e73";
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
        this.gapHits.push({ gap: g, x, y, r: 11 });
        this.label(g.title, x + 10, y, placed, active, "left");
      } else if (active || this.view.zoom >= 2.5) {
        this.label(g.title, x, y, placed, active, "center");
      }
    }
  }

  /** Draw text with a white halo if it does not overlap anything already placed. */
  private label(text: string, x: number, y: number, placed: Box[], force: boolean, align: "left" | "center"): boolean {
    const { ctx } = this;
    const tw = ctx.measureText(text).width;
    const x0 = align === "left" ? x : x - tw / 2;
    const box = { x0: x0 - 3, y0: y - 9, x1: x0 + tw + 3, y1: y + 9 };
    if (box.x1 < 0 || box.x0 > this.w || box.y1 < 0 || box.y0 > this.h) return false;
    if (!force && placed.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) return false;
    placed.push(box);
    ctx.textAlign = "left";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.strokeText(text, x0, y);
    ctx.fillStyle = force ? "#000" : "#2b2b2e";
    ctx.fillText(text, x0, y);
    return true;
  }

  private drawClusterLabels(placed: Box[]): void {
    this.ctx.font = LABEL_FONT;
    this.ctx.textBaseline = "middle";
    // Bigger clusters claim space first; smaller ones appear as you zoom in.
    const order = [...this.data.clusters].sort((a, b) => b.size - a.size);
    for (const cl of order) this.label(cl.name, this.sx(cl.x), this.sy(cl.y), placed, false, "center");
  }

  // Input

  private hitTest(px: number, py: number): { gap?: Gap; company?: number } {
    for (let k = this.gapHits.length - 1; k >= 0; k--) {
      const g = this.gapHits[k];
      if (g.gap.type !== "bridge" && Math.hypot(px - g.x, py - g.y) <= g.r) return { gap: g.gap };
    }
    const c = this.data.companies;
    const reach = Math.max(7, this.dotRadius() + 4);
    let best = -1, bestD = reach * reach;
    for (let i = 0; i < c.x.length; i++) {
      if (!this.visible(i)) continue;
      const dx = this.sx(c.x[i]) - px, dy = this.sy(c.y[i]) - py;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0) return { company: best };
    for (const g of this.gapHits) if (g.gap.type === "bridge" && Math.hypot(px - g.x, py - g.y) <= g.r) return { gap: g.gap };
    return {};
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
      this.setHover(null, null);
      this.handlers.onHoverCompany(null, 0, 0);
      this.handlers.onHoverGap(null, 0, 0);
    });
    el.addEventListener("dblclick", (e) => this.zoomAt(e.offsetX, e.offsetY, this.view.zoom * 2));
  }

  private setHover(company: number | null, gap: Gap | null): void {
    if (company === this.hoverCompany && gap === this.hoverGap) return;
    this.hoverCompany = company;
    this.hoverGap = gap;
    this.requestDraw();
  }

  private hover(e: PointerEvent): void {
    const hit = this.hitTest(e.offsetX, e.offsetY);
    this.setHover(hit.company ?? null, hit.gap ?? null);
    this.canvas.style.cursor = hit.company !== undefined || hit.gap ? "pointer" : "";
    this.handlers.onHoverGap(hit.gap ?? null, e.clientX, e.clientY);
    this.handlers.onHoverCompany(hit.gap ? null : hit.company ?? null, e.clientX, e.clientY);
  }

  private click(e: PointerEvent): void {
    const hit = this.hitTest(e.offsetX, e.offsetY);
    if (hit.gap) this.handlers.onClickGap(hit.gap);
    else if (hit.company !== undefined) {
      this.setHover(hit.company, null);
      this.handlers.onClickCompany(hit.company, e.pointerType, e.clientX, e.clientY);
    } else this.handlers.onClickEmpty();
  }

  resetView(): void {
    this.flyTo(this.home.cx, this.home.cy, this.home.zoom);
  }
}
