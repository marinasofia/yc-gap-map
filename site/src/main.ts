// Wires the data, the map, and the page controls together.
// All data text goes into the page through textContent, never innerHTML.

import "./style.css";
import { ClusterCard } from "./cluster-card";
import { ERAS, STATUS_COLORS, clusterColor } from "./colors";
import { loadData, profileUrl, safeHref, type Data, type Gap, type GapType } from "./data";
import { GapMap, type ColorMode, type MapState } from "./map";

const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function link(href: string, text: string): HTMLAnchorElement {
  const a = el("a", text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function openProfile(slug: string): void {
  window.open(profileUrl(slug), "_blank", "noopener,noreferrer");
}

const KIND: Record<GapType, string> = {
  bridge: "Empty space",
  graveyard: "Graveyard",
  rfs: "Unanswered request",
};

const HOWTO_KEY = "ycgap.howto.dismissed";
const MOBILE = "(max-width: 720px)";

/** Whole percent, but never round a real share down to "0%". */
const pct = (x: number) => (x > 0 && x < 0.005 ? "<1%" : `${Math.round(x * 100)}%`);
const fmt = (n: number) => n.toLocaleString("en-US");

function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or blocked storage: the box just shows again next time.
  }
}

function numbers(gap: Gap, data: Data): string[] {
  const n = gap.numbers;
  const names = gap.clusters.map((c) => data.clusterById.get(c)?.name ?? `Cluster ${c}`);
  if (gap.type === "bridge") {
    return [
      `Between ${names[0]} and ${names[1]}`,
      `The space between them is ${pct(n.valley_ratio)} as crowded as the sparser of the two`,
      `Market similarity ${n.relatedness.toFixed(2)} (related, but not the same market)`,
    ];
  }
  if (gap.type === "graveyard") {
    return [
      `${n.inactive} of ${n.size} companies in ${names[0]} are inactive (${pct(n.inactive_share)})`,
      `Median batch year of the dead companies: ${n.median_dead_year}`,
      `${n.recent_companies} funded since 2022`,
    ];
  }
  const r = gap.rfs;
  return [
    r ? `${r.list}: "${r.title}"${r.posted ? `, posted ${r.posted}` : ""}` : "",
    `${n.matches_after} similar companies funded in the ${n.batches_since} batches since`,
  ].filter(Boolean);
}

function setup(data: Data): void {
  const c = data.companies;
  const total = c.name.length;
  const tooltip = $("tooltip");
  const panel = $("panel");
  const controls = $("controls");
  let tooltipPinned = false;

  const state: MapState = {
    colorMode: "status",
    layers: { bridge: true, graveyard: true, rfs: true },
    hiddenStatus: new Set(),
    hiddenEra: new Set(),
    clusters: new Set(),
    selectedGap: null,
  };

  const showTooltip = (nodes: Node[], x: number, y: number) => {
    tooltip.replaceChildren(...nodes);
    tooltip.hidden = false;
    const pad = 14;
    const r = tooltip.getBoundingClientRect();
    const top = Math.min(window.innerHeight - r.height - 8, Math.max(8, y + pad));
    // Right of the cursor unless that leaves the screen or covers the cluster card.
    const cardEl = $("cluster-card");
    const cr = cardEl.hidden ? null : cardEl.getBoundingClientRect();
    const clear = (lx: number) => lx >= 8 && lx + r.width <= window.innerWidth - 8 &&
      (!cr || lx + r.width < cr.left || lx > cr.right || top + r.height < cr.top || top > cr.bottom);
    const right = x + pad, leftSide = x - pad - r.width;
    const left = clear(right) ? right : clear(leftSide) ? leftSide : right + r.width > window.innerWidth ? leftSide : right;
    tooltip.style.transform = `translate(${Math.max(8, left)}px, ${top}px)`;
  };

  const companyNodes = (i: number, withLink: boolean): Node[] => {
    const status = c.statuses[c.status[i]];
    const meta = el("div", "", "meta");
    const dot = el("span", "", "dot");
    dot.style.background = STATUS_COLORS[status];
    meta.append(dot, `${status} · ${c.batches[c.batch[i]]}`);
    const nodes: Node[] = [el("strong", c.name[i]), el("p", c.one_liner[i]), meta];
    const cl = data.clusterById.get(c.cluster[i]);
    if (cl) nodes.push(el("div", `In ${cl.name}`, "meta"));
    if (withLink) nodes.push(link(profileUrl(c.slug[i]), "Open YC profile"));
    return nodes;
  };

  // Cluster card: follows hover, stays when a single cluster is focused.
  const card = new ClusterCard($("cluster-card"), data, () => setClusters(new Set()));
  const pinnedCluster = () => (state.clusters.size === 1 ? [...state.clusters][0] : null);
  const updateCard = (hovered: number | null) => {
    if (panel.classList.contains("open")) return card.hide();
    const id = hovered ?? pinnedCluster();
    if (id === null) return card.hide();
    card.show(id, id === pinnedCluster());
    // Move the card to the left side when the cluster sits under its usual spot.
    const pos = map.clusterScreen(id);
    const cardEl = $("cluster-card");
    const r = cardEl.getBoundingClientRect();
    const covers = pos !== null && pos.x > window.innerWidth - r.width - 120 && pos.y > window.innerHeight - r.height - 80;
    cardEl.classList.toggle("left", covers && !window.matchMedia(MOBILE).matches);
    cardEl.style.setProperty("--left", `${controls.getBoundingClientRect().right + 16}px`);
  };

  const openPanel = (gap: Gap) => {
    $("panel-kind").textContent = KIND[gap.type];
    $("panel-kind").dataset.type = gap.type;
    $("panel-title").textContent = gap.title;
    $("panel-pitch").textContent = gap.pitch;
    $("panel-why").textContent = gap.why_now;
    const nums = numbers(gap, data).map((t) => el("li", t));
    const src = gap.rfs && safeHref(gap.rfs.source);
    if (src) {
      const li = el("li");
      li.append(link(src, "Read the original request"));
      nums.push(li);
    }
    $("panel-numbers").replaceChildren(...nums);
    $("panel-nearest").replaceChildren(
      ...gap.nearest.map((i) => {
        const li = el("li");
        const b = el("button", "", "company");
        b.type = "button";
        b.append(el("strong", c.name[i]), el("span", ` ${c.batches[c.batch[i]]} · ${c.statuses[c.status[i]]}`, "muted"),
          el("span", c.one_liner[i], "liner"));
        b.addEventListener("click", () => openProfile(c.slug[i]));
        b.addEventListener("mouseenter", () => map.flyTo(c.x[i], c.y[i], Math.max(map.zoom, 4)));
        li.append(b);
        return li;
      }),
    );
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    card.hide();
    map.setState({ selectedGap: gap });
  };

  const closePanel = () => {
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    map.setState({ selectedGap: null });
    updateCard(null);
  };

  const map = new GapMap($<HTMLCanvasElement>("map"), data, state, {
    onHoverCompany(i, x, y) {
      if (tooltipPinned) return;
      if (i === null) tooltip.hidden = true;
      else showTooltip(companyNodes(i, false), x, y);
    },
    onHoverGap(gap, x, y) {
      if (!gap || tooltipPinned) return;
      showTooltip([el("span", KIND[gap.type], `kind ${gap.type}`), el("strong", gap.title), el("p", "Click for the idea")], x, y);
    },
    onHoverCluster(id) {
      updateCard(id);
    },
    onClickCompany(i, pointerType, x, y) {
      if (pointerType === "mouse") return openProfile(c.slug[i]);
      tooltipPinned = true; // touch: show the card with a link instead of leaving the page
      showTooltip(companyNodes(i, true), x, y);
    },
    onClickGap(gap) {
      tooltipPinned = false;
      tooltip.hidden = true;
      openPanel(gap);
      map.flyTo(gap.x, gap.y, Math.max(map.zoom, 2.2));
    },
    onClickCluster(id) {
      tooltipPinned = false;
      tooltip.hidden = true;
      focusCluster(id);
    },
    onClickEmpty() {
      tooltipPinned = false;
      tooltip.hidden = true;
      if (state.selectedGap) closePanel();
    },
  });

  // Keep the map centered in the space the cards leave free.
  const fitInsets = () => {
    const r = controls.getBoundingClientRect();
    // On phones the open filters overlay the map; it is sized to the folded card.
    if (window.matchMedia(MOBILE).matches) map.setInsets({ top: $("subtitle").getBoundingClientRect().bottom + 20, right: 8, bottom: 36, left: 8 });
    else map.setInsets({ top: 16, right: 64, bottom: 36, left: r.right + 8 });
  };
  new ResizeObserver(fitInsets).observe(controls);
  window.addEventListener("resize", fitInsets);

  // Legend: the values of the current color mode, each a filter toggle with live counts.
  const legend = $("legend");
  const search = $<HTMLInputElement>("cluster-search");

  /** Companies passing every filter except the one being counted. */
  const counts = (skip: "status" | "era" | "cluster") => {
    const out = new Map<number, number>();
    for (let i = 0; i < total; i++) {
      if (skip !== "status" && state.hiddenStatus.has(c.status[i])) continue;
      if (skip !== "era" && state.hiddenEra.has(data.era[i])) continue;
      if (skip !== "cluster" && state.clusters.size && !state.clusters.has(c.cluster[i])) continue;
      const k = skip === "status" ? c.status[i] : skip === "era" ? data.era[i] : c.cluster[i];
      out.set(k, (out.get(k) ?? 0) + 1);
    }
    return out;
  };

  const chip = (label: string, color: string, n: number, base: number, on: boolean, onClick: () => void, onHover?: (h: boolean) => void) => {
    const b = el("button", undefined, "chip-row");
    b.type = "button";
    b.setAttribute("aria-pressed", String(on));
    const sw = el("span", undefined, "swatch");
    sw.style.background = color;
    const meter = el("span", undefined, "meter");
    const fill = el("span");
    fill.style.width = `${base ? (n / base) * 100 : 0}%`;
    fill.style.background = color;
    meter.append(fill);
    b.append(sw, el("span", label, "chip-label"), meter, el("span", fmt(n), "chip-n"), el("span", base ? pct(n / base) : "0%", "chip-pct"));
    b.addEventListener("click", onClick);
    if (onHover) {
      b.addEventListener("mouseenter", () => onHover(true));
      b.addEventListener("mouseleave", () => onHover(false));
      b.addEventListener("focus", () => onHover(true));
      b.addEventListener("blur", () => onHover(false));
    }
    return b;
  };

  const toggle = (set: Set<number>, k: number) => (set.has(k) ? set.delete(k) : set.add(k));

  const renderLegend = () => {
    const mode = state.colorMode;
    search.hidden = mode !== "cluster";
    legend.classList.toggle("scroll", mode === "cluster");
    legend.classList.toggle("compact", mode === "cluster");
    if (mode === "status") {
      const n = counts("status");
      const base = [...n.values()].reduce((a, b) => a + b, 0);
      legend.replaceChildren(...c.statuses.map((s, k) => chip(s, STATUS_COLORS[s], n.get(k) ?? 0, base, !state.hiddenStatus.has(k), () => {
        toggle(state.hiddenStatus, k);
        changed();
      })));
    } else if (mode === "year") {
      const n = counts("era");
      const base = [...n.values()].reduce((a, b) => a + b, 0);
      legend.replaceChildren(...ERAS.map((e, k) => chip(e.label, e.color, n.get(k) ?? 0, base, !state.hiddenEra.has(k), () => {
        toggle(state.hiddenEra, k);
        changed();
      })));
    } else {
      const n = counts("cluster");
      const base = [...n.values()].reduce((a, b) => a + b, 0);
      const q = search.value.trim().toLowerCase();
      const rows = data.clustersBySize
        .filter((cl) => !q || cl.name.toLowerCase().includes(q) || cl.description.toLowerCase().includes(q))
        .map((cl) => chip(cl.name, clusterColor(cl.id), n.get(cl.id) ?? 0, base, state.clusters.size === 0 || state.clusters.has(cl.id), () => {
          // First click narrows to one cluster; later clicks add or remove clusters.
          if (state.clusters.size === 0) state.clusters = new Set([cl.id]);
          else toggle(state.clusters, cl.id);
          changed();
        }, (h) => map.setExternalCluster(h ? cl.id : null)));
      legend.replaceChildren(...(rows.length ? rows : [el("p", "No cluster matches.", "hint")]));
    }
  };

  const summary = () => {
    let shown = 0;
    for (let i = 0; i < total; i++) if (map.passes(i)) shown++;
    const filtered = state.hiddenStatus.size + state.hiddenEra.size + state.clusters.size > 0;
    $("subtitle").textContent = filtered
      ? `Showing ${fmt(shown)} of ${fmt(total)} companies (${pct(shown / total)}).`
      : `${fmt(total)} YC companies in ${data.clusters.length} clusters of similar companies.`;
    const bar = $("filter-bar");
    bar.hidden = !filtered;
    const parts: string[] = [];
    if (state.hiddenStatus.size) parts.push(`${c.statuses.length - state.hiddenStatus.size} of ${c.statuses.length} statuses`);
    if (state.hiddenEra.size) parts.push(`${ERAS.length - state.hiddenEra.size} of ${ERAS.length} eras`);
    if (state.clusters.size) parts.push(state.clusters.size === 1 ? data.clusterById.get(pinnedCluster()!)?.name ?? "1 cluster" : `${state.clusters.size} clusters`);
    $("filter-summary").textContent = parts.join(", ");
  };

  const changed = () => {
    map.setState({ hiddenStatus: state.hiddenStatus, hiddenEra: state.hiddenEra, clusters: state.clusters });
    renderLegend();
    summary();
    updateCard(null);
  };

  const setClusters = (next: Set<number>) => {
    state.clusters = next;
    changed();
    if (next.size === 0) map.resetView();
  };

  const focusCluster = (id: number) => {
    setClusters(new Set([id]));
    const wide = !window.matchMedia(MOBILE).matches;
    map.fitCluster(id, wide ? $("cluster-card").getBoundingClientRect().width + 24 : 0);
  };

  search.addEventListener("input", renderLegend);
  $("reset-filters").addEventListener("click", () => {
    state.hiddenStatus = new Set();
    state.hiddenEra = new Set();
    setClusters(new Set());
  });

  const seg = $("color-mode");
  seg.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b?.dataset.mode) return;
    seg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    state.colorMode = b.dataset.mode as ColorMode;
    map.setState({ colorMode: state.colorMode });
    renderLegend();
  });

  for (const t of ["bridge", "graveyard", "rfs"] as GapType[]) {
    const box = $<HTMLInputElement>(`layer-${t}`);
    box.addEventListener("change", () => {
      state.layers[t] = box.checked;
      if (!box.checked && state.selectedGap?.type === t) closePanel();
      map.setState({ layers: { ...state.layers } });
    });
  }

  // How to read: shown until dismissed once.
  const howto = $("howto");
  howto.hidden = storageGet(HOWTO_KEY) === "1";
  $("howto-close").addEventListener("click", () => {
    howto.hidden = true;
    storageSet(HOWTO_KEY, "1");
  });

  // Mobile: the controls fold away so the map gets the screen.
  const body = $("controls-body");
  const tgl = $("controls-toggle");
  const setOpen = (open: boolean) => {
    body.hidden = !open;
    tgl.setAttribute("aria-expanded", String(open));
    tgl.textContent = open ? "Hide" : "Filters";
  };
  setOpen(!window.matchMedia(MOBILE).matches);
  tgl.addEventListener("click", () => setOpen(body.hidden));

  $("zoom-in").addEventListener("click", () => map.zoomBy(1.6));
  $("zoom-out").addEventListener("click", () => map.zoomBy(1 / 1.6));
  $("zoom-reset").addEventListener("click", () => map.resetView());

  $("panel-close").addEventListener("click", closePanel);
  $("panel-copy").addEventListener("click", async () => {
    const g = state.selectedGap;
    if (!g) return;
    const text = `${g.title}\n\n${g.pitch}\n\nWhy now: ${g.why_now}\n\nFrom YC Gap Map (${KIND[g.type].toLowerCase()})`;
    const btn = $("panel-copy");
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "Copied";
    } catch {
      btn.textContent = "Copy failed";
    }
    setTimeout(() => (btn.textContent = "Copy idea"), 1400);
  });
  document.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === "Escape") {
      if (state.selectedGap) closePanel();
      else if (state.clusters.size) setClusters(new Set());
    }
    if (e.key === "0") map.resetView();
  });

  renderLegend();
  summary();
  fitInsets();
  const m = data.meta;
  $("credit").replaceChildren(
    `Data: `, link(m.sources.companies, "yc-oss"), ` from YC's public directory, ${m.data_date}. Independent project, not affiliated with Y Combinator.`,
  );
}

loadData()
  .then(setup)
  .catch((err: unknown) => {
    $("subtitle").textContent = "Could not load the map data.";
    console.error(err);
  });
