# 0001. Local sentence embeddings with a pinned model

**Context.** Similarity between companies drives the map, the clusters and every gap type. The project must run for free and rebuild identically.

**Decision.** Embed each company's text with `sentence-transformers/all-MiniLM-L6-v2`, run locally on CPU, pinned to a Hugging Face commit. Vectors are L2 normalized and cached by a hash of model, revision and text.

**Alternatives.**
- Hosted embedding APIs: better quality, but cost money per rebuild and the model can change without notice.
- `bge-small-en-v1.5`: stronger on benchmarks at similar size. Kept as a config switch; a side by side comparison is planned.
- TF-IDF: free and transparent, but misses synonyms ("payroll" and "salary software" share no words).

**Consequences.** A full rebuild embeds 6,331 texts in a few minutes on a laptop and reruns are near instant. Quality is good for short descriptions and weaker for long, jargon heavy ones.
