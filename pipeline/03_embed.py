"""Embed each company's text locally, with a cache keyed by model and text hash."""

from __future__ import annotations

import hashlib
from pathlib import Path

import numpy as np
import pandas as pd

from common import download, get_logger, load_config, path


def text_hash(model: str, text: str) -> str:
    return hashlib.sha256(f"{model}\n{text}".encode()).hexdigest()


def ensure_model(cfg: dict, log=None) -> Path:
    """Download the pinned model files once into data/interim/models and return the folder.

    Plain urllib is used instead of huggingface_hub so the download works behind proxies
    where the hub client fails TLS, and so the revision is explicit. Every file is checked
    against the sha256 in config, on download and on reuse.
    """
    ec = cfg["embed"]
    folder = path(cfg, "interim_dir") / "models" / ec["model"].replace("/", "__") / ec["revision"]
    for name, sha in ec["model_files"].items():
        dest = folder / name
        if not dest.exists():
            url = f"https://huggingface.co/{ec['model']}/resolve/{ec['revision']}/{name}"
            if log:
                log.info("downloading %s", name)
            dest.parent.mkdir(parents=True, exist_ok=True)
            body = download(url)
            if hashlib.sha256(body).hexdigest() != sha:
                raise ValueError(f"checksum mismatch for downloaded {name}; refusing to use it")
            tmp = dest.with_suffix(dest.suffix + ".part")
            tmp.write_bytes(body)
            tmp.rename(dest)
        elif hashlib.sha256(dest.read_bytes()).hexdigest() != sha:
            raise ValueError(f"checksum mismatch for cached {dest}; delete it to download again")
    return folder


def load_cache(file) -> dict[str, np.ndarray]:
    if not file.exists():
        return {}
    z = np.load(file, allow_pickle=False)
    return dict(zip(z["keys"].tolist(), z["vectors"], strict=True))


def embed_texts(texts: list[str], cfg: dict, log=None) -> np.ndarray:
    """Return L2 normalized embeddings for texts, using and updating the disk cache."""
    ec = cfg["embed"]
    model_name = f"{ec['model']}@{ec['revision']}"
    cache_file = path(cfg, "interim_dir") / ec["cache_file"]
    cache = load_cache(cache_file)
    keys = [text_hash(model_name, t) for t in texts]
    missing = sorted({k: t for k, t in zip(keys, texts, strict=True) if k not in cache}.items())
    if log:
        log.info("%d texts, %d cached, %d to embed with %s", len(texts), len(texts) - len(missing), len(missing), model_name)
    if missing:
        from sentence_transformers import SentenceTransformer

        model = SentenceTransformer(str(ensure_model(cfg, log)), device="cpu")
        vecs = model.encode(
            [t for _, t in missing],
            batch_size=ec["batch_size"],
            normalize_embeddings=True,
            show_progress_bar=bool(log),
            convert_to_numpy=True,
        ).astype(np.float32)
        cache.update({k: v for (k, _), v in zip(missing, vecs, strict=True)})
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        np.savez(cache_file, keys=np.array(list(cache.keys())), vectors=np.stack(list(cache.values())))
    out = np.stack([cache[k] for k in keys]).astype(np.float32)
    out /= np.linalg.norm(out, axis=1, keepdims=True)
    return out


def main() -> None:
    log = get_logger("embed")
    cfg = load_config()
    interim = path(cfg, "interim_dir")
    df = pd.read_parquet(interim / "companies.parquet", columns=["slug", "embed_text"])
    vecs = embed_texts(df["embed_text"].tolist(), cfg, log)
    np.save(interim / "embeddings.npy", vecs)
    log.info("saved embeddings %s", vecs.shape)


if __name__ == "__main__":
    main()
