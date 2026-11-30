"""Draw the 1200x630 link preview image (site/public/og.png) from the site data.

Run on demand after a data refresh: uv run python scripts/make_og_image.py
Uses matplotlib from the notebooks dependency group. Falls back to the default font when
Helvetica Neue is not installed, so it also runs on Linux.
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "site" / "public" / "data"
OUT = ROOT / "site" / "public" / "og.png"

STATUS_COLORS = {"Active": "#3f9d73", "Acquired": "#4a7fc1", "Public": "#f2a600", "Inactive": "#bdbdbd"}
BG, INK, MUTED, ACCENT = "#fafaf8", "#1d1d1f", "#6e6e73", "#e8553a"


def main() -> None:
    c = json.loads((DATA / "companies.json").read_text(encoding="utf-8"))
    m = json.loads((DATA / "metrics.json").read_text(encoding="utf-8"))
    k = m["kpis"]
    social = next((r for r in m["dying_sectors"] if r["name"] == "Social"), m["dying_sectors"][0])
    rising = m["rising"][0]

    if "Helvetica Neue" in font_manager.get_font_names():
        plt.rcParams["font.family"] = "Helvetica Neue"

    fig = plt.figure(figsize=(12, 6.3), dpi=100, facecolor=BG)

    # The map on the right, dead companies underneath so the living ones read on top.
    ax = fig.add_axes((0.55, 0.06, 0.43, 0.88))
    ax.set_facecolor(BG)
    ax.axis("off")
    order = sorted(range(len(c["x"])), key=lambda i: c["statuses"][c["status"][i]] != "Inactive")
    ax.scatter(
        [c["x"][i] for i in order],
        [c["y"][i] for i in order],
        s=2.2,
        linewidths=0,
        c=[STATUS_COLORS[c["statuses"][c["status"][i]]] for i in order],
    )

    # Headline and three numbers on the left.
    fig.text(0.05, 0.86, "YC GAP MAP", color=ACCENT, fontsize=15, fontweight="bold")
    fig.text(
        0.05,
        0.62,
        "Where YC companies die,\nand what's still missing",
        color=INK,
        fontsize=30,
        fontweight="bold",
        linespacing=1.15,
        va="bottom",
    )
    facts = [
        (f"{k['companies']:,}", "companies on one map"),
        (f"{round(social['failure_rate'] * 100)}%", f"of mature {social['name']} startups inactive"),
        (f"{rising['ratio']:.1f}x", f"growth in {rising['name']}"),
    ]
    for n, (value, label) in enumerate(facts):
        y = 0.46 - n * 0.115
        fig.text(0.05, y, value, color=INK, fontsize=24, fontweight="bold", va="center")
        fig.text(0.17, y, label, color=MUTED, fontsize=15, va="center")
    fig.text(0.05, 0.07, "Embeddings, density clustering and a tested dbt warehouse", color=MUTED, fontsize=12.5)

    fig.savefig(OUT, dpi=100, facecolor=BG)
    print(f"wrote {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
