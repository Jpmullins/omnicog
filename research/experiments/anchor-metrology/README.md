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
