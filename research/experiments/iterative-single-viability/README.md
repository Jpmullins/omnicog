# Iterative single-agent comparison

The original [mirrored study](../mirrored-viability/README.md) gave the single agent the same reserved token ceiling as the organization. It could spend that allowance in one pass, and the organization used 3.2 times as many measured tokens. This follow-up gives both arms three calls to the same model per cycle.

## Registered design

- Use the same two simulated processes, feedback delay, shock rate, decision contract, and ten-cycle horizon. Keep the known-model Bayesian control and the best-of-two sampling control. The [registration](registration.json) identifies the frozen Qwen revision and the SHA-256 seed domain. It fixes four calibration seed pairs and twelve new holdout seed pairs per environment, disjoint from the original mirrored study. Flip source polarity and the preferred action together within each pair. The two early cycles have indistinguishable readings across worlds, and every policy faces the same unavoidable shock for a world and cycle.
- The single agent takes an initial pass, revises with its earlier structured judgment in the prompt, and commits after seeing both of its judgments. The institution takes two blind passes and gives their structured judgments to the adjudicator. The best-of-two selector can choose a candidate or use the registered fallback. Each model policy sees the same observation fields, uses the same model and per-call limits, and takes three passes per decision. Later observations follow each policy's own actions. Record all measured tokens and conservatively charged attempts separately. Model request timings include serving queues.
- Qualify each environment on usable, measured judgments throughout single-agent calibration. Require at most 60% preferred-action success in each of the first two cycles. Record hedging and the cost of unnecessary commitments separately in the trajectories. Score the holdout only in environments that qualify.
- The primary contrast is institution minus iterative single mean cumulative loss. Average the two world differences within a seed, then resample whole seeds 10,000 times. Use two two-sided 97.5% intervals to allocate a combined 5% nominal error rate across the two environments. An interval entirely below zero and usable metered replies in every primary holdout call support an institutional advantage in that environment. Report observed input and output tokens, fallback counts, and the request time on the critical path. For the iterative single agent, sum the three observed request times. For a parallel policy, add the longer candidate time to the final request time. Resample the same seed pairs for descriptive resource and best-of-two comparisons. The Bayesian policy uses the simulator's known model and has zero inference cost.
- Reserve 4,416 model calls across calibration and holdout. The ceilings match on calls and allowed tokens. Actual input tokens may vary because the iterative second pass sees the earlier judgment and the two parallel passes start from the observation. The study covers one model route across two simulated environments.

## Run and verify

```sh
study_dir=$(mktemp -d)
cp research/experiments/iterative-single-viability/{plan,manifest}.json "$study_dir/"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
node build/src/daemon/cli.js bench --status "$study_dir/progress.sqlite"
```

The suite manifest binds a durable checkpoint to the plan. After an interruption, rerun with the same checkpoint and fresh report paths. Settled calls replay without dispatch. An unconfirmed call retains its full reservation and provides no judgment. An unavailable calibration judgment can prevent the holdout from opening.
