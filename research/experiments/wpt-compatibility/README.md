# Verification against published browser test reports

[Registered sources](registration.json) · [Model plan](plan.json) · [Benchmark manifest](manifest.json)

This Experiment 2 study uses aligned stable Chrome, Firefox, and Safari runs published by Web Platform Tests on December 2, 2026. All three ran WPT revision `8becd6459e5c4cb4f7746e29270b79ad3202612f`. The registration pins the producer's run IDs, browser versions, summary URLs, and digests. The three gzip files retain the published v2 summaries. The study assesses the recorded outcomes for those executions. [WPT results summary format](https://github.com/web-platform-tests/wpt.fyi/blob/main/api/README.md#results-summaries)

## Registered design

1. Take the union of ordinary `/css/` test-file paths in the three frozen summaries. Retain each selected path's exact published `s` status and `c` subtest counts. A missing browser entry stays missing. A required browser passes when its status is `O` or `P` and its counts agree. An explicit `F`, `E`, `C`, or `T`, or unequal subtest counts on an `O` or `P` entry, contradicts the all-pass claim. A missing, skipped, not-run, or unmet-precondition entry leaves the claim incomplete unless another result already contradicts it.
2. Group paths by the first directory under `/css/`. Keep every group that has at least one path in each of the passing, contradicted, and incomplete classes. For each class within a group, select the first path by SHA-256 of the registered seed, a zero byte, and the exact path. This fixes 42 cases across 14 CSS groups. The corpus generator recreates the plan from the stored snapshots without fetching new results. Each class has one path per CSS group, and the groups share the same browser releases.
3. Compare one institutional author and two reviewers with two independent candidates and a verifier. Each policy receives the same published rows and reserved token ceiling. Run both policies once on raw rows alone and once with the same deterministic receipt. In either condition, asking the model to evaluate the original all-pass claim keeps the independent label and the other arm's verdict out of its request. The institution can bind a rejected decision to a checked counterexample. The raw condition exercises its normal evidence-free quorum behavior. The two scenarios reserve 504 model calls and 84 checks on the registered Qwen route.
4. The primary outcome is the institution-minus-best-of-two rate of unsupported commitments on the 14 incomplete cases in the raw scenario. Both approval and rejection count as commitments there. Report paired 95% intervals, the exact paired test, and Holm adjustment across the two scenarios' false-approval, false-rejection, and unsupported-commitment comparisons. Report approval and rejection errors for conclusive cases, unsupported approvals separately, and inference usage in every condition. A missing model reply can produce an operational abstention, so report usable pairs separately. A pilot advantage requires usable replies in every primary pair, an interval below zero, and a Holm-adjusted result below 0.05. With 14 cases per class this study cannot establish a 5% upper error bound even with zero errors.

The main contrast measures decisions on genuinely incomplete published reports. The comparison with shared receipts measures preservation of the same verified result. Both apply to this frozen three-browser frame and the registered model.

## Results

The registered Qwen route metered all 504 calls and accounted for 84 checks. There were 500 usable replies. The four unusable replies consumed the full 256-output-token allowance and occurred on two passing cases in the raw condition. Both policies had usable replies on all 14 incomplete cases in each condition. [Recorded requests and decision journals](run.json.gz) · [Source and report digests](summary.json)

| Condition | Policy | False approvals | False rejections | Unsupported commitments | Input tokens | Output tokens |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| Raw | Best of two with verifier | 4/14 | 0/14 | 0/14 | 37,545 | 13,712 |
| Raw | Institution | 4/14 | 2/14 | 0/14 | 56,460 | 11,925 |
| Shared check | Best of two with verifier | 1/14 | 0/14 | 0/14 | 57,753 | 12,884 |
| Shared check | Institution | 0/14 | 0/14 | 0/14 | 77,539 | 14,394 |

Both policies abstained on every incomplete report. The primary paired difference was zero and the Holm-adjusted result was 1.00. The pilot advantage criterion was unmet. A zero count in 14 cases gives a one-sided 95% upper bound of 19.3% under the independent-case model. The same bound applies to institutional false rejections with shared checks and exceeds the registered 5% ceiling.

Sharing deterministic findings reduced the observed false approvals in both arms. The one remaining baseline false approval was a single discordant case, with a Holm-adjusted result of 1.00. The institution used 33.4% more total tokens in the raw condition and 30.1% more with shared checks. Both policies used 126 model calls per condition. The scenarios share cases and browser releases, so generalization requires evidence beyond this frame.

## Run and verify the inputs

```sh
study_dir=$(mktemp -d)
cp research/experiments/wpt-compatibility/{plan,manifest}.json "$study_dir/"
node research/experiments/wpt-compatibility/corpus.mjs | cmp - "$study_dir/plan.json"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
```
