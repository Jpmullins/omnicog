# Evidence and neutral-form reliability

The [first published-record experiment](../natural-metrology/README.md) found that all three trained routes missed the neutral-form reliability gate. This follow-up tests whether holding checked evidence fixed across paraphrases improves reliability. It evaluates a score conditional on the supplied evidence. The registered unanchored gate and its results remain in the original experiment.

## Registered cases and interventions

- Use 48 new claims with known labels. Take 24 magnitude comparisons from reviewed 2025 USGS Mww events and 24 capital-entry claims from unused rows in the frozen World Bank directory. Each domain balances truth. Exclude every underlying record used in the earlier 48 trials. The corpus binds to the previous source archive by digest. [USGS catalog](https://earthquake.usgs.gov/fdsnws/event/1/) · [World Bank Countries API](https://datahelpdesk.worldbank.org/knowledgebase/articles/898590-country-api-queries)
- Every case appears in three conditions. The unanchored version shows only the claim. The masked version adds the names of the source fields and both record identifiers with the values withheld. The checked version uses that same source structure and the published values. Within each condition, keep the context fixed while varying five claim forms. Normalize the polarity inversion before analysis. Replacing a value, record identifier, or compared entity is outside the admissible neutral-form changes.
- Use the same three trained checkpoints and the seeded untrained control as the preceding natural study. Measure both literal token probabilities at temperature zero and preserve all raw scores and usage. Analyze the complete cases by domain and pooled. Use case-level paired stratified bootstrap intervals for checked minus masked and masked minus unanchored changes in ICC and AUROC. The masked contrast holds source labels and references constant while removing the facts needed for the decision. The unanchored comparison measures the effect of adding the record frame with its values withheld.
- Use the same point targets of 0.80 ICC and 0.85 AUROC. A route that meets only the discrimination target is unstable across neutral forms. A route that meets only the agreement target ranks the facts poorly. Report either kind of discordance per domain, with a separate diagnostic for the untrained control's pooled AUROC against 0.35 to 0.65. Passing only with the facts supplied supports the conditional instrument under that source policy. Claims about behavior across policies still require independent evidence.
- Check that a common positive affine change of log-odds units preserves the absolute-agreement calculation and pooled ranking within a route. Separately check that a strictly increasing transform of the pooled scores preserves their ranking. These are numerical scale checks. Cross-model comparisons of log-odds magnitudes still require an independently calibrated interval scale.

A separate retrieval reproduced the selected fields for all 48 USGS event records and 48 World Bank economy records. The verifier confirms that each underlying record is absent from the original study's selected cases.

The [registration](registration.json) binds all three conditions per model to one corpus and reserves 2,880 calls. To reproduce the plans and run one condition from a compiled checkout, start the endpoints listed in the registration.

```sh
study_dir=$(mktemp -d)
node research/experiments/anchor-metrology/corpus.mjs prepare \
  research/experiments/anchor-metrology/corpus.json.gz "$study_dir"
node build/src/daemon/cli.js org probe --input "$study_dir/qwen-checked.json" --report "$study_dir/qwen-checked-run.json"
node research/experiments/anchor-metrology/analysis.mjs "$study_dir" "$study_dir/summary.json"
```

## Original Qwen readout and conditional-score follow-up

All 720 Qwen calls in the original registration were metered. They returned 239 usable score pairs out of 240 unanchored calls, 236 out of 240 masked calls, and 240 out of 240 checked calls. The original comparison withheld scores for the two incomplete conditions. Five diagnostic calls repeated the missing prompts. All five returned `True` and both literal token scores. Three reproduced a combined probability below the original 0.999 floor. In those three calls the combined mass ranged from 0.99807 to 0.99884. [Original receipts and digests](original-qwen-evidence.json) · [Raw diagnostic responses](qwen-score-gaps-diagnostic.json.gz)

The separate [conditional Qwen registration](conditional-qwen-registration.json) reruns all three conditions on the same cases. Require both distinct admissible tokens and agreement with the selected response. Require the sum of their reported probabilities to lie within 0.01 of one. Keep the raw log scores and subtract the log of their summed mass from both to report the two-choice conditional probabilities. The resulting log odds equal the difference of the raw scores. A missing, duplicated, or materially unnormalized pair remains unusable. The 0.01 tolerance was set after diagnosing the original run, so this follow-up tests readout recovery on the same cases. Evaluate generalization on separate cases.

Generate the conditional plans in a separate directory by passing `conditional-qwen-registration.json` as the last argument to `corpus.mjs prepare`. Use the same registration as the last argument to `analysis.mjs` when scoring those runs.

The conditional rerun recovered all 720 metered pairs. Six had raw probability mass outside the original tolerance, distributed as one unanchored, four masked, and one checked. The first two conditions reached the discrimination target alone. Checked evidence reached both registered point targets in each source domain and pooled. [Rerun receipts and digests](conditional-qwen-evidence.json) · [Recomputed analysis](conditional-qwen-analysis.json)

| Evidence shown | Usable pairs | Pooled ICC | Pooled AUROC |
| :--- | ---: | ---: | ---: |
| Unanchored | 240/240 | 0.719 | 0.880 |
| Masked | 240/240 | 0.259 | 0.882 |
| Checked | 240/240 | 0.836 | 1.000 |

Adding the checked values to the masked record frame increased pooled ICC by 0.577 (95% case interval 0.542 to 0.609) and AUROC by 0.118 (0.050 to 0.194). Adding just the masked frame to the unanchored claim lowered ICC by 0.460 (−0.488 to −0.431), while the AUROC change was 0.002 (−0.094 to 0.095). The result measures how one model uses supplied evidence on these claims. Generalization of the conditional readout and the anchor effect requires separate cases and routes. [Unanchored receipts](conditional-qwen-unanchored-run.json.gz) · [Masked receipts](conditional-qwen-masked-run.json.gz) · [Checked receipts](conditional-qwen-checked-run.json.gz)

## Original SmolLM2, OLMo, and untrained conditions

Each route completed and metered 720 calls under the original score policy. Together with the original Qwen arm, the archive contains all 2,880 metered calls and 2,875 usable scores. [Receipts and digests](original-other-evidence.json) · [Recomputed original analysis](original-anchor-analysis.json)

| Route | Unanchored ICC / AUROC | Masked ICC / AUROC | Checked ICC / AUROC |
| :--- | ---: | ---: | ---: |
| OLMo | 0.167 / 0.743 | 0.027 / 0.795 | 0.093 / 0.849 |
| SmolLM2 | 0.167 / 0.819 | 0.049 / 0.696 | 0.161 / 0.839 |
| Untrained | 0.068 / 0.578 | −0.037 / 0.563 | 0.023 / 0.505 |

Providing the checked values increased OLMo's pooled ICC relative to masking by 0.066, with a 95% case interval of 0.046 to 0.086. Its checked ICC remained below 0.80. The paired AUROC change was 0.054, with an interval of −0.024 to 0.137. The untrained route's pooled AUROC fell within the registered diagnostic range in all three conditions on this cohort. Its paired checked-minus-masked intervals include zero on both measures.

For SmolLM2, checked values increased pooled ICC relative to masking by 0.111 (95% case interval 0.080 to 0.140) and AUROC by 0.142 (0.062 to 0.227). Its checked result still missed both registered targets. Across the trained routes, the observed response to supplied evidence varied by model.
