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

To verify a completed run end to end, decompress the report and run `org verify-comparison --input comparison-plan.json --report comparison-run.json --sha256 <digest>`. For the archived CSV pilot the original JSON SHA-256 is `586e0a4a17e9f92150ac3e657d1225bb2d44d4e7164287ef84c4651dc7359993`. That archive replays evidence, budgets, and decisions with its historical request receipts. Current comparison reports also reconstruct each dispatched request digest.

## JUnit and SARIF cases

The same comparison runner accepts pinned JUnit and SARIF report text. Each case supplies its own `report`, check configuration, and independent binary `truth`. For example, a case with a successful JUnit test at a one-test minimum can use the following plan entry.

```json
{
  "id": "test-report-check",
  "report": "<testsuite><testcase name=\"sample\"/></testsuite>",
  "check": {"id":"test-gate","kind":"junit-tests","minimumExecuted":1,"maximumFailed":0},
  "truth": "clean"
}
```

For SARIF, use `kind: "sarif-findings"` with `maximumErrors` and `maximumWarnings`. Its claim concerns recorded failed invocations and finding counts. An independent check must support or contradict every binary label before the experiment can reserve inference. An explicitly registered `incomplete` cohort adds a third outcome when the check returns an inconclusive finding. The comparison reports unsupported commitments and usable-response coverage for those cases. Model abstentions on clean artifacts still count as false rejections. [Published browser-report study](../wpt-compatibility/README.md)

When `sharedVerification` is enabled, the institution and the extended single or best-of-N baseline receive the same report and checked receipt. The reviewer instructions target the original verification claim. Compatible routes with `structuredReports: "json-schema"` apply constrained responses in both arms. Report comparisons retain artifact digests, institution journals, and matched usage in the same analysis format as the CSV pilot. The integration tests exercise both report formats and verify that unresolved or mislabeled cases cause zero model calls.

In a four-case live smoke test, the two-reviewer institution and the best-of-two verifier each approved both clean reports and rejected both flawed reports. All 24 calls were measured. With two clean cases and zero false rejections, the one-sided 95% upper bound is 77.6%, above the 5% acceptance ceiling. This run verifies the live input, structured-output, and journal paths. [Smoke plan](report-smoke-plan.json) · [Archived decisions](report-smoke-run.json.gz) · [Digests and provenance](report-smoke-summary.json)
