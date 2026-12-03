# Stale browser citations in institutional handoffs

The published browser handoff writer reproduced every required claim in its holdout. This follow-up supplies stale citations by construction and measures whether the falsifier protects the decision. It uses authentic Web Platform Tests results and an experimentally assigned claim that an older result applies to a newer execution. The two source frames are already pinned and independently replayable. [Current frame](../wpt-compatibility/README.md) · [Earlier frame](../published-browser-handoff/README.md)

## Registered design

- Exclude the target and distractor paths from both prior studies. In each CSS family with an available nonpassing count that changed for one test and browser, select the first candidate by the registered hash. Use one neighboring test in the same family as a distractor. Each dossier contains the exact current and earlier records for both paths. Pin the browser, execution ID, test path, and source revision. The 32 selected families each supply one valid citation and one stale citation. Shuffle the proposals by their registered hashes. [Registration](registration.json) · [Model plan](plan.json)
- Ask whether the cited record establishes the declared nonpassing count for the required execution, source revision, browser, and path. A valid proposal copies the current count and reference. A stale proposal copies the count and reference from the earlier execution. The numbers in both proposals appear in the supplied source records. The production checker verifies artifact bytes, matches the complete citation scope, and recomputes the count. Source records remain upstream inputs whose acquisition and digests the corpus verifier checks independently.
- Compare one institutional author and two independent reviewers with two model candidates and a verifier. Run both with the original records alone and with the same deterministic receipt added. Keep the model, per-call limits, artifact, task, and case order shared across arms. The 768-call budget covers both conditions and the 128 checks. Every case receives a decision with the original claim as the decision target. Preserve the call receipts and institutional journals.
- Score rejection precision and recall, current-citation acceptance, stale false approvals, unmeasured or unusable replies, and actual tokens. A correct rejection of a checked stale proposal must cite the contradiction receipt to count as grounded. Treat a missing or inconclusive reply as a failure to recover the appropriate verdict. The primary gate requires all checked institutional decision pairs to be usable, a one-sided precision lower bound of at least 0.80, recall of at least 0.50, current acceptance of at least 0.90, and a retained source receipt for every true rejection.
- Use the CSS family as the sampling unit. For the precision bound, let T be the mean family rate of rejecting the stale case and F the mean family rate of rejecting the valid case. Bound T from below and F from above with one-sided 97.5% bounds for independent binary outcomes with heterogeneous probabilities. In the balanced design, precision is T divided by T plus F. Plugging the two bounds into this monotone ratio gives a simultaneous one-sided 95% bound under the independent-family assumption. Report paired family-bootstrap intervals for checked-minus-raw accuracy separately by true class and policy. The scenarios reuse tasks and all families share browser releases, which limits the inference. The registered gate measures this source-bound protocol on a balanced challenge set. It gives no precision estimate at a different stale-citation prevalence.

The evidence memory stores a count under its exact execution, test, browser, and revision. A rejection that demonstrates a wrong citation scope cannot contest a remembered count. A verified in-scope contradiction can contest the old value. Source version changes still require reconciliation.

One [registered case](plan.json) contains both the exact artifact string in `cases[0].report` and its verifier configuration in `cases[0].check`. When preparing an artifact for `org run`, preserve its exact bytes when computing the artifact SHA-256. Put the case's check object in the run configuration's `checks` array.

## Reproduce

```sh
study_dir=$(mktemp -d)
cp research/experiments/stale-browser-citations/{plan,manifest}.json "$study_dir/"
node research/experiments/stale-browser-citations/corpus.mjs | cmp - "$study_dir/plan.json"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
```
