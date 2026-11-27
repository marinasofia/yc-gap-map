"""Shared helpers: repo paths, config, logging."""

from __future__ import annotations

import http.client
import logging
import time
import urllib.request
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent


def load_config() -> dict:
    with open(ROOT / "pipeline" / "config.yaml", encoding="utf-8") as f:
        return yaml.safe_load(f)


def path(cfg: dict, key: str) -> Path:
    p = ROOT / cfg["paths"][key]
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def get_logger(name: str) -> logging.Logger:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s", datefmt="%H:%M:%S")
    return logging.getLogger(name)


def download(url: str, timeout: int = 120, max_bytes: int = 500_000_000, retries: int = 8) -> bytes:
    """Fetch url, resuming with Range requests when the connection drops early.

    Some proxies cut the connection a few KB before the end, and read() can return the
    short body without raising, so the total length is checked against Content-Length.
    """
    log = get_logger("download")
    buf = bytearray()
    total: int | None = None
    for attempt in range(1, retries + 1):
        headers = {"User-Agent": "yc-gap-map", "Accept-Encoding": "identity"}
        if buf:
            headers["Range"] = f"bytes={len(buf)}-"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as resp:
                if buf and resp.status != 206:
                    buf.clear()  # server ignored Range, start over
                if total is None or not buf:
                    length = resp.headers.get("Content-Length")
                    total = len(buf) + int(length) if length is not None else None
                if total is not None and total > max_bytes:
                    raise ValueError(f"{url} is larger than {max_bytes} bytes")
                try:
                    while chunk := resp.read(1 << 20):
                        buf += chunk
                        if len(buf) > max_bytes:
                            raise ValueError(f"{url} is larger than {max_bytes} bytes")
                except http.client.IncompleteRead as e:
                    buf += e.partial
            if total is None or len(buf) == total:
                return bytes(buf)
            if len(buf) > total:
                raise ValueError(f"{url} returned more bytes than Content-Length")
            log.info("short read for %s (%d of %d bytes), resuming", url.rsplit("/", 1)[-1], len(buf), total)
        except OSError as e:
            log.warning("attempt %d for %s failed: %s", attempt, url.rsplit("/", 1)[-1], type(e).__name__)
            time.sleep(attempt)
    raise OSError(f"could not download {url} after {retries} attempts")


def latest_raw(cfg: dict) -> Path:
    raw_dir = path(cfg, "raw_dir")
    files = sorted(raw_dir.glob("companies_*.json"))
    if not files:
        raise FileNotFoundError(f"No raw data in {raw_dir}. Run 01_fetch.py first.")
    return files[-1]


def match_labels(cfg: dict, log: logging.Logger | None = None) -> dict[int, dict]:
    """Map current cluster ids to labels in data/labels/clusters.json.

    Cluster ids change whenever the data changes, so each label keeps the slugs of its
    most central companies. A label goes to the current cluster that holds the most of
    them, greedily, if it holds at least labels.min_overlap. Returns {cluster: label}.
    """
    import json

    import pandas as pd

    labels_file = ROOT / cfg["paths"]["labels_dir"] / "clusters.json"
    if not labels_file.exists():
        return {}
    labels = json.loads(labels_file.read_text(encoding="utf-8"))
    members = pd.read_parquet(ROOT / cfg["paths"]["interim_dir"] / "clusters.parquet", columns=["slug", "cluster"])
    where = dict(zip(members["slug"], members["cluster"], strict=True))
    pairs = []
    for k, lab in enumerate(labels):
        hits = pd.Series([where.get(s, -1) for s in lab["sample_slugs"]])
        for c, n in hits[hits >= 0].value_counts().items():
            pairs.append((int(n), k, int(c)))
    pairs.sort(key=lambda p: (-p[0], p[1], p[2]))
    out: dict[int, dict] = {}
    used: set[int] = set()
    for n, k, c in pairs:
        if n < cfg["labels"]["min_overlap"] or k in used or c in out:
            continue
        out[c] = labels[k]
        used.add(k)
    if log:
        clusters = set(members["cluster"]) - {-1}
        moved = sum(c != lab["cluster"] for c, lab in out.items())
        log.info(
            "labels matched %d of %d clusters (%d renumbered), %d labels unused",
            len(out),
            len(clusters),
            moved,
            len(labels) - len(used),
        )
        for c in sorted(clusters - set(out)):
            log.warning("cluster %d has no label: rerun 05_label_export and label it", c)
    return out
