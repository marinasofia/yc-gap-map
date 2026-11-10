"""Rebuild all data from scratch: run every numbered pipeline step in order."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main() -> None:
    steps = sorted(HERE.glob("[0-9][0-9]_*.py"))
    for step in steps:
        print(f"\n== {step.name}", flush=True)
        subprocess.run([sys.executable, str(step)], cwd=HERE, check=True)


if __name__ == "__main__":
    main()
