# Adaptive compiler transfer study

[Plan](plan.json) · [Benchmark manifest](manifest.json)

The experiment asks whether a frozen contextual selector trained on service capacity can allocate reviewer readings in evidence continuity with lower loss and reading use than fixed controls. It uses deterministic simulated controllers and measures the reading allowance for each round.

## Registered design

- Fit on 96 independent service-capacity episodes. From the same pre-action state, score each of three fixed controllers with a shared disturbance draw. Then advance using the one-reading controller. Average the counterfactual loss within each episode and context. Charge 0.120 loss units per allocated reading during fitting only.
- Use the primary reading and delayed outcomes to assign each round to one of three buckets. `cold` has fewer than three revealed outcomes. `aligned` means the calibrated primary reading agrees with the latest revealed choice. `changed` means it disagrees. Readings may be inverted independently by source. A Jeffreys estimate of that alignment determines the signed score. Two- and three-reading controllers can hedge.
- Within each bucket, rank the candidates by observed mean score, shrunk toward the across-episode mean with an eight-episode prior weight. Require at least 24 independent episodes to learn a rank for a context. At evaluation, an unsupported context defaults to one reading. Candidate allocations stay within the common three-reading per-cycle cap.
- Qualify the target family with 128 separate evidence-continuity episodes. In each of the first two loops, the one-reading baseline must choose the preferred action at most 60% of the time. Each action in every arm faces the same independent 12% chance of a post-action disturbance. Even the informed comparator pays for that disturbance. Feedback arrives two cycles late.
- If the family qualifies, evaluate 96 untouched 14-cycle episodes, paired by seed. Each control policy runs its own trajectory. Compare the frozen selector with each fixed reading allowance. Use 10,000 episode-level paired bootstrap resamples and a per-interval alpha of 0.05/6 for the six primary contrasts (loss and readings against each of the three fixed policies). Treat an interval comparison as Pareto dominance only when both upper bounds are at most zero and at least one is below zero. Report each contrast independently.

The hypothesis requires transfer across these two synthetic families. The simulated candidates share an observation model and state machinery. Transfer across model families and production charters requires separate trials. The compiler applies its workload calibration and risk gates before using the learned order to select a specification for a new run.

## Results

In the gate cohort, the one-reading baseline selected the preferred action on 64/128 first loops and 66/128 second loops. Both were below the 60% ceiling. The disjoint 96-episode holdout experienced 185 shared disturbances across 1,344 cycles. The learned policy changed the reading allowance 434 times. It chose one reading in `aligned` contexts and two in `cold` or `changed` contexts.

| Held-out contrast | Paired change in episode loss (adjusted interval) | Paired change in reading allowance (adjusted interval) |
| :--- | ---: | ---: |
| Learned minus fixed one | −2.75 [−6.74, 1.03] | +8.18 [7.70, 8.65] |
| Learned minus fixed two | −3.01 [−4.81, −1.21] | −5.82 [−6.30, −5.35] |
| Learned minus fixed three | −2.79 [−5.35, −0.43] | −19.82 [−20.30, −19.35] |

The paired intervals support lower loss and fewer readings against fixed two and three. The fixed one-reading policy remains on the observed frontier because it uses fewer readings. Its loss contrast includes zero. This study covers one direction of transfer, from service capacity to evidence continuity, under shared simulator mechanics. [Registered code and plan](https://github.com/Jpmullins/omnicog/commit/f92d306a1bde2a8e13caf4c37782303fdfd870e9) · [Archived trajectories](run.json.gz) · [Benchmark digests](summary.json)

## Reproduce

From the repository root after `npm test`, copy the two input JSON files into a new report directory and run the built CLI.

```sh
study_dir=$(mktemp -d)
cp research/experiments/adaptive-compiler/{plan,manifest}.json "$study_dir/"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
```

The report contains the fit data, policy, calibration outcomes, full paired trajectories, and contrasts. The summary pins the manifest, input, and result digests. Run `node scripts/verify-cie-evidence.mjs` to regenerate the fit and trajectories from the archived plan and independently replay their recorded actions.
