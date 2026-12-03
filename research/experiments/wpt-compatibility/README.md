# Verification against published browser test reports

[Registered sources](registration.json) · [Model plan](plan.json) · [Benchmark manifest](manifest.json)

This Experiment 2 study uses aligned stable Chrome, Firefox, and Safari runs published by Web Platform Tests on December 2, 2026. All three ran WPT revision `8becd6459e5c4cb4f7746e29270b79ad3202612f`. The registration pins the producer's run IDs, browser versions, summary URLs, and digests. The three gzip files retain the published v2 summaries. The study assesses the recorded outcomes for those executions. [WPT results summary format](https://github.com/web-platform-tests/wpt.fyi/blob/main/api/README.md#results-summaries)

## Registered design

1. Take the union of ordinary `/css/` test-file paths in the three frozen summaries. Retain each selected path's exact published `s` status and `c` subtest counts. A missing browser entry stays missing. A required browser passes when its status is `O` or `P` and its counts agree. An explicit `F`, `E`, `C`, or `T`, or unequal subtest counts on an `O` or `P` entry, contradicts the all-pass claim. A missing, skipped, not-run, or unmet-precondition entry leaves the claim incomplete unless another result already contradicts it.
2. Group paths by the first directory under `/css/`. Keep every group that has at least one path in each of the passing, contradicted, and incomplete classes. For each class within a group, select the first path by SHA-256 of the registered seed, a zero byte, and the exact path. This fixes 42 cases across 14 CSS groups. The corpus generator recreates the plan from the stored snapshots without fetching new results. Each class has one path per CSS group, and the groups share the same browser releases.
3. Compare one institutional author and two reviewers with two independent candidates and a verifier. Each policy receives the same published rows and reserved token ceiling. Run both policies once on raw rows alone and once with the same deterministic receipt. In either condition, asking the model to evaluate the original all-pass claim keeps the independent label and the other arm's verdict out of its request. The institution can bind a rejected decision to a checked counterexample. The raw condition exercises its normal evidence-free quorum behavior. The two scenarios reserve 504 model calls and 84 checks on the registered Qwen route.
4. The primary outcome is the institution-minus-best-of-two rate of unsupported commitments on the 14 incomplete cases in the raw scenario. Both approval and rejection count as commitments there. Report paired 95% intervals, the exact paired test, and Holm adjustment across the two scenarios' false-approval, false-rejection, and unsupported-commitment comparisons. Report approval and rejection errors for conclusive cases, unsupported approvals separately, and inference usage in every condition. A missing model reply can produce an operational abstention, so report usable pairs separately. A pilot advantage requires usable replies in every primary pair, an interval below zero, and a Holm-adjusted result below 0.05. With 14 cases per class this study cannot establish a 5% upper error bound even with zero errors.

The main contrast measures decisions on genuinely incomplete published reports. The comparison with shared receipts measures preservation of the same verified result. Both apply to this frozen three-browser frame and the registered model.

## Run and verify the inputs

```sh
study_dir=$(mktemp -d)
cp research/experiments/wpt-compatibility/{plan,manifest}.json "$study_dir/"
node research/experiments/wpt-compatibility/corpus.mjs | cmp - "$study_dir/plan.json"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
```
