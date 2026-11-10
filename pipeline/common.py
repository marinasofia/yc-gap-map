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
