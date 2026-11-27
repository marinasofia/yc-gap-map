"""Download all YC companies from yc-oss and save them with a date stamp."""

from __future__ import annotations

import datetime as dt
import json

from common import download, get_logger, load_config, path

REQUIRED = {"id", "name", "slug", "batch", "status"}


def main() -> None:
    log = get_logger("fetch")
    cfg = load_config()
    fc = cfg["fetch"]
    body = download(fc["url"], fc["timeout_seconds"], fc["max_bytes"], fc["retries"])

    data = json.loads(body)
    if not isinstance(data, list) or not data:
        raise ValueError("Expected a non empty JSON list of companies")
    bad = [i for i, c in enumerate(data) if not isinstance(c, dict) or not c.keys() >= REQUIRED]
    if bad:
        raise ValueError(f"{len(bad)} records missing required fields, first at index {bad[0]}")

    out = path(cfg, "raw_dir") / f"companies_{dt.date.today().isoformat()}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(body)
    log.info("saved %d companies (%.1f MB) to %s", len(data), len(body) / 1e6, out.name)


if __name__ == "__main__":
    main()
