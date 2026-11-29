# 0005. Labels follow clusters by sample company overlap

**Context.** HDBSCAN numbers clusters arbitrarily, so ids change whenever the data changes. Human readable names must survive a refresh.

**Decision.** Each label stores the slugs of its cluster's 15 most central companies. After a rerun, a label goes to the current cluster holding the most of them (at least 5), assigned greedily from the best overlap down, one label per cluster. Clusters left without a label are logged and listed in the refresh pull request.

**Alternatives.**
- Matching by centroid similarity: breaks when two similar clusters swap.
- Relabeling every run: names would change on every refresh and history would be unreadable.

**Consequences.** Names are stable across refreshes; genuinely new markets surface as unlabeled clusters for review. Labels are committed files validated against a schema, drafted with a language model from the exported samples.
