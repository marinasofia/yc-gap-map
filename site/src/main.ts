// Wires the data, the map, and the page controls together.
// All data text goes into the page through textContent, never innerHTML.

import "./style.css";
import { STATUS_COLORS, yearColor } from "./colors";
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

const pct = (x: number) => `${Math.round(x * 100)}%`;

function numbers(gap: Gap, data: Data): string[] {
  const n = gap.numbers;
  const names = gap.clusters.map((c) => data.clusters.find((k) => k.id === c)?.name ?? `Cluster ${c}`);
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
    r ? `${r.list}: "${r.title}", posted ${r.posted}` : "",
    `${n.matches_after} similar companies funded in the ${n.batches_since} batches since`,
  ].filter(Boolean);
}

function setup(data: Data): void {
  const c = data.companies;
  const tooltip = $("tooltip");
  const panel = $("panel");
  let tooltipPinned = false;

  const state: MapState = {
    colorMode: "cluster",
    layers: { bridge: true, graveyard: true, rfs: true },
    onlyDead: false,
    selectedGap: null,
  };

  const showTooltip = (nodes: Node[], x: number, y: number) => {
    tooltip.replaceChildren(...nodes);
    tooltip.hidden = false;
    const pad = 14;
    const r = tooltip.getBoundingClientRect();
    const left = x + pad + r.width > window.innerWidth ? x - pad - r.width : x + pad;
    const top = Math.min(window.innerHeight - r.height - 8, Math.max(8, y + pad));
    tooltip.style.transform = `translate(${Math.max(8, left)}px, ${top}px)`;
  };

  const companyNodes = (i: number, withLink: boolean): Node[] => {
    const status = c.statuses[c.status[i]];
    const meta = el("div", "", "meta");
    const dot = el("span", "", "dot");
    dot.style.background = STATUS_COLORS[status];
    meta.append(dot, `${status} · ${c.batches[c.batch[i]]}`);
    const nodes: Node[] = [el("strong", c.name[i]), el("p", c.one_liner[i]), meta];
    if (withLink) nodes.push(link(profileUrl(c.slug[i]), "Open YC profile"));
    return nodes;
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
    map.setState({ selectedGap: gap });
  };

  const closePanel = () => {
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    map.setState({ selectedGap: null });
  };

  const map = new GapMap($<HTMLCanvasElement>("map"), data, state, {
    onHoverCompany(i, x, y) {
      if (tooltipPinned) return;
      if (i === null) tooltip.hidden = true;
      else showTooltip(companyNodes(i, false), x, y);
    },
    onHoverGap(gap, x, y) {
      if (!gap || tooltipPinned) return;
      showTooltip([el("span", KIND[gap.type], `kind ${gap.type}`), el("strong", gap.title), el("p", "Click for the pitch")], x, y);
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
    onClickEmpty() {
      tooltipPinned = false;
      tooltip.hidden = true;
      if (state.selectedGap) closePanel();
    },
  });

  // Controls
  const legend = $("legend");
  const renderLegend = (mode: ColorMode) => {
    legend.hidden = mode === "cluster";
    if (mode === "status") {
      legend.replaceChildren(...c.statuses.map((s) => {
        const item = el("span", "", "item");
        const dot = el("span", "", "dot");
        dot.style.background = STATUS_COLORS[s];
        item.append(dot, s);
        return item;
      }));
    } else if (mode === "year") {
      const lo = Math.min(...data.year), hi = Math.max(...data.year);
      const bar = el("span", "", "ramp");
      bar.style.background = `linear-gradient(90deg, ${[0, 0.5, 1].map(yearColor).join(", ")})`;
      legend.replaceChildren(el("span", String(lo)), bar, el("span", String(hi)));
    }
  };

  const seg = $("color-mode");
  seg.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b?.dataset.mode) return;
    const mode = b.dataset.mode as ColorMode;
    seg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    renderLegend(mode);
    map.setState({ colorMode: mode });
  });

  for (const t of ["bridge", "graveyard", "rfs"] as GapType[]) {
    const box = $<HTMLInputElement>(`layer-${t}`);
    box.addEventListener("change", () => {
      state.layers[t] = box.checked;
      if (!box.checked && state.selectedGap?.type === t) closePanel();
      map.setState({ layers: { ...state.layers } });
    });
  }
  const dead = $<HTMLInputElement>("only-dead");
  dead.addEventListener("change", () => map.setState({ onlyDead: dead.checked }));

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
    if (e.key === "Escape") closePanel();
    if (e.key === "0" && !(e.target instanceof HTMLInputElement)) map.resetView();
  });

  const m = data.meta;
  $("subtitle").textContent = `${m.companies.toLocaleString("en-US")} YC companies in ${m.clusters} clusters. Similar companies sit close together.`;
  const credit = $("credit");
  credit.replaceChildren(
    `Data: `, link(m.sources.companies, "yc-oss"), ` from YC's public directory, ${m.data_date}. Independent project, not affiliated with Y Combinator.`,
  );
}

loadData()
  .then(setup)
  .catch((err: unknown) => {
    $("subtitle").textContent = "Could not load the map data.";
    console.error(err);
  });
