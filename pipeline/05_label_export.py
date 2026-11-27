"""Write cluster samples to a Markdown file used to name each cluster.

Names are drafted with a language model from these samples, reviewed, and stored in
data/labels/clusters.json, where 08_build_site_data.py validates them. Each label stores the slugs
of its cluster's central companies, so later runs can match labels to new cluster ids.
"""

from __future__ import annotations

import json
from collections import Counter

import numpy as np
import pandas as pd

from common import get_logger, load_config, path

SAMPLE = 15


def main() -> None:
    log = get_logger("label_export")
    cfg = load_config()
    interim = path(cfg, "interim_dir")
    df = pd.read_parquet(interim / "companies.parquet", columns=["slug", "name", "one_liner", "tags"])
    df = df.join(pd.read_parquet(interim / "clusters.parquet", columns=["cluster"]))
    vecs = np.load(interim / "embeddings.npy")
    stats = json.loads((interim / "cluster_stats.json").read_text(encoding="utf-8"))

    lines = [
        "# Cluster samples",
        "",
        f"{len(stats)} clusters. For each: size, status mix, batch range, top tags, and the",
        f"{SAMPLE} companies closest to the centroid. Name each cluster in two to four specific words.",
        "",
    ]
    samples = {}
    for s in stats:
        g = df[df["cluster"] == s["cluster"]]
        sim = vecs[g.index] @ np.array(s["centroid"], dtype=np.float32)
        top = g.index[np.argsort(-sim)][:SAMPLE]
        tags = Counter(t for ts in g["tags"] for t in ts).most_common(6)
        status = ", ".join(f"{k} {v}" for k, v in sorted(s["status"].items(), key=lambda kv: -kv[1]))
        samples[s["cluster"]] = df.loc[top, "slug"].tolist()
        lines += [
            f"## Cluster {s['cluster']}",
            f"size {s['size']} | {status} | {s['batch_first']} to {s['batch_last']}",
            f"tags: {', '.join(f'{t} ({n})' for t, n in tags)}",
            "",
        ]
        lines += [f"- {df.at[i, 'name']}: {df.at[i, 'one_liner'][:120]}" for i in top]
        lines.append("")

    out = interim / "cluster_samples.md"
    out.write_text("\n".join(lines), encoding="utf-8")
    (interim / "cluster_sample_slugs.json").write_text(json.dumps(samples), encoding="utf-8")
    log.info("wrote samples for %d clusters to %s", len(stats), out.name)


if __name__ == "__main__":
    main()
