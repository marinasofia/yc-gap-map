# 0004. A static site with precomputed JSON, no backend

**Context.** The site must be free to host, fast, and safe to leave running without maintenance.

**Decision.** Precompute everything into compact JSON (columnar arrays, under 1 MB for all companies) and serve a TypeScript and Canvas app from GitHub Pages. Filters and overview numbers are recomputed in the browser with the same definitions as the dbt marts.

**Alternatives.**
- A server with a database: richer queries, but costs money and needs patching.
- A BI tool embed: quick, but cannot draw a 6,000 point interactive map with custom linked views.

**Consequences.** No server to secure. All text is inserted with `textContent`, URLs are validated twice, and a strict Content Security Policy blocks third party scripts. Data updates ship as reviewed pull requests from the monthly refresh.
