"""Compute the three gap types plus cluster momentum, and write candidates for labeling.

Outputs:
  data/interim/gaps_computed.json  every candidate with its numbers
  data/interim/gap_candidates.md   readable candidates; the kept ones are labeled in data/labels/gaps.json
"""

from __future__ import annotations

import importlib
import json

import numpy as np
import pandas as pd

from common import ROOT, get_logger, load_config, match_labels, path

embed = importlib.import_module("03_embed")
clean = importlib.import_module("02_clean")


def load(cfg):
    interim = path(cfg, "interim_dir")
    df = pd.read_parquet(
        interim / "companies.parquet", columns=["slug", "name", "one_liner", "status", "batch_short", "batch_sort", "batch_year"]
    )
    df = df.join(pd.read_parquet(interim / "clusters.parquet", columns=["cluster"]))
    vecs = np.load(interim / "embeddings.npy")
    stats = json.loads((interim / "cluster_stats.json").read_text(encoding="utf-8"))
    labels = match_labels(cfg)
    # Matched labels for dbt, keyed by the current cluster ids.
    pd.DataFrame(
        [{"cluster": c, "name": lab["name"], "description": lab["description"]} for c, lab in sorted(labels.items())],
        columns=["cluster", "name", "description"],
    ).to_parquet(interim / "cluster_names.parquet", index=False)
    names = {c: lab["name"] for c, lab in labels.items()}
    return df, vecs, stats, names


def company_ref(df, i, sim=None):
    r = {
        "slug": df.at[i, "slug"],
        "name": df.at[i, "name"],
        "one_liner": df.at[i, "one_liner"],
        "batch": df.at[i, "batch_short"],
        "status": df.at[i, "status"],
    }
    if sim is not None:
        r["similarity"] = round(float(sim), 3)
    return r


def bridges(df, vecs, stats, names, bc):
    ids = [s["cluster"] for s in stats]
    C = np.array([s["centroid"] for s in stats], dtype=np.float32)
    near_c = (vecs @ C.T >= bc["near_radius"]).sum(axis=0)
    rel = C @ C.T
    out = []
    for a in range(len(C)):
        for b in range(a + 1, len(C)):
            r = float(rel[a, b])
            if not bc["min_relatedness"] <= r <= bc["max_relatedness"]:
                continue
            mid = C[a] + C[b]
            mid /= np.linalg.norm(mid)
            others = np.delete(C @ mid, [a, b])
            if others.size and others.max() >= bc["max_midpoint_to_any_other_centroid"]:
                continue
            sims = vecs @ mid
            near = int((sims >= bc["near_radius"]).sum())
            valley = near / max(1, min(near_c[a], near_c[b]))
            top = np.argsort(-sims)[:8]
            out.append(
                {
                    "type": "bridge",
                    "id": f"bridge-{ids[a]}-{ids[b]}",
                    "clusters": [ids[a], ids[b]],
                    "cluster_names": [names.get(ids[a], str(ids[a])), names.get(ids[b], str(ids[b]))],
                    "relatedness": round(r, 3),
                    "near_midpoint": near,
                    "valley_ratio": round(valley, 3),
                    "score": round(r * (1 - min(valley, 1.0)), 4),
                    "nearest": [company_ref(df, i, sims[i]) for i in top],
                }
            )
    out = [g for g in out if g["score"] > 0]
    out.sort(key=lambda g: -g["score"])
    return out[: bc["top_n"]]


def graveyard(df, stats, names, gc):
    out = []
    for s in stats:
        g = df[df["cluster"] == s["cluster"]]
        dead = g[g["status"] == "Inactive"]
        if len(dead) < gc["min_dead"]:
            continue
        share = len(dead) / len(g)
        median_dead = float(dead["batch_year"].median())
        recent = g[g["batch_year"] >= gc["recent_from_year"]]
        recent_share = len(recent) / len(g)
        if share < gc["min_inactive_share"] or median_dead > gc["max_median_dead_year"] or recent_share > gc["max_recent_share"]:
            continue
        out.append(
            {
                "type": "graveyard",
                "id": f"graveyard-{s['cluster']}",
                "cluster": s["cluster"],
                "cluster_name": names.get(s["cluster"], str(s["cluster"])),
                "size": len(g),
                "inactive": len(dead),
                "inactive_share": round(share, 3),
                "median_dead_year": median_dead,
                "recent_companies": len(recent),
                "recent_share": round(recent_share, 3),
                "score": round(share * (1 - recent_share), 4),
                "dead": [company_ref(df, i) for i in dead.sort_values("batch_sort").index],
                "recent_active": [company_ref(df, i) for i in recent[recent["status"] == "Active"].index[:10]],
            }
        )
    out.sort(key=lambda g: -g["score"])
    return out


def unanswered(df, vecs, cfg, rc):
    doc = json.loads((ROOT / cfg["paths"]["rfs"]).read_text(encoding="utf-8"))
    reqs = doc["requests"]
    texts = [f"{r['title']}. {r['description'][:600]}" for r in reqs]
    R = embed.embed_texts(texts, cfg)
    sims = R @ vecs.T
    out, matches = [], []
    for k, r in enumerate(reqs):
        fb = clean.parse_batch(r["first_batch"])
        if fb is None:
            raise ValueError(f"bad first_batch {r['first_batch']} in {r['id']}")
        after = df["batch_sort"].to_numpy() >= fb["batch_sort"]
        s = sims[k]
        matched = after & (s >= rc["match_threshold"])
        idx_after = np.where(after)[0]
        closest = idx_after[np.argsort(-s[idx_after])][: rc["closest_n"]]
        before = np.where(~after & (s >= rc["match_threshold"]))[0]
        for i in np.where(s >= rc["match_threshold"])[0]:
            matches.append({"rfs_id": r["id"], "slug": df["slug"].iat[i], "similarity": round(float(s[i]), 4)})
        since = int(df.loc[after, "batch_short"].nunique())
        out.append(
            {
                "type": "rfs",
                "id": f"rfs-{r['id']}",
                "rfs_id": r["id"],
                "title": r["title"],
                "list": r["list"],
                "first_batch": r["first_batch"],
                "batches_since": since,
                "too_new": since < rc["min_batches_since"],
                "matches_after": int(matched.sum()),
                "matches_before": len(before),
                "score": round(1 / (1 + int(matched.sum())), 4),
                "closest": [company_ref(df, i, s[i]) for i in closest],
                "description": r["description"][:400],
            }
        )
    out.sort(key=lambda g: (g["too_new"], -g["score"], -g["batches_since"]))
    return out, pd.DataFrame(matches, columns=["rfs_id", "slug", "similarity"])


def momentum(df, stats, names, mc):
    per_year = df.groupby("batch_year").size()
    last = int(per_year.index.max())
    if per_year[last] < 0.5 * per_year.get(last - 1, 0):
        last -= 1  # the newest year has only its first batch so far
    years = list(range(last - mc["years"] + 1, last + 1))
    out = {}
    for s in stats:
        g = df[df["cluster"] == s["cluster"]]
        share = [(g["batch_year"] == y).sum() / per_year[y] for y in years]
        ratio = share[-1] / share[0] if share[0] > 0 else float("inf")
        label = "rising" if ratio >= mc["rising_ratio"] else "cooling" if ratio <= mc["cooling_ratio"] else "steady"
        if sum((g["batch_year"] == y).sum() for y in years) < mc["min_companies"]:
            label = "steady"
        out[s["cluster"]] = {
            "cluster": s["cluster"],
            "name": names.get(s["cluster"], str(s["cluster"])),
            "years": years,
            "counts": [int((g["batch_year"] == y).sum()) for y in years],
            "share": [round(float(x), 4) for x in share],
            "ratio": round(float(ratio), 3) if np.isfinite(ratio) else None,
            "trend": label,
        }
    return out


def fmt_company(c):
    sim = f" ({c['similarity']})" if "similarity" in c else ""
    return f"- {c['name']} [{c['batch']}, {c['status']}]{sim}: {c['one_liner'][:110]}"


def write_md(path_md, b, g, u, m):
    L = [
        "# Gap candidates",
        "",
        "Label each kept candidate in data/labels/gaps.json: title, pitch, why now,",
        "and nearest existing companies. Drop anything YC already clearly funds.",
        "",
    ]
    L += ["## A. Bridges (empty space between related clusters)", ""]
    for x in b:
        L += (
            [
                f"### {x['id']}: {x['cluster_names'][0]} + {x['cluster_names'][1]}",
                f"relatedness {x['relatedness']}, near midpoint {x['near_midpoint']}, "
                f"valley {x['valley_ratio']}, score {x['score']}",
                "nearest to midpoint:",
            ]
            + [fmt_company(c) for c in x["nearest"]]
            + [""]
        )
    L += ["## B. Graveyard clusters", ""]
    for x in g:
        L += [
            f"### {x['id']}: {x['cluster_name']}",
            f"{x['inactive']} of {x['size']} inactive ({x['inactive_share']:.0%}), "
            f"median dead batch year {x['median_dead_year']:.0f}, "
            f"{x['recent_companies']} funded since 2022, score {x['score']}",
            "dead companies:",
        ]
        L += [fmt_company(c) for c in x["dead"][:25]]
        if len(x["dead"]) > 25:
            L.append(f"- ... and {len(x['dead']) - 25} more")
        L += ["recent active:"] + [fmt_company(c) for c in x["recent_active"]] + [""]
    L += ["## C. Unanswered requests (fewest matching companies funded after posting)", ""]
    for x in [x for x in u if not x["too_new"]][:45]:
        L += (
            [
                f"### {x['id']}: {x['title']} ({x['list']}, from {x['first_batch']})",
                f"matches after posting {x['matches_after']}, before {x['matches_before']}, batches since {x['batches_since']}",
                f"> {x['description'][:300]}",
                "closest after posting:",
            ]
            + [fmt_company(c) for c in x["closest"]]
            + [""]
        )
    L += ["## D. Momentum", ""]
    for trend in ("rising", "cooling"):

        def key(v, trend=trend):
            return -(v["ratio"] or 99) if trend == "rising" else (v["ratio"] or 0)

        rows = sorted((v for v in m.values() if v["trend"] == trend), key=key)
        L.append(f"{trend}: " + ", ".join(f"{v['name']} ({v['counts']})" for v in rows))
    path_md.write_text("\n".join(L) + "\n", encoding="utf-8")


def main() -> None:
    log = get_logger("gaps")
    cfg = load_config()
    gc = cfg["gaps"]
    df, vecs, stats, names = load(cfg)
    b = bridges(df, vecs, stats, names, gc["bridges"])
    g = graveyard(df, stats, names, gc["graveyard"])
    u, rfs_matches = unanswered(df, vecs, cfg, gc["rfs"])
    m = momentum(df, stats, names, gc["momentum"])
    interim = path(cfg, "interim_dir")
    (interim / "gaps_computed.json").write_text(
        json.dumps({"bridges": b, "graveyard": g, "rfs": u, "momentum": list(m.values())}, ensure_ascii=False), encoding="utf-8"
    )
    write_md(interim / "gap_candidates.md", b, g, u, m)
    # Every company to RFS pair above the match threshold, before or after posting, for dbt.
    rfs_matches.to_parquet(interim / "rfs_matches.parquet", index=False)
    trends = pd.Series([v["trend"] for v in m.values()]).value_counts().to_dict()
    judged = [x for x in u if not x["too_new"]]
    log.info(
        "%d bridges, %d graveyard clusters, %d RFS judged (%d with no match, %d too new), momentum %s",
        len(b),
        len(g),
        len(judged),
        sum(x["matches_after"] == 0 for x in judged),
        len(u) - len(judged),
        trends,
    )


if __name__ == "__main__":
    main()
