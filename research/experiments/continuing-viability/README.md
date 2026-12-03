# Continuing viability benchmark

This benchmark studies repeated decisions in environments with no guaranteed winning policy. It evaluates ongoing performance under noisy observations, delayed feedback, changing conditions, and common disturbances.

## Environments

- **Service capacity.** Each cycle allocates capacity toward either of two queues or splits the allocation. A hidden capacity regime changes over time. A wrong allocation increases backlogged work, and hedging has a smaller recurring cost.
- **Evidence continuity.** Each cycle keeps a result in use, reopens review, or defers the decision. Evidence quality changes over time. Keeping an invalid result and reopening a valid result have asymmetric costs.

Each environment has three noisy feeds, with an unknown but fixed encoding per source. One feed reports a lagged state. Verified feedback is released two cycles later. Both policies receive the same observation structure, feedback rules, model and decoding, and per-cycle input, output, and cost ceilings. The baseline receives the full allowance in one call. The institutional policy shares the allowance across isolated analyses and an adjudicator.

## Why no sure-winning strategy exists

The environment keeps producing decisions after any finite evaluation window. Every action, including hedging, faces an independently drawn disturbance with probability `q = 0.12`. The disturbance occurs after the decision and causes positive loss even if the chosen action matches the hidden state. Therefore, the probability of experiencing zero disturbances through `T` cycles is `(1 − q)^T`, which goes to zero. Informing the policy of the current hidden regime still leaves that disturbance unresolved.

The seeded implementation fixes the same latent trajectory and disturbances for both arms of each pair. A seed is private to the evaluation runner. The model sees observations and permitted feedback. The regime-informed comparison can see the hidden preferred action and faces the same common disturbances as the model arms.

The regime-informed policy minimizes loss on each common trajectory. At a fixed burden and disturbance, the preferred action reduces the next burden by two before the nonnegative floor. Hedging adds one, and a wrong commitment adds three. The burden update is monotone in the previous burden, so induction gives a burden at every cycle at most as large under the informed policy. It also incurs zero direct decision cost. Its cumulative loss therefore gives the pathwise reference for regret, including when the unavoidable disruption adds loss to every action.

## Difficulty and evaluation

The [registered plan](./plan.json) uses disjoint calibration and holdout seeds. Each seed set balances the preferred action across the early cycles of both environments at generation time. No model outcomes enter that choice. The single agent must produce valid decisions on the calibration episodes and achieve a controllable success rate of at most 60% at **each** of its first two decisions for a scenario to proceed. A success chooses the preferred action. A hedge can reduce cumulative loss and is recorded separately. Qualification uses the calibration set. The first two holdout decisions are also reported.

Compare six-cycle cumulative loss, regret against informed control, preventable violations, calibration, and time spent recovering from a controllable error. Report forced disturbances separately. Pair by environment and seed and resample independent episodes for intervals. Four held-out episodes per environment make this a small feasibility test. A larger study should measure performance over longer windows, more model families, and independently sampled environments.

```sh
node build/src/daemon/cli.js org viability \
  --input research/experiments/continuing-viability/plan.json \
  --report /tmp/omnicog-continuing-viability.json
```

## Local model results

Both environments qualified on the distinct calibration seeds. The single agent chose to hedge at every first and second calibration decision, so its preferred-action success was zero despite returning valid decisions. The same was true for both policies' first two holdout decisions. This is weak early identification of the best committed action. Hedging is an available risk-reduction strategy and its actual cost is included in the evaluation.

| Six-cycle holdout outcome | Extended single agent | Institution | Paired difference, institution minus baseline |
| :--- | ---: | ---: | :--- |
| Service capacity mean cumulative loss | 18.06 | 19.90 | +1.84, percentile interval [0.00, 5.51] |
| Evidence continuity mean cumulative loss | 27.07 | 22.09 | −4.99, percentile interval [−14.96, 0.00] |

All 208 model calls were metered. In each environment the four held-out pairs experienced six common disturbances. In the evidence environment, the institution had one unresolved recovery at the horizon and the single agent had two. The intervals touch zero, and the institution did worse in service capacity. These results identify a workload-dependent difference worth measuring with more independent episodes.

The [run archive](./viability-run.json.gz) stores raw per-cycle observations, independent judgments, decision receipts, outcomes, and the paired report. After compiling the project, `node scripts/verify-cie-evidence.mjs` replays the environment, recomputes the registered paired effect, and verifies the aggregate resource accounting.
