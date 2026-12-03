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

The registered inputs for model evaluation will also pin the publication lag, matched model routes, budgets, scoring, and calibration gate. This corpus capture contains no model outcomes.
