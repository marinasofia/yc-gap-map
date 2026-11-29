# 0006. Failure rates use mature cohorts only

**Context.** A 2024 company has had two years to fail and a 2012 company fourteen. Averaging across cohorts makes sectors full of young companies look healthy.

**Decision.** Failure, acquisition and exit rates count only companies whose batch is at least 5 years old. Groups with fewer than 30 such companies are not ranked. An early failure rate (share already inactive 2 to 4 years after the batch, minimum 10 companies) serves as a proxy for speed.

**Alternatives.**
- All companies: biased toward young sectors.
- Age standardization: weights each cohort to a reference age mix; better, planned.
- Survival analysis: the right tool, but needs shutdown dates the source does not provide (see 0007).

**Consequences.** Rates are comparable across sectors of different ages, at the cost of ignoring the newest companies.
