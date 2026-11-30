"""Evaluate request matching against a labeled set of company and request pairs.

Matching (06_gaps.unanswered) says a company answers a Request for Startups when the cosine
similarity of their embeddings is at least gaps.rfs.match_threshold. This measures how often
that is right and how many true answers it misses, so the threshold is chosen from evidence.

Two steps, run on demand:
  uv run python pipeline/eval_rfs_matching.py sample   write data/labels/rfs_eval.csv to label
  uv run python pipeline/eval_rfs_matching.py score    write reports/rfs_matching_eval.json

Sampling is stratified by similarity: the same number of pairs from each similarity band, so
the bands near the threshold are well covered. Scores are then reweighted by how many pairs
each band holds in the full population, which turns per band precision into population
estimates of precision and recall at every candidate threshold.

Scoring recomputes similarity with the configured embedding model, so the same labels can
compare models: change embed.model and run score again.
"""

from __future__ import annotations

import importlib
import json
import sys

import numpy as np
import pandas as pd

from common import ROOT, get_logger, load_config, path

embed = importlib.import_module("03_embed")

LABELS = ROOT / "data" / "labels" / "rfs_eval.csv"
REPORT = ROOT / "reports" / "rfs_matching_eval.json"
# Band edges. Pairs below the first edge are not sampled (nearly a million of them, almost
# all unrelated); recall is therefore measured among pairs at or above it.
EDGES = [0.20, 0.25, 0.30, 0.35, 0.40, 0.425, 0.45, 0.475, 0.50, 0.55, 1.01]
PER_BAND = 18
SEED = 11
BOOTSTRAP = 2000


def similarities(cfg) -> tuple[pd.DataFrame, list[dict], np.ndarray]:
    interim = path(cfg, "interim_dir")
    df = pd.read_parquet(interim / "companies.parquet", columns=["slug", "name", "one_liner", "long_description", "embed_text"])
    reqs = json.loads((ROOT / cfg["paths"]["rfs"]).read_text(encoding="utf-8"))["requests"]
    # Through the cache, so this is instant for the pipeline's model and embeds once for another.
    vecs = embed.embed_texts(df["embed_text"].tolist(), cfg)
    r = embed.embed_texts([f"{q['title']}. {q['description'][:600]}" for q in reqs], cfg)
    return df, reqs, r @ vecs.T


def band_of(s: np.ndarray) -> np.ndarray:
    return np.digitize(s, EDGES) - 1  # -1 below the first edge, len(EDGES)-1 above the last


def population(sims: np.ndarray) -> np.ndarray:
    """Pairs per band in the full request x company population."""
    b = band_of(sims.ravel())
    return np.array([(b == k).sum() for k in range(len(EDGES) - 1)])


def sample(cfg, log) -> None:
    if LABELS.exists():
        raise SystemExit(f"{LABELS.name} exists; delete it on purpose to resample")
    df, reqs, sims = similarities(cfg)
    rng = np.random.default_rng(SEED)
    b = band_of(sims)
    rows = []
    for k in range(len(EDGES) - 1):
        qi, ci = np.where(b == k)
        pick = rng.choice(len(qi), size=min(PER_BAND, len(qi)), replace=False)
        for j in pick:
            rows.append({"rfs_id": reqs[qi[j]]["id"], "slug": df["slug"].iat[ci[j]], "label": ""})
    out = pd.DataFrame(rows).sample(frac=1, random_state=SEED)  # shuffled, so bands are not visible while labeling
    out.to_csv(LABELS, index=False, lineterminator="\n")
    log.info("wrote %d pairs to %s; fill label with 1 (answers the request) or 0", len(out), LABELS.name)


def score(cfg, log) -> dict:
    lab = pd.read_csv(LABELS)
    if lab["label"].isna().any():
        raise SystemExit(f"{int(lab['label'].isna().sum())} pairs still unlabeled")
    df, reqs, sims = similarities(cfg)
    qpos = {q["id"]: k for k, q in enumerate(reqs)}
    cpos = {s: k for k, s in enumerate(df["slug"])}
    lab["similarity"] = [float(sims[qpos[q], cpos[s]]) for q, s in zip(lab["rfs_id"], lab["slug"], strict=True)]
    lab["band"] = band_of(lab["similarity"].to_numpy())
    lab = lab[(lab["band"] >= 0) & (lab["band"] < len(EDGES) - 1)]

    pop = population(sims)
    bands = []
    for k in range(len(EDGES) - 1):
        g = lab[lab["band"] == k]
        rate = float(g["label"].mean()) if len(g) else 0.0
        bands.append(
            {
                "low": EDGES[k],
                "high": min(EDGES[k + 1], 1.0),
                "pairs_in_population": int(pop[k]),
                "labeled": len(g),
                "positives": int(g["label"].sum()),
                "positive_rate": round(rate, 3),
            }
        )
    est_all = np.array([b["pairs_in_population"] for b in bands], dtype=float)
    rates = np.array([b["positive_rate"] for b in bands])

    def curves(rate: np.ndarray) -> np.ndarray:
        """Precision, recall and F1 at each threshold, from per band positive rates."""
        pos = est_all * rate
        out = []
        for k in range(1, len(EDGES) - 1):
            tp, flagged, total = pos[k:].sum(), est_all[k:].sum(), pos.sum()
            p = tp / flagged if flagged else 0.0
            r = tp / total if total else 0.0
            out.append((p, r, 2 * p * r / (p + r) if p + r else 0.0))
        return np.array(out)

    # Bootstrap: resample the labeled pairs within each band, so the intervals show how much
    # 18 labels per band can pin down.
    rng = np.random.default_rng(SEED)
    groups = [lab.loc[lab["band"] == k, "label"].to_numpy() for k in range(len(EDGES) - 1)]
    boots = np.array(
        [curves(np.array([rng.choice(g, len(g)).mean() if len(g) else 0.0 for g in groups])) for _ in range(BOOTSTRAP)]
    )
    lo, hi = np.percentile(boots, [2.5, 97.5], axis=0)
    point = curves(rates)
    thresholds = []
    for k, t in enumerate(EDGES[1:-1]):
        thresholds.append(
            {
                "threshold": t,
                "precision": round(float(point[k, 0]), 3),
                "precision_ci": [round(float(lo[k, 0]), 3), round(float(hi[k, 0]), 3)],
                "recall": round(float(point[k, 1]), 3),
                "recall_ci": [round(float(lo[k, 1]), 3), round(float(hi[k, 1]), 3)],
                "f1": round(float(point[k, 2]), 3),
                "pairs_flagged": int(est_all[k + 1 :].sum()),
            }
        )
    best = max(thresholds, key=lambda r: r["f1"])
    current = cfg["gaps"]["rfs"]["match_threshold"]
    report = {
        "model": cfg["embed"]["model"],
        "labeled_pairs": len(lab),
        "positives": int(lab["label"].sum()),
        "current_threshold": current,
        "best_f1_threshold": best["threshold"],
        "note": f"Recall is among pairs with similarity of at least {EDGES[0]}.",
        "bands": bands,
        "thresholds": thresholds,
    }
    REPORT.parent.mkdir(exist_ok=True)
    REPORT.write_text(json.dumps(report, indent=1), encoding="utf-8")
    for r in thresholds:
        mark = " <- current" if abs(r["threshold"] - current) < 1e-9 else ""
        log.info(
            "t=%.3f precision %.2f (%.2f to %.2f) recall %.2f (%.2f to %.2f) F1 %.2f%s",
            r["threshold"],
            r["precision"],
            *r["precision_ci"],
            r["recall"],
            *r["recall_ci"],
            r["f1"],
            mark,
        )
    log.info("best F1 at %.3f; current %.3f; wrote %s", best["threshold"], current, REPORT.relative_to(ROOT))
    return report


def main() -> None:
    log = get_logger("rfs_eval")
    cfg = load_config()
    {"sample": sample, "score": score}[sys.argv[1] if len(sys.argv) > 1 else "score"](cfg, log)


if __name__ == "__main__":
    main()
