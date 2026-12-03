# Metered charter reorganization

[Registered plan](plan.json) · [Benchmark manifest](manifest.json)

The [scripted kernel experiment](../kernel-reorganization/README.md) measured reading allocation. This study measures provider calls and tokens when a bounded disagreement rule activates a third reviewer. The kernel admits the two screen votes independently, preserves them when changing charters, and evaluates the resulting quorum. The observation packet and an explicit abstention are local journal events. Only the actual model requests consume inference slots.

## Registered comparison

Use the continuing evidence process with feedback delayed by two cycles and a 12% post-action shock. Each original and mirrored holdout world shares disturbances and reading errors. The mirror reverses the hidden preferred action and the encoding polarity together. A controller can encounter the same early observations with opposite correct actions, and the probability of avoiding every shock over eight cycles is at most `0.88^8`.

1. Use eight disjoint seed pairs for the extended single-agent screen. Both first-loop and second-loop accuracy must be at most 60%, with usable responses throughout. The same extended route receives all three readings and three times each reviewer's reserved input and output allowance during the holdout.
2. Draw 120 independent warm states at cycle five, after a fixed prefix of four deferrals. The fixed-three charter collects all votes. Recruit a case for conditional calibration when the two screen votes disagree. Keep both current readings and historical feedback private to the reviewer assigned to that source. Require 15 recruited cases in each true action class and simultaneous one-sided error upper bounds at or below 72%. An `a` decision on a `b` case is a false approval. A `b` decision or hedge on an `a` case is a false rejection. Every calibration vote must be usable. The 60-second cap applies to the 95th percentile of longest concurrent screen request plus the handoff request on recruited cases. This is a pilot operating threshold on a simulated process.
3. If both gates qualify, execute sixteen untouched mirrored pairs for eight cycles. Fixed two hedges when its two votes disagree. Fixed three always requests the handoff. Adaptive starts with two and changes its charter only when one screen vote supports each action, at which point it commissions the same independent handoff used by fixed three. A two-vote majority selects an action. Other outcomes hedge. Each policy develops its own history. Include the extended single and the simulator-informed Bayesian policy for reference.
4. Compare adaptive with fixed three on cumulative episode loss and measured input-plus-output tokens. Average the two differences within each seed and resample whole seeds 10,000 times. The two primary intervals each have 97.5% nominal coverage. Require the upper confidence bound on the loss difference to be at most one loss unit per eight-cycle episode and the upper bound on the token difference to be below zero, with usable metered responses throughout both primary arms and at least one observed charter change. Report exact action disagreements, separate input and output token changes, attempts, and model-serving times. Comparisons with fixed two, the extended single, and the Bayesian policy are descriptive. Model-serving time includes queuing during this run. Both token prices are zero on the registered local route.

The plan reserves 2,696 possible model calls across all phases. Cohort seeds come from the first four bytes of SHA-256 applied to `omnicog/live-kernel-reorganization/v1/` followed by `early`, `conditional`, or `holdout`, then a slash and the zero-based index. The Qwen3.8-27B endpoint uses the same registered checkpoint as the [mirrored viability study](../mirrored-viability/README.md). Published conclusions will apply to this environment and model route.

## Qwen results

The registered source completed and metered 392 calls across the early screen and calibration. The single agent hedged on all 32 early decisions, meeting both initial-loop ceilings with zero correct commitments. The conditional screen recruited 27 disagreements from 120 calibration cases. There were 16 cases where action `a` was preferred and 11 where action `b` was preferred. The plan required 15 in each class. Fourteen calibration replies reached the 160-token limit with an incomplete response, which also failed the usable-vote requirement. [Archived responses](qwen-run.json.gz) · [Source and report digests](qwen-evidence.json)

Among the recruited cases, 9 of 16 preferred-`a` cases were rejected or deferred and 5 of 11 preferred-`b` cases were approved. Descriptive one-sided 97.5% exact upper bounds were 80.2% and 76.6%, respectively. The compiler produced no qualified charter and the untouched holdout was skipped as registered. The run therefore measures cold-start difficulty and conditional calibration for this route. It supplies no live estimate of adaptive token savings or loss preservation.

## Run and verify

```sh
study_dir=$(mktemp -d)
cp research/experiments/live-kernel-reorganization/{plan,manifest}.json "$study_dir/"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
node build/src/daemon/cli.js org verify-reorganization-study --input "$study_dir/plan.json" --report "$study_dir/run.json"
```

For a new execution, add `"checkpoint": "progress.sqlite"` to the copied manifest stage before starting. A resumed run reuses saved provider responses and settles an interrupted dispatch at its full reservation. The replay retains that dispatch as an unavailable vote. `bench --status` reports checkpoint progress while the study runs.
