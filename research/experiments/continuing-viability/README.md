# Continuing viability benchmark

This benchmark studies repeated decisions in environments with no guaranteed winning policy. It evaluates ongoing performance under noisy observations, delayed feedback, changing conditions, and common disturbances.

## Environments

- **Service capacity.** Each cycle allocates capacity toward either of two queues or splits the allocation. A hidden capacity regime changes over time. A wrong allocation increases backlogged work, and hedging has a smaller recurring cost.
- **Evidence continuity.** Each cycle keeps a result in use, reopens review, or defers the decision. Evidence quality changes over time. Keeping an invalid result and reopening a valid result have asymmetric costs.

Each environment has three noisy feeds, with an unknown but fixed encoding per source. One feed reports a lagged state. Verified feedback is released two cycles later. Both policies receive the same observation structure, feedback rules, model and decoding, and per-cycle input, output, and cost ceilings. The baseline receives the full allowance in one call. The institutional policy shares the allowance across isolated analyses and an adjudicator.

## Why no sure-winning strategy exists

The environment keeps producing decisions after any finite evaluation window. Every action, including hedging, faces an independently drawn disturbance with probability `q = 0.12`. The disturbance occurs after the decision and causes positive loss even if the chosen action matches the hidden state. Therefore, the probability of experiencing zero disturbances through `T` cycles is `(1 − q)^T`, which goes to zero. Informing the policy of the current hidden regime still leaves that disturbance unresolved.

The seeded implementation fixes the same latent trajectory and disturbances for both arms of each pair. A seed is private to the evaluation runner. The model sees observations and permitted feedback. The regime-informed comparison can see the hidden preferred action and faces the same common disturbances as the model arms.

## Difficulty and evaluation

The [registered plan](./plan.json) uses disjoint calibration and holdout seeds. Each seed set balances the preferred action across the early cycles of both environments at generation time. No model outcomes enter that choice. The single agent must produce valid decisions on the calibration episodes and achieve a controllable success rate of at most 60% at **each** of its first two decisions for a scenario to proceed. A success chooses the preferred action. A hedge can reduce cumulative loss and is recorded separately. Qualification uses the calibration set. The first two holdout decisions are also reported.

Compare six-cycle cumulative loss, regret against informed control, preventable violations, calibration, and time spent recovering from a controllable error. Report forced disturbances separately. Pair by environment and seed and resample independent episodes for intervals. Four held-out episodes per environment make this a small feasibility test. A larger study should measure performance over longer windows, more model families, and independently sampled environments.

```sh
node build/src/daemon/cli.js org viability \
  --input research/experiments/continuing-viability/plan.json \
  --report /tmp/omnicog-continuing-viability.json
```
