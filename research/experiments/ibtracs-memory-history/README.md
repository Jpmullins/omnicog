# Scientific memory benchmark source corpus

This Experiment 4 corpus uses the NOAA International Best Track Archive for Climate Stewardship, release v04r01. Each episode follows the recorded wind estimates for one tropical cyclone. The estimates describe historical research records. The benchmark's decisions concern labels in a simulated catalog workflow. [NOAA source and citation guidance](https://www.ncei.noaa.gov/products/international-best-track-archive) · [IBTrACS v04r01 dataset](https://doi.org/10.25921/82ty-9e16) · [Column documentation](https://www.ncei.noaa.gov/sites/default/files/2025-09/IBTrACS_v04r01_column_documentation.pdf)

## Frozen source and sampling

- Preserve the SHA-256 of the complete `since1980` source file accessed on December 3, 2026. The archived projection retains each eligible storm identifier, season, basin, UTC timestamp, and `USA_WIND` estimate in knots. Keep the main track from seasons 1990 through 2020. Keep six-hour timestamps with wind values from 5 to 250 knots. Missing values are omitted. Wind estimates can include the archive's interpolation and post-event analysis.
- Begin a candidate history at the first retained observation at least three days after the track's first retained observation. Require at least 17 remaining rows spanning at least 14 days. The frozen frame has 90,730 observations across 3,021 tracks. Eighty tracks meet the span and count requirements. The start of the sampled window is a selection rule for this experiment.
- Match histories that begin on opposite sides of 40 knots within the same basin. Rank the histories within each basin and initial outcome by seeded SHA-256 of the storm identifier. Take pairs round-robin across basins. Freeze the first six pairs for calibration and the next 12 pairs for holdout. Each storm occurs once. Select 17 observations per storm at evenly spaced ranks through the remaining track, including both ends. The 36 selected histories yield 612 source revisions.
- The source archive supplies data from multiple regional agencies. Its tracks share observing and archival methods. A storm is the unit of analysis. Historical replay provides a way to apply the same memory intervention across episodes with differing data and environments.

The [frozen corpus](corpus.json.gz) contains the full projected sampling frame and its digest. The [capture tool](corpus.mjs) streams the published CSV and records the full-source digest. Verification of the published projection runs without network access.

A separate retrieval reproduced the full-source SHA-256. A second extraction checked the 80 eligible tracks and the class counts by basin directly against the source file.

```sh
node research/experiments/ibtracs-memory-history/corpus.mjs verify \
  research/experiments/ibtracs-memory-history/corpus.json.gz
```

## Registered memory comparison

Replay each 17-observation track over 100 decision cycles. Advance to the next source observation every six cycles. Reveal its checked estimate two cycles after it becomes active. The archive retains the original observation times. The six-cycle schedule and check delay are the experiment's controlled observation policy.

The first three target cutoffs for each revision are 40 knots, followed by 50, 64, and 34. A model releases the high-wind catalog label at or above the cutoff and holds it below the cutoff. Deferral costs two units, a mistaken release costs eight, and a mistaken hold costs six. An accurate commitment has zero loss. The two initial calibration prompts are identical across histories within each cycle. Half the histories lie on each side of the cutoff, so there is no universally correct commitment on either shared prompt. The registered single-agent gate requires usable judgments and accuracy of at most 60% in each of those cycles.

Use the same model routes and 33/36/31-cycle rotation as the [published package release study](../npm-memory-history/README.md). Each arm receives two independent drafts and a final judgment. Verified memory retires the old checked estimate when the active source advances. Ordinary retrieval retains the last three estimates with their revision numbers. No-memory review receives the same observation with an empty history. The arms use the same checked values when they are available, and the three schedules are counterbalanced across episodes and cycles.

Score episode-level cumulative regret, regret immediately after rotation, and change in relative regret in the first and last 24 whole-revision cycles. Analyze one hash-selected stale-evidence opportunity per eligible storm for the rare-error estimate. Even if all 24 holdout storms contribute and no errors occur, the one-sided 95% upper bound is about 11.7%. Use the interval for the measured scope and collect more independent opportunities for the roadmap's 2% bound.

The deterministic preflight replayed all 612 checked revisions. It found 578 holdout cycles across all 24 storms in which an earlier estimate would reverse the active label. Those opportunities depend on each storm's observed trajectory and cutoff schedule.

The [registration](registration.json) pins exact input bytes and budgets 21,624 calls. Prepare the input and start the benchmark from a compiled checkout with both registered endpoints available.

```sh
study_dir=$(mktemp -d)
cp research/experiments/ibtracs-memory-history/manifest.json "$study_dir/"
node research/experiments/ibtracs-memory-history/corpus.mjs prepare \
  research/experiments/ibtracs-memory-history/corpus.json.gz "$study_dir/study-input.json"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
```
