# 0009. Market verdicts from shrunk rates and a share trend with intervals

**Context.** The findings were true for YC as a whole but did not tell anyone what to do about a specific market. Ranking markets by raw failure rate rewards small markets for luck, and the momentum label compares two endpoint years with no sense of noise.

**Decision.** Every market gets a verdict from two estimates with 95% intervals. Failure and exit rates are shrunk toward the YC average with a beta prior fitted by the method of moments (empirical Bayes). The share trend is a quasi binomial regression over the last six full batch years. A market differs from YC, or is rising or cooling, only when its interval excludes the average or no change. The SQL computes the shrinkage and Python recomputes it and must match.

**Alternatives.**
- Raw rates with a minimum group size: hides small markets entirely instead of weighting their evidence.
- A hierarchical model fitted by MCMC: more exact intervals, but a heavy dependency for little change at these sizes.
- Per market survival curves: about 5 shutdowns per market in the status history, too few.
- Replacing the endpoint momentum label: it is reconciled and golden tested, so it stays, and the page shows where the two disagree.

**Consequences.** Verdicts are honest about small markets and can be explained in one sentence each. They inherit the limits of mature cohort rates (no exact ages) and of multiple comparisons across 63 markets.
