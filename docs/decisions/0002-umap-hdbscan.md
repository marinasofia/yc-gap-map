# 0002. HDBSCAN on a 12D UMAP projection, 2D only for display

**Context.** Companies need to be grouped into markets without knowing how many markets exist, and shown on a 2D map.

**Decision.** Reduce the embeddings twice with UMAP (cosine, fixed seed): to 2D for the map and to 12D for clustering. Cluster the 12D points with HDBSCAN (leaf selection, minimum cluster size 15), then give noise points the majority cluster of their 15 nearest core neighbors when at least 60% agree.

**Alternatives.**
- k-means: needs a cluster count up front, assumes round clusters of similar size, and forces outliers into a cluster.
- Clustering the 2D map directly: two dimensions distort distances too much.
- HDBSCAN on the raw 384D vectors: density estimates degrade in high dimensions.
- HDBSCAN with the default excess of mass selection: produced two giant clusters on this data.

**Consequences.** 63 clusters with 5% of companies left as noise. Rerunning with three other seeds gives an adjusted Rand index of 0.77 to 0.80 against the committed clustering and 65 to 70 clusters, so the broad structure is stable while the smallest clusters merge or split. Silhouette in the original embedding space is low (0.03 against −0.07 for random labels), which is typical for short text embeddings with overlapping markets. Measured in `reports/cluster_quality.json`.
