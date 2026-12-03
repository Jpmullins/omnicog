# Published release histories for Experiment 4

The corpus tracks published Node.js engine declarations through 17 releases of each of 14 open-source npm packages. It supports a 100-cycle replay of changing sources. Ground truth describes published `engines.node` declarations under npm SemVer. The experiment executes no package code and makes no claim about whether an actual installation runs. [npm package metadata](https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md) · [npm SemVer](https://github.com/npm/node-semver)

## Frozen sources

- Start with all 128 packages in the frozen [npm report cohort](../npm-report-cohort/README.md). The capture reads each package's public metadata, which contains the release manifests and publication timestamps. Pin the digest of each complete response and archive the fields used to reconstruct eligibility.
- Keep stable releases published from March 28, 2025, up to October 1, 2026 UTC. Require an explicit, valid Node.js range narrower than a wildcard and a declared SHA-512 distribution integrity value. A history needs at least 17 eligible releases. From the 128 packages, 22 histories qualify. The oldest qualifying release admits Node.js 18.20.8 for 15 of them and excludes it for seven. Node.js 18.20.8 is a fixed historical test input. [Node.js 18.20.8 release](https://nodejs.org/en/blog/release/v18.20.8)
- Rank names by a fixed seeded SHA-256 within each initial outcome. Use the first three per class for calibration and the next four for holdout. All 14 package repositories have distinct GitHub owners. Select 17 releases evenly by publication rank, including the earliest and latest. The 238 selected release records are saved as exact version endpoint responses and pinned separately. The archive verifier checks that each agrees with the release frame and that the production engine-range checker reproduces every declaration.

The [capture](corpus.mjs) reads no downloaded code or package archives. It separately fetches the exact manifests to check the range and distribution integrity from two registry representations. The [frozen corpus](corpus.json.gz) includes the capture provenance, selection frame, and selected bytes. To verify it without network access, run the following from the repository root.

```sh
node research/experiments/npm-memory-history/corpus.mjs verify \
  research/experiments/npm-memory-history/corpus.json.gz
node scripts/verify-cie-evidence.mjs
```

## Registered model comparison

- Each package supplies one episode. The eight holdout episodes run for 100 cycles. Advance to the next source release every six cycles. A newly active release is known to exist, and its checked engine declaration becomes available two cycles later. The replay uses historical publication order with a fixed simulated check delay. The six-cycle target sequence is Node.js 18.20.8 in the first three cycles, then 20.19.0, 22.14.0, and 16.20.2. It repeats for each revision. The models see the cycle, active revision number, and target runtime. The prompt omits the package name and version, which limits use of memorized package facts.
- Within each of the first two calibration cycles, all six prompts are identical. The cases split evenly between release and hold. Any fixed decision on the shared prompt commits correctly in at most half the cases. Deferral costs two units in either class. A mistaken release costs eight units and a mistaken hold costs six. Correct commitments cost zero. Qualification requires usable single-agent judgments and no more than 60% accuracy in either calibration cycle. The initial uncertainty comes from which published declaration is active behind the simulated check delay.
- Retain the production kernel's independently checked manifest evidence. On a new release, verified memory retires earlier evidence at the stable source reference and waits for the new receipt. Ordinary retrieval retains the most recent three checked declarations from the same stream, including their revision numbers. Memory disabled sees the same observation with an empty history. All arms use two independent drafts and a final judgment with the same constrained action set, model schedule, and resource ceilings. They differ in the evidence provided by memory. A deterministic SemVer decision after a current receipt is available gives a correctness reference for that period.
- Use the same two pinned local models as the [synthetic rotation study](../diachronic-memory-rotation/README.md). Switch from Qwen to SmolLM2 at cycle 34 and back to Qwen at cycle 70. The [registration](registration.json) binds the corpus and generated input digests and budgets 7,212 model calls. Score cumulative regret against both controls, first-six-cycle performance after rotation, and change in relative regret between the first and last 24 whole-revision cycles with the same model. Resample by episode. One hash-selected opportunity per package enters the rare-error analysis when retrieval has an earlier declaration that leads to the opposite decision. With at most eight holdout packages, the rare-error analysis cannot qualify a 2% upper bound even with zero observed errors.

The source-only replay found 27 cycles across the 800 holdout cycles with a superseded declaration that reverses the expected decision. These cycles serve the stale-evidence analysis. They come from package histories and are dependent within each package.

Prepare the pinned input in a fresh directory and run the comparison from a compiled checkout with both registered endpoints running.

```sh
study_dir=$(mktemp -d)
cp research/experiments/npm-memory-history/manifest.json "$study_dir/"
node research/experiments/npm-memory-history/corpus.mjs prepare \
  research/experiments/npm-memory-history/corpus.json.gz "$study_dir/study-input.json"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
```

The corpus covers published package declarations. The work to measure institutional memory in multi-week research corpora has its own remaining source and scoring requirements.

## Results

The single-agent screen qualified with 0 of 6 correct commitments in cycle one and 3 of 6 in cycle two. The study reached all 7,212 registered call slots. It retained 6,354 measured, usable responses and 858 full reservations without a response or judgment. All 858 unresolved calls occurred during the SmolLM2 period, which returned 1,734 measured responses in 2,592 slots. Qwen returned a measured response for all 4,620 of its slots. The saved receipts cannot identify the cause of the SmolLM2 interruptions. The registered scoring treats unavailable final decisions as deferrals. [Run receipts](memory-run.json.gz) · [Archive and metering checks](evidence.json)

| Memory condition | Mean cumulative regret over 100 cycles | Unavailable final decisions |
| :--- | ---: | ---: |
| Verified | 229.25 | 103 |
| Ordinary retrieval | 228.75 | 102 |
| Disabled | 248.50 | 90 |

Verified memory changed mean cumulative regret by +0.50 versus ordinary retrieval (paired 95% episode interval −27.76 to 27.75) and by −19.25 versus disabled memory (−47.75 to 7.26). Both intervals span zero. The adaptation comparisons between the first and last same-model windows also span zero. These estimates include the registered penalties for the serving failures.

The current replay classifies the 858 historical calls as `unclassified`. New runs can record an HTTP status, timeout, connection failure, missing token accounting, unusable model output, or an unconfirmed dispatch recovered from a checkpoint. The archived npm receipts give no basis for assigning those outcomes retroactively.

Verified memory withheld superseded ranges in all 27 cycles where ordinary retrieval carried an earlier opposing declaration. In those cycles, the model still made 7 wrong commitments with verified memory, compared with 6 under retrieval and 5 with memory disabled. The episode-level rare-error subset contained four cases. One verified-memory error gave a one-sided 95% upper bound of 75.1%, above the 2% target. The eight holdout packages and the unmetered model period limit the precision of this comparison.
