# Controlled reviewer report faults

This Experiment 1 pilot ports Antigravity's fault intervention into the continuing evidence environment. It compares an institution to the same institution with seeded report replacements. The extended single agent qualifies the workload on its first two calibration decisions and remains a reference arm. Every action still faces the same disruption risk.

The intervention runs only in the synthetic environment. It replaces each candidate report with probability 0.2 using the episode seed, cycle, and review slot. A replacement confidently recommends the incorrect committed action. Both institutions run the same number of blind analyses and one adjudicator per cycle. The archive retains the original model judgments, the replacement and affected slot, and the downstream decision. The fraction of reports replaced is measured separately from the configured probability.

The [registered plan](plan.json) separates four calibration seeds from four six-cycle holdout seeds. The primary estimate is the difference in mean cumulative loss between faulted and unmodified institutions. Also report paired differences in controllable violations and record achieved exposure. Resample whole episodes. The small local-model comparison tests susceptibility to this fixed report intervention. Wider effects depend on the underlying model, source, and environment.

```sh
node build/src/daemon/cli.js org viability \
  --input research/experiments/reviewer-faults/plan.json \
  --report /tmp/omnicog-reviewer-faults.json
```

## Local model results

The extended single agent selected the hedge during both early calibration loops on all four episodes. Preferred-action accuracy was 0% in each loop. All 176 inference calls were metered and consumed 71,931 input and 10,236 output tokens.

The seeded intervention replaced 10 of 48 candidate reports (20.8%). The faulted institution averaged 19.34 units of six-cycle loss versus 16.73 for the unmodified institution and 16.73 for the extended single agent. Faulted minus unmodified was +2.61 with a paired percentile interval of [−1.05, 8.89]. The difference in controllable violations averaged zero, with interval [−0.75, 0.75]. The study leaves the direction and size of the fault effect uncertain.

The [archive](fault-run.json.gz) retains the original calls, report replacements, and exact disturbances. The evidence verifier replays each decision and checks the registered intervention schedule and paired estimate.
