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
