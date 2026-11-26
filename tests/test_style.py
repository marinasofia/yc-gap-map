"""Repo rule: no em dashes or en dashes in any text file we write."""

import subprocess

from conftest import ROOT

TEXT = (".py", ".sql", ".yml", ".yaml", ".md", ".ts", ".css", ".html", ".toml", ".json")
# Third party text (company descriptions, RFS quotes) and generated files are exempt.
SKIP = ("site/package-lock.json", "data/rfs.json", "site/public/data/", "site/public/dbt-docs/")


def test_no_em_or_en_dashes():
    files = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"], cwd=ROOT,
                           capture_output=True, text=True, check=True).stdout.split()
    bad = []
    for f in files:
        if f.endswith(TEXT) and not f.startswith(SKIP):
            text = (ROOT / f).read_text(encoding="utf-8", errors="ignore")
            if "\u2014" in text or "\u2013" in text:
                bad.append(f)
    assert not bad, bad
