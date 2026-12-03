# Continuing kernel reorganization study

[Registered plan](plan.json) · [Benchmark manifest](manifest.json)

This study exercises the production kernel's adaptive charter transition in a continuing evidence-control simulation. It asks whether reviews can activate only when two initial readings disagree, and what that does to loss and reading use against two fixed controls. The kernel processes metered synthetic reports and records ordinary replayable journals. A reading is a simulated resource unit. Each arm performs four scripted submissions per cycle, including packet preparation and phase closure.

## Registered design

- Use the evidence-continuity environment, with feedback delayed by two cycles and a 12% independently drawn post-action disturbance shared across arms. The preferred action is hidden before each decision. The disturbance can impose loss on every action.
- Use 128 seed-disjoint qualification episodes. The one-reading policy chooses using the primary source and delayed feedback. Its preferred-action rate must be at most 60% in both initial loops. From delayed feedback, each scripted reviewer estimates the sign of its assigned reported code using a Jeffreys-smoothed frequency. A tied score uses the same default code mapping as the initial observation.
- A second cohort of 192 independent episodes supplies conditional compiler calibration. Roll out the fixed three-reading charter and select the first disagreement at or after cycle five from each episode. Label the selected cycle using the preferred action revealed by the simulator. Require at least 24 eligible examples per preferred-action class and an adjusted upper confidence bound of at most 0.70 on each conditional error. This pilot threshold registers the compiler gate for the simulated workload. The report retains recruitment counts, exact bounds, and the hashes of the input calibration and resulting charter.
- If both gates pass, evaluate 64 untouched paired 14-cycle episodes. The fixed two-reading charter defers when its independent reviewers disagree. The fixed three-reading charter always requests the handoff signal and uses it to break ties. The adaptive charter starts with the two-reading plan and uses the pinned handoff charter only when the screen is split. Two approvals authorize `a`, two rejections authorize `b`, and other outcomes hedge. All arms have the same maximum per-cycle allowance and each evolves its own process history under the shared disturbances.
- Report paired changes in cumulative loss and reading use against each fixed policy. Use 10,000 episode-level bootstrap resamples and a per-interval alpha of 0.05/4 across the four contrasts. Compare the actual action sequences as well. The adaptive rule is designed to match fixed-three actions because a third vote cannot overturn agreement between the first two. Exact equality is a kernel integration invariant under this simulated controller. Its magnitude of reading savings and comparison with the fixed-two control depend on the episodes.

Production approval still depends on the quality of the registered calibration and route. Live transfer, performance across model families, and deployment resource costs require separate evidence.

## Reproduce

```sh
study_dir=$(mktemp -d)
cp research/experiments/kernel-reorganization/{plan,manifest}.json "$study_dir/"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
```
