"""Measure cluster quality and stability, and write reports/cluster_quality.json.

Not part of run_all: it reruns UMAP several times, so it is run on demand (make evaluate).

1. Noise: share of companies HDBSCAN leaves unclustered, before and after soft assignment.
2. Separation: silhouette score in the 12D clustering space and, more strictly, in the
   original embedding space with cosine distance (UMAP space flatters every clustering).
3. Stability: rerun the same pipeline with other random seeds and compare with the
   committed clustering using the adjusted Rand index (1 = identical, 0 = chance).
4. A baseline: silhouette of random labels with the same cluster sizes, so the scores
   above have something to be compared with.
"""

from __future__ import annotations

import importlib
import json

import numpy as np
import pandas as pd
from sklearn.cluster import HDBSCAN
from sklearn.metrics import adjusted_rand_score, silhouette_score
from umap import UMAP

from common import ROOT, get_logger, load_config, path

cluster = importlib.import_module("04_cluster")

SEEDS = [7, 13, 21]
SAMPLE = 3000  # silhouette is O(n^2); a fixed random sample keeps it fast and repeatable


def run_once(vecs: np.ndarray, cc: dict, seed: int) -> np.ndarray:
    space = UMAP(metric="cosine", random_state=seed, **cc["cluster_space"]).fit_transform(vecs)
    core = HDBSCAN(**cc["hdbscan"]).fit_predict(space)
    return cluster.soft_assign(space, core, **cc["soft_assign"])


def silhouette(x: np.ndarray, labels: np.ndarray, metric: str, rng: np.random.Generator) -> float:
    idx = np.where(labels >= 0)[0]
    if len(idx) > SAMPLE:
        idx = rng.choice(idx, SAMPLE, replace=False)
    return float(silhouette_score(x[idx], labels[idx], metric=metric))


def main() -> None:
    log = get_logger("evaluate")
    cfg = load_config()
    cc = cfg["cluster"]
    interim = path(cfg, "interim_dir")
    vecs = np.load(interim / "embeddings.npy")
    space = np.load(interim / "cluster_space.npy")
    ref = pd.read_parquet(interim / "clusters.parquet", columns=["cluster", "core"])
    labels = ref["cluster"].to_numpy()
    rng = np.random.default_rng(0)

    shuffled = rng.permutation(labels[labels >= 0])
    random_labels = labels.copy()
    random_labels[labels >= 0] = shuffled

    report: dict = {
        "companies": len(labels),
        "clusters": int(labels.max()) + 1,
        "noise_share_strict": round(float((~ref["core"]).mean()), 4),
        "noise_share_final": round(float((labels < 0).mean()), 4),
        "silhouette_cluster_space": round(silhouette(space, labels, "euclidean", rng), 4),
        "silhouette_embedding_cosine": round(silhouette(vecs, labels, "cosine", rng), 4),
        "silhouette_random_labels_cosine": round(silhouette(vecs, random_labels, "cosine", rng), 4),
        "stability": [],
    }

    for seed in SEEDS:
        log.info("rerunning with seed %d", seed)
        other = run_once(vecs, cc, seed)
        both = (labels >= 0) & (other >= 0)
        report["stability"].append(
            {
                "seed": seed,
                "clusters": int(other.max()) + 1,
                "adjusted_rand_index": round(float(adjusted_rand_score(labels[both], other[both])), 4),
                "share_clustered_in_both": round(float(both.mean()), 4),
            }
        )
    aris = [s["adjusted_rand_index"] for s in report["stability"]]
    report["stability_ari_mean"] = round(float(np.mean(aris)), 4)
    report["stability_ari_min"] = round(float(np.min(aris)), 4)

    out = ROOT / "reports" / "cluster_quality.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    log.info(
        "silhouette (cosine, embedding space) %.3f vs %.3f for random labels; seed stability ARI mean %.3f, min %.3f",
        report["silhouette_embedding_cosine"],
        report["silhouette_random_labels_cosine"],
        report["stability_ari_mean"],
        report["stability_ari_min"],
    )


if __name__ == "__main__":
    main()
