"""Project embeddings to 2D for the map and cluster them in a higher dimension UMAP space."""

from __future__ import annotations

import json

import numpy as np
import pandas as pd
from sklearn.cluster import HDBSCAN
from sklearn.neighbors import KNeighborsClassifier
from umap import UMAP

from common import get_logger, load_config, path


def soft_assign(space: np.ndarray, labels: np.ndarray, k: int, min_share: float) -> np.ndarray:
    """Give noise points the majority cluster of their k nearest core points, if clear enough."""
    core = labels >= 0
    out = labels.copy()
    if core.all() or not core.any():
        return out
    knn = KNeighborsClassifier(n_neighbors=k).fit(space[core], labels[core])
    proba = knn.predict_proba(space[~core])
    best = knn.classes_[proba.argmax(axis=1)]
    out[~core] = np.where(proba.max(axis=1) >= min_share, best, -1)
    return out


def cluster_stats(df: pd.DataFrame, vecs: np.ndarray) -> list[dict]:
    stats = []
    for cid, g in df[df["cluster"] >= 0].groupby("cluster"):
        core_idx = g.index[g["core"]]
        centroid = vecs[core_idx].mean(axis=0)
        centroid /= np.linalg.norm(centroid)
        status = g["status"].value_counts().to_dict()
        stats.append(
            {
                "cluster": int(cid),
                "size": len(g),
                "core_size": len(core_idx),
                "centroid": [round(float(v), 6) for v in centroid],
                "x": round(float(g["x"].median()), 4),
                "y": round(float(g["y"].median()), 4),
                "batch_first": g.loc[g["batch_sort"].idxmin(), "batch_short"],
                "batch_last": g.loc[g["batch_sort"].idxmax(), "batch_short"],
                "batch_year_median": float(g["batch_year"].median()),
                "status": {k: int(v) for k, v in status.items()},
            }
        )
    return stats


def main() -> None:
    log = get_logger("cluster")
    cfg = load_config()
    cc = cfg["cluster"]
    interim = path(cfg, "interim_dir")
    cols = ["id", "slug", "status", "batch_sort", "batch_short", "batch_year"]
    df = pd.read_parquet(interim / "companies.parquet", columns=cols)
    vecs = np.load(interim / "embeddings.npy")
    if len(vecs) != len(df):
        raise ValueError("embeddings.npy does not match companies.parquet. Rerun 03_embed.py.")

    log.info("UMAP 2D for the map")
    xy = UMAP(n_components=2, metric="cosine", random_state=cc["seed"], **cc["map_2d"]).fit_transform(vecs)
    log.info("UMAP %dD for clustering", cc["cluster_space"]["n_components"])
    space = UMAP(metric="cosine", random_state=cc["seed"], **cc["cluster_space"]).fit_transform(vecs)

    core_labels = HDBSCAN(**cc["hdbscan"]).fit_predict(space)
    labels = soft_assign(space, core_labels, **cc["soft_assign"])
    df["x"], df["y"] = xy[:, 0], xy[:, 1]
    df["cluster"], df["core"] = labels, core_labels >= 0
    n_clusters = int(labels.max()) + 1
    log.info(
        "%d clusters; strict noise %.0f%%, after soft assign %.0f%%",
        n_clusters,
        100 * (core_labels < 0).mean(),
        100 * (labels < 0).mean(),
    )

    df[["id", "slug", "x", "y", "cluster", "core"]].to_parquet(interim / "clusters.parquet", index=False)
    np.save(interim / "cluster_space.npy", space.astype(np.float32))
    stats = cluster_stats(df, vecs)
    (interim / "cluster_stats.json").write_text(json.dumps(stats), encoding="utf-8")
    sizes = sorted((s["size"] for s in stats), reverse=True)
    log.info("cluster sizes: largest %s, smallest %s", sizes[:5], sizes[-5:])


if __name__ == "__main__":
    main()
