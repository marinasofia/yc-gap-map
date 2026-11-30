// Wires the data, the map, the inspector and the top bar together.
// All data text goes into the page through textContent, never innerHTML.

import "./style.css";
import { ERAS, STATUS_COLORS } from "./colors";
import { loadData, safeHref, type Data, type Gap, type GapType } from "./data";
import { byId as $, button, el, fmt, link, pct } from "./dom";
import { Inspector, KIND, type Agg } from "./inspector";
import { GapMap, type ColorMode, type MapState } from "./map";

const HELP_KEY = "ycgap.help.seen";
const MOBILE = "(max-width: 720px)";
const isMobile = () => window.matchMedia(MOBILE).matches;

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
    // Private mode or blocked storage: the help just opens again next visit.
  }
}

function gapNumbers(gap: Gap, data: Data): string[] {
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
  const topbar = $("topbar");
  const insp = $("inspector");

  const state: MapState = {
    colorMode: "status",
    layers: { bridge: true, graveyard: true, rfs: true },
    hiddenStatus: new Set(),
    hiddenEra: new Set(),
    years: new Set(),
    sector: null,
    selectedGap: null,
    selectedCluster: null,
    selectedCompany: null,
    maxBatch: c.batches.length - 1,
    pulseBatch: null,
  };
  const lastBatch = c.batches.length - 1;
  const SEASON: Record<string, string> = { W: "Winter", X: "Spring", S: "Summer", F: "Fall" };
  const batchName = (k: number) => {
    const b = c.batches[k] ?? "";
    return `${SEASON[b[0]] ?? b[0]} ${2000 + Number(b.slice(1))}`;
  };

  // Tooltip on hover only; selection goes to the inspector.
  const showTooltip = (nodes: Node[], x: number, y: number) => {
    tooltip.replaceChildren(...nodes);
    tooltip.hidden = false;
    const pad = 14;
    const r = tooltip.getBoundingClientRect();
    const limit = isMobile() ? window.innerWidth - 8 : insp.getBoundingClientRect().left - 8;
    const left = x + pad + r.width > limit ? x - pad - r.width : x + pad;
    const top = Math.min(window.innerHeight - r.height - 8, Math.max(8, y + pad));
    tooltip.style.transform = `translate(${Math.max(8, left)}px, ${top}px)`;
  };
  const companyTip = (i: number): Node[] => {
    const status = c.statuses[c.status[i]];
    const meta = el("div", "", "meta");
    const dot = el("span", "", "dot");
    dot.style.background = STATUS_COLORS[status];
    meta.append(dot, `${status} · ${c.batches[c.batch[i]]}`);
    const nodes: Node[] = [el("strong", c.name[i]), el("p", c.one_liner[i]), meta];
    const cl = data.clusterById.get(c.cluster[i]);
    if (cl) nodes.push(el("div", `In ${cl.name}`, "meta"));
    return nodes;
  };

  let ready = false;
  const isFiltered = () =>
    state.hiddenStatus.size + state.hiddenEra.size + state.years.size > 0 || state.sector !== null || state.maxBatch < lastBatch;

  // Selection: exactly one of overview, cluster, gap, company.
  const select = (next: { cluster?: number; gap?: Gap; company?: number }) => {
    state.selectedCluster = next.cluster ?? null;
    state.selectedGap = next.gap ?? null;
    state.selectedCompany = next.company ?? null;
    map.setState({ selectedCluster: state.selectedCluster, selectedGap: state.selectedGap, selectedCompany: state.selectedCompany });
    tooltip.hidden = true;
    if (next.cluster !== undefined) inspector.showCluster(next.cluster);
    else if (next.gap) inspector.showGap(next.gap, gapNumbers(next.gap, data));
    else if (next.company !== undefined) inspector.showCompany(next.company);
    else inspector.showOverview(aggregate(), state, isFiltered());
    if (next.cluster !== undefined || next.gap || next.company !== undefined) setSheet(true);
    scheduleUrl();
  };
  const selectCluster = (id: number) => {
    select({ cluster: id });
    map.fitCluster(id);
  };
  const selectGap = (gap: Gap) => {
    if (!state.layers[gap.type]) toggleLayer(gap.type, true);
    select({ gap });
    map.flyTo(gap.x, gap.y, Math.max(map.zoom, 2.2));
  };
  const selectCompany = (i: number) => {
    select({ company: i });
    map.flyTo(c.x[i], c.y[i], Math.max(map.zoom, 3));
  };

  const map = new GapMap($<HTMLCanvasElement>("map"), data, state, {
    onHoverCompany(i, x, y) {
      if (i === null) tooltip.hidden = true;
      else showTooltip(companyTip(i), x, y);
    },
    onHoverGap(gap, x, y) {
      if (!gap) return;
      showTooltip([el("span", KIND[gap.type], `kind ${gap.type}`), el("strong", gap.title), el("p", "Click for the idea")], x, y);
    },
    onHoverCluster() {},
    onClickCompany: (i) => select({ company: i }),
    onClickGap: selectGap,
    onClickCluster: selectCluster,
    onClickEmpty() {
      if (state.selectedCluster !== null || state.selectedGap || state.selectedCompany !== null) select({});
    },
    // The map draws once while it is being built, before the URL code below exists.
    onViewChange: () => {
      if (ready) scheduleUrl();
    },
  });

  // Aggregates for the overview: KPIs over every filter, the cohort chart over every filter but the year one.
  const aggregate = (): Agg => {
    const agg: Agg = { n: 0, status: c.statuses.map(() => 0), matureN: 0, matureDead: 0, years: new Map() };
    const matureTo = data.asOfYear - data.matureCohortYears;
    for (let i = 0; i < total; i++) {
      if (!map.passesExceptYears(i)) continue;
      const y = data.year[i];
      let v = agg.years.get(y);
      if (!v) agg.years.set(y, (v = c.statuses.map(() => 0)));
      v[c.status[i]]++;
      if (state.years.size && !state.years.has(y)) continue;
      agg.n++;
      agg.status[c.status[i]]++;
      if (y <= matureTo) {
        agg.matureN++;
        if (c.status[i] === data.inactive) agg.matureDead++;
      }
    }
    return agg;
  };

  const inspector = new Inspector($("insp-body"), data, {
    overview: () => {
      select({});
      map.resetView();
    },
    selectCluster,
    selectCompany,
    openGap: selectGap,
    toggleYear(y) {
      if (state.years.has(y)) state.years.delete(y);
      else state.years.add(y);
      filtersChanged();
    },
    toggleSector(k) {
      state.sector = state.sector === k ? null : k;
      filtersChanged();
    },
    hoverCluster: (id) => map.setExternalCluster(id),
    previewCompany: (i) => map.previewCompany(i),
    async copyGap(g) {
      const text = `${g.title}\n\n${g.pitch}\n\nWhy now: ${g.why_now}\n\nFrom YC Gap Map (${KIND[g.type].toLowerCase()})`;
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
  });

  // Legend bar: the colors of the current mode, each a filter, plus removable pills for active filters.
  const legend = $("legend");
  const active = $("active-filters");
  const counts = (key: "status" | "era") => {
    const out = new Map<number, number>();
    for (let i = 0; i < total; i++) {
      if (key !== "status" && state.hiddenStatus.has(c.status[i])) continue;
      if (key !== "era" && state.hiddenEra.has(data.era[i])) continue;
      if (state.sector !== null && c.sector[i] !== state.sector) continue;
      if (state.years.size && !state.years.has(data.year[i])) continue;
      if (c.batch[i] > state.maxBatch) continue;
      const k = key === "status" ? c.status[i] : data.era[i];
      out.set(k, (out.get(k) ?? 0) + 1);
    }
    return out;
  };
  const chip = (label: string, color: string, n: number, base: number, on: boolean, onClick: () => void) => {
    const b = button("", "chip", onClick);
    b.setAttribute("aria-pressed", String(on));
    b.title = `${on ? "Hide" : "Show"} ${label}: ${fmt(n)} companies`;
    const sw = el("span", undefined, "swatch");
    sw.style.background = color;
    b.append(sw, el("span", label), el("span", base ? pct(n / base) : "0%", "chip-pct"));
    return b;
  };
  const renderLegend = () => {
    const toggle = (set: Set<number>, k: number) => (set.has(k) ? set.delete(k) : set.add(k));
    if (state.colorMode === "status") {
      const n = counts("status");
      const base = [...n.values()].reduce((a, b) => a + b, 0);
      legend.replaceChildren(...c.statuses.map((s, k) => chip(s, STATUS_COLORS[s], n.get(k) ?? 0, base, !state.hiddenStatus.has(k), () => {
        toggle(state.hiddenStatus, k);
        filtersChanged();
      })));
    } else if (state.colorMode === "year") {
      const n = counts("era");
      const base = [...n.values()].reduce((a, b) => a + b, 0);
      legend.replaceChildren(...ERAS.map((e, k) => chip(e.label, e.color, n.get(k) ?? 0, base, !state.hiddenEra.has(k), () => {
        toggle(state.hiddenEra, k);
        filtersChanged();
      })));
    } else {
      legend.replaceChildren(el("span", "Each color is one cluster. Hover the map or search to find one.", "legend-hint"));
    }
    const pills: HTMLElement[] = [];
    const pill = (label: string, clear: () => void) => {
      const b = button(`${label} ×`, "pill", () => {
        clear();
        filtersChanged();
      });
      b.setAttribute("aria-label", `Remove filter ${label}`);
      pills.push(b);
    };
    if (state.years.size) pill(state.years.size === 1 ? `Batch ${[...state.years][0]}` : `${state.years.size} batch years`, () => state.years.clear());
    if (state.sector !== null) pill(c.sectors[state.sector], () => (state.sector = null));
    if (state.maxBatch < lastBatch) pill(`Up to ${batchName(state.maxBatch)}`, () => setTime(lastBatch));
    if (state.colorMode !== "status" && state.hiddenStatus.size) pill(`${state.hiddenStatus.size} status hidden`, () => state.hiddenStatus.clear());
    if (state.colorMode !== "year" && state.hiddenEra.size) pill(`${state.hiddenEra.size} era hidden`, () => state.hiddenEra.clear());
    if (isFiltered()) {
      let shown = 0;
      for (let i = 0; i < total; i++) if (map.passes(i)) shown++;
      pills.unshift(el("span", `${fmt(shown)} shown`, "shown"));
      pills.push(button("Reset", "link-btn", () => {
        state.hiddenStatus.clear();
        state.hiddenEra.clear();
        state.years.clear();
        state.sector = null;
        stopPlay();
        setTime(lastBatch, false, false);
        filtersChanged();
      }));
    }
    active.replaceChildren(...pills);
    active.hidden = pills.length === 0;
  };

  const filtersChanged = () => {
    map.setState({ hiddenStatus: state.hiddenStatus, hiddenEra: state.hiddenEra, years: state.years, sector: state.sector });
    renderLegend();
    if (inspector.view === "overview") inspector.showOverview(aggregate(), state, isFiltered());
    scheduleUrl();
  };

  // Time slider: show the map as it was after any batch, or play it from 2005.
  const time = $<HTMLInputElement>("time");
  const timeLabel = $("time-label");
  const playBtn = $("play");
  const playIcon = $("play-icon");
  time.max = String(lastBatch);
  time.value = String(lastBatch);
  let playing = 0;
  const setTime = (k: number, pulse = false, notify = true) => {
    state.maxBatch = Math.max(0, Math.min(lastBatch, Math.round(k)));
    state.pulseBatch = pulse ? state.maxBatch : null;
    time.value = String(state.maxBatch);
    timeLabel.textContent = state.maxBatch >= lastBatch ? "All batches" : `Up to ${batchName(state.maxBatch)}`;
    map.setState({ maxBatch: state.maxBatch, pulseBatch: state.pulseBatch });
    if (notify) filtersChanged();
  };
  const stopPlay = () => {
    if (!playing) return;
    clearInterval(playing);
    playing = 0;
    playIcon.setAttribute("d", "M4 2.5v11l9.5-5.5z");
    playBtn.setAttribute("aria-label", "Play 20 years of YC");
    map.setState({ pulseBatch: null });
  };
  playBtn.addEventListener("click", () => {
    if (playing) return stopPlay();
    if (state.maxBatch >= lastBatch) setTime(0, true);
    playIcon.setAttribute("d", "M4 2.5h3v11H4zM9 2.5h3v11H9z");
    playBtn.setAttribute("aria-label", "Pause");
    playing = window.setInterval(() => {
      if (state.maxBatch >= lastBatch) {
        stopPlay();
        setTime(lastBatch);
        return;
      }
      setTime(state.maxBatch + 1, true);
    }, 160);
  });
  time.addEventListener("input", () => {
    stopPlay();
    setTime(Number(time.value));
  });

  // Shareable URL: the address always describes the current view, filters and selection.
  // Everything read back from it is checked against the data before it is used.
  let urlTimer = 0;
  const writeUrl = () => {
    const q = new URLSearchParams();
    if (state.colorMode !== "status") q.set("color", state.colorMode);
    if (state.hiddenStatus.size) q.set("hide", [...state.hiddenStatus].map((k) => c.statuses[k]).join(","));
    if (state.hiddenEra.size) q.set("era", [...state.hiddenEra].join(","));
    if (state.years.size) q.set("years", [...state.years].sort().join(","));
    if (state.sector !== null) q.set("sector", c.sectors[state.sector]);
    if (state.maxBatch < lastBatch) q.set("until", c.batches[state.maxBatch]);
    if (state.selectedCluster !== null) q.set("cluster", data.clusterById.get(state.selectedCluster)?.name ?? "");
    if (state.selectedGap) q.set("gap", state.selectedGap.id);
    if (state.selectedCompany !== null) q.set("company", c.slug[state.selectedCompany]);
    const v = map.getView();
    q.set("view", [v.cx, v.cy, v.zoom].map((n) => n.toFixed(3)).join(","));
    history.replaceState(null, "", `${location.pathname}?${q.toString()}`);
  };
  const scheduleUrl = () => {
    clearTimeout(urlTimer);
    urlTimer = window.setTimeout(writeUrl, 300);
  };
  const readUrl = () => {
    const q = new URLSearchParams(location.search);
    const color = q.get("color");
    if (color === "year" || color === "cluster") {
      state.colorMode = color;
      seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === color)));
      map.setState({ colorMode: color });
    }
    for (const name of (q.get("hide") ?? "").split(",")) {
      const k = c.statuses.indexOf(name);
      if (k >= 0) state.hiddenStatus.add(k);
    }
    for (const e of (q.get("era") ?? "").split(",")) {
      const k = Number(e);
      if (e !== "" && Number.isInteger(k) && k >= 0 && k < ERAS.length) state.hiddenEra.add(k);
    }
    for (const y of (q.get("years") ?? "").split(",")) {
      const k = Number(y);
      if (Number.isInteger(k) && k >= data.firstYear && k <= data.lastYear) state.years.add(k);
    }
    const sector = c.sectors.indexOf(q.get("sector") ?? "");
    if (sector >= 0) state.sector = sector;
    const until = c.batches.indexOf(q.get("until") ?? "");
    if (until >= 0) setTime(until, false, false);
    const cluster = data.clusters.find((k) => k.name === q.get("cluster"));
    const gap = data.gaps.find((g) => g.id === q.get("gap"));
    const company = c.slug.indexOf(q.get("company") ?? "");
    const view = (q.get("view") ?? "").split(",").map(Number);
    return { cluster, gap, company: company >= 0 ? company : undefined, view: view.length === 3 ? view : null };
  };

  $("share-btn").addEventListener("click", async () => {
    writeUrl();
    const btn = $("share-btn");
    try {
      await navigator.clipboard.writeText(location.href);
      btn.textContent = "Link copied";
    } catch {
      btn.textContent = "Copy the address bar";
    }
    setTimeout(() => (btn.textContent = "Share"), 1600);
  });

  // Color mode.
  const seg = $("color-mode");
  seg.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b?.dataset.mode) return;
    seg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    state.colorMode = b.dataset.mode as ColorMode;
    map.setState({ colorMode: state.colorMode });
    renderLegend();
    scheduleUrl();
  });

  // Layers.
  const toggleLayer = (t: GapType, on: boolean) => {
    state.layers[t] = on;
    $<HTMLInputElement>(`layer-${t}`).checked = on;
    if (!on && state.selectedGap?.type === t) select({});
    map.setState({ layers: { ...state.layers } });
  };
  for (const t of ["bridge", "graveyard", "rfs"] as GapType[]) {
    const box = $<HTMLInputElement>(`layer-${t}`);
    box.addEventListener("change", () => toggleLayer(t, box.checked));
  }

  // Popovers: one open at a time, closed by Escape or a click outside.
  const helpPop = $("help-pop");
  const pops: [HTMLElement, HTMLElement][] = [[$("layers-btn"), $("layers-pop")], [$("help-btn"), helpPop]];
  const setPop = (pop: HTMLElement | null) => {
    for (const [btn, p] of pops) {
      p.hidden = p !== pop;
      btn.setAttribute("aria-expanded", String(p === pop));
    }
    if (pop !== helpPop) storageSet(HELP_KEY, "1");
  };
  for (const [btn, p] of pops) {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      setPop(p.hidden ? p : null);
    });
  }
  document.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).closest(".pop-wrap")) setPop(null);
  });
  $("help-close").addEventListener("click", () => setPop(null));

  // Search over companies, clusters and ideas.
  const search = $<HTMLInputElement>("search");
  const results = $("search-results");
  type Result = { kind: string; label: string; sub: string; go: () => void };
  let items: Result[] = [];
  let cursor = 0;
  const lower = c.name.map((n) => n.toLowerCase());
  const renderResults = (q: string) => {
    results.replaceChildren(...items.map((r, k) => {
      const li = el("li", undefined, k === cursor ? "on" : "");
      li.id = `sr-${k}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(k === cursor));
      li.append(el("span", r.label, "sr-label"), el("span", `${r.kind} · ${r.sub}`, "sr-sub"));
      li.addEventListener("mousedown", (e) => {
        e.preventDefault();
        choose(k);
      });
      return li;
    }));
    if (!items.length && q.length >= 2) results.append(el("li", "No matches", "empty"));
    const open = q.length >= 2;
    results.hidden = !open;
    search.setAttribute("aria-expanded", String(open));
    if (items.length) search.setAttribute("aria-activedescendant", `sr-${cursor}`);
    else search.removeAttribute("aria-activedescendant");
  };
  const runSearch = () => {
    const q = search.value.trim().toLowerCase();
    items = [];
    if (q.length >= 2) {
      for (const cl of data.clustersBySize) {
        if (items.length >= 3) break;
        if (cl.name.toLowerCase().includes(q)) items.push({ kind: "Cluster", label: cl.name, sub: `${fmt(cl.size)} companies`, go: () => selectCluster(cl.id) });
      }
      for (const g of data.gaps) {
        if (items.length >= 5) break;
        if (g.title.toLowerCase().includes(q)) items.push({ kind: KIND[g.type], label: g.title, sub: "opportunity", go: () => selectGap(g) });
      }
      const starts: number[] = [], has: number[] = [];
      for (let i = 0; i < total && starts.length < 8; i++) {
        if (lower[i].startsWith(q)) starts.push(i);
        else if (has.length < 8 && lower[i].includes(q)) has.push(i);
      }
      for (const i of [...starts, ...has].slice(0, Math.max(0, 9 - items.length))) {
        items.push({ kind: "Company", label: c.name[i], sub: `${c.batches[c.batch[i]]} · ${c.statuses[c.status[i]]}`, go: () => selectCompany(i) });
      }
    }
    cursor = 0;
    renderResults(q);
  };
  const choose = (k: number) => {
    const r = items[k];
    if (!r) return;
    search.value = "";
    results.hidden = true;
    search.setAttribute("aria-expanded", "false");
    search.blur();
    r.go();
  };
  search.addEventListener("input", runSearch);
  search.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      cursor = (cursor + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      renderResults(search.value.trim().toLowerCase());
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(cursor);
    } else if (e.key === "Escape") {
      search.value = "";
      runSearch();
      search.blur();
    }
  });
  search.addEventListener("blur", () => setTimeout(() => {
    results.hidden = true;
    search.setAttribute("aria-expanded", "false");
  }, 120));

  // Keep the map centered in the space the bars and the inspector leave free.
  const fitInsets = () => {
    const top = topbar.getBoundingClientRect().bottom + 8;
    if (isMobile()) {
      map.setInsets({ top, right: 8, bottom: window.innerHeight - insp.getBoundingClientRect().top + 52, left: 8 });
    } else {
      map.setInsets({ top, right: window.innerWidth - insp.getBoundingClientRect().left + 8, bottom: 64, left: 16 });
    }
  };

  // Mobile: the inspector is a bottom sheet that folds down to its handle.
  const handle = $("sheet-handle");
  const setSheet = (open: boolean) => {
    insp.classList.toggle("folded", !open);
    handle.setAttribute("aria-expanded", String(open));
    fitInsets();
  };
  handle.addEventListener("click", () => setSheet(insp.classList.contains("folded")));
  new ResizeObserver(fitInsets).observe(topbar);
  new ResizeObserver(fitInsets).observe(insp);
  window.addEventListener("resize", fitInsets);

  $("zoom-in").addEventListener("click", () => map.zoomBy(1.6));
  $("zoom-out").addEventListener("click", () => map.zoomBy(1 / 1.6));
  $("zoom-reset").addEventListener("click", () => map.resetView());

  document.addEventListener("keydown", (e) => {
    const typing = e.target instanceof HTMLInputElement;
    if (e.key === "/" && !typing) {
      e.preventDefault();
      search.focus();
      return;
    }
    if (typing) return;
    if (e.key === "Escape") {
      if (pops.some(([, p]) => !p.hidden)) setPop(null);
      else if (inspector.view !== "overview") select({});
    }
    if (e.key === "0") map.resetView();
  });

  const fromUrl = readUrl();
  map.setState({ hiddenStatus: state.hiddenStatus, hiddenEra: state.hiddenEra, years: state.years, sector: state.sector });
  renderLegend();
  setSheet(!isMobile());
  if (fromUrl.cluster) select({ cluster: fromUrl.cluster.id });
  else if (fromUrl.gap) select({ gap: fromUrl.gap });
  else if (fromUrl.company !== undefined) select({ company: fromUrl.company });
  else select({});
  if (fromUrl.view) map.setView({ cx: fromUrl.view[0], cy: fromUrl.view[1], zoom: fromUrl.view[2] });
  else if (fromUrl.cluster) map.fitCluster(fromUrl.cluster.id);
  ready = true;
  if (storageGet(HELP_KEY) !== "1") setPop(helpPop);
  $("credit").replaceChildren(
    "Data: ", link(safeHref(data.meta.sources.companies) ?? "https://github.com/yc-oss/api", "yc-oss"), ` from YC's public directory, ${data.meta.data_date}. Not affiliated with Y Combinator.`,
  );
}

loadData()
  .then(setup)
  .catch((err: unknown) => {
    $("insp-body").textContent = "Could not load the map data.";
    console.error(err);
  });
