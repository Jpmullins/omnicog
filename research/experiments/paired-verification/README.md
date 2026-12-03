# Paired verification comparison

This pilot exercises the comparison path for Experiments 1–3. The [plan](./comparison-plan.json) uses eight small CSV artifacts, four correct claims and four incorrect claims, and one local Qwen3.8-27B model family. The extended single-agent and institutional arms receive the same artifact, verification receipts when enabled, and budget ceilings. Both sides use the same per-case token and cost ceilings across reviewer counts. The case is the sampling unit.

| Condition | False approvals, single / institution | False rejections, single / institution | Mean time, single / institution |
| :--- | :---: | :---: | :---: |
| Two reviewers with a shared check | 0 / 0 | 0 / 1 | 5.70 s / 13.32 s |
| Three reviewers with a shared check | 0 / 0 | 0 / 1 | 5.70 s / 13.95 s |
| Two reviewers without a shared check | 1 / 3 | 2 / 4 | 7.14 s / 7.08 s |

Each comparison has four independent cases per cohort. A clean abstention counts as a false rejection. The institutional false-rejection upper bound was 75.1% in both check-enabled conditions, above the preregistered 5% ceiling. The runs used 94 measured model calls, 33,237 input tokens, 8,822 output tokens, and 32 accounted verification checks across all arms.

The shared check supplied a strong baseline in these tasks. The structured review arms matched its false-approval count while adding abstentions and wall-clock time. Some reviewers approved a draft that correctly identified the wrong total when their role was to decide whether to approve the original claim. Several check-free drafts also tried to cite receipts they did not have. The runner preserved those failures. These cases motivate clarifying the decision target and the citation contract before a larger evaluation.

The [compressed run](./comparison-run.json.gz) contains all 24 paired results, baseline receipts, institutional journals, and the derived datasets. The analysis and every institutional decision were reconstructed from that archive. This pilot does not establish a capability scaling law or transfer across model families.

```sh
node build/src/daemon/cli.js org compare \
  --input research/experiments/paired-verification/comparison-plan.json \
  --report /tmp/omnicog-cie-comparison.json
```

Use a scenario's recorded `dataset` field with `org analyze --kind verification` to recompute its comparison. The model executions are stochastic.
