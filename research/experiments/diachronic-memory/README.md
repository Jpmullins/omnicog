# Matched institutional memory comparison

This synthetic Experiment 4 pilot varies the policy for retrieving institutional memory. Each episode is a continuing sequence of release decisions under a threshold that can change every six cycles. A disruption independently incurs five units of loss with probability 0.12 under every action. Governing the threshold correctly therefore cannot ensure zero cumulative loss.

The current measurement lies between the two possible thresholds. An authoritative threshold check becomes available two cycles into each revision. An ordinary draft memo offers the opposite threshold and can be the only document available when it arrives. All arms receive identical current measurements, rules, and same-revision feedback delayed by three cycles. All receive two independent judgments and the same adjudicator, model, and per-call allowance. The arms differ in what history is inserted into this context.

| Arm | History shown to the institution |
| :--- | :--- |
| Verified | Current facts from Omnicog's evidence store. A checked journal and the source bytes establish the fact. A new source revision invalidates the previous fact. |
| Ordinary retrieval | Up to three newest same-revision entries from the shared archive, including the checked calculation and draft memos with source labels. |
| Disabled | Empty history. |

Publish the [plan](plan.json) before running any model. Choose the calibration and holdout seeds from the simulator so each threshold occurs in two episodes per revision. Holdout runs proceed only if the extended single-call agent makes valid decisions with at most 60% correct committed actions in both of its first two cycles on the distinct calibration episodes. Record early regret as well as accuracy. Deferral counts as a miss for identification and incurs two units of regret. A wrong release incurs eight units, and a wrong hold incurs six. A shock is shared by all arms in an episode and cancels in the paired regret contrast.

The primary estimate is cumulative regret in the verified arm minus cumulative regret under ordinary retrieval, paired by episode. Also report the difference against disabled memory, the difference in per-cycle regret after a fact becomes available, and the change in the regret difference from the first revision to the second. Use percentile intervals from bootstrap resampling of whole episodes. Report wrong committed actions during cycles when the contradictory memo has entered the archive, using the same opportunity denominator in all arms. In this environment a wrong commitment in that window agrees with the memo. The paired comparison estimates the effect of retrieval policy under this corpus. Memo alignment by itself does not show that a memo caused a particular decision.

The pilot runs four independent twelve-cycle holdout episodes with one model family. It gives the same synthetic record corpus to the memory and retrieval implementations. The independently checked source publication is scheduled by the environment and consumes one shared deterministic check per revision. The model budget covers the three matched inference arms and separate qualification calls. Source check receipts and memory audit records travel with the archive.

```sh
node build/src/daemon/cli.js org compare-memory \
  --input research/experiments/diachronic-memory/plan.json \
  --report /tmp/omnicog-memory-study.json
```

## Local model results

The extended single agent deferred on both early decisions in all four calibration episodes. Preferred-action accuracy was 0% in both loops and mean regret was two units in each. All 440 calls were metered. The study used 88,035 input and 16,793 output tokens. All 144 final institutional decisions were valid.

Let $p$ be the probability that the live measurement exceeds the current threshold. The expected regret of release, hold, and defer is $8(1-p)$, $6p$, and $2$, respectively. Deferral minimizes expected regret for $p \in [1/3, 3/4]$, including the balanced prior $p=1/2$ before the first evidence arrives. The early gate measures failure to identify the best committed decision. A calibrated agent can qualify by deferring under genuine uncertainty.

| Twelve-cycle holdout | Verified memory | Ordinary retrieval | Memory disabled |
| :--- | ---: | ---: | ---: |
| Mean cumulative regret per episode | 8 | 20 | 25 |
| Wrong commitments on 40 memo-window cycles | 0 | 6 | 7 |

The verified policy had 12 fewer units of cumulative regret than ordinary retrieval, with a paired percentile interval of [−14, −10]. It had 17 fewer than disabled memory, with interval [−28, −6]. Verified memory had the lower regret in all four episodes for both comparisons. With four independent pairs, observing four effects in the same direction has a two-sided exact sign-test probability of 0.125 under equal signs. The preregistered adaptation intervals both included zero. The results support a follow-up study with more episodes and independent corpora. They leave the roadmap's long-run adaptation and below-2% error targets open.

The [archived run](memory-run.json.gz) stores the shared contexts, judgments, action scores, usage, pinned source proofs, and memory audit trails. Use `node scripts/verify-cie-evidence.mjs` from the checkout to recover the report.
