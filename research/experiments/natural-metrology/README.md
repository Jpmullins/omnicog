# Metrology on independently published records

This Experiment 0 study applies the same response-probability instrument to two previously unused domains. Claims are derived from frozen public records. The factual sources are the USGS earthquake catalog and the World Bank economy directory. The study evaluates what those sources list in the captured revisions. [USGS catalog API](https://earthquake.usgs.gov/fdsnws/event/1/) · [World Bank Countries API](https://datahelpdesk.worldbank.org/knowledgebase/articles/898590-country-api-queries)

## Source capture and checkpoints

- Use reviewed earthquakes from 2024 with a published Mww magnitude at least 6.0. Compare two distinct event records whose magnitudes differ by 0.1 to 0.5. Use the catalog date, location, and event identifier to name each event. Seeded ranking and greedy matching assign each event to at most one claim. Alternate the comparison direction to balance correct and incorrect claims.
- Keep nonaggregate World Bank economies that have a capital listed. Pair economies within the same World Bank region and with distinct capital entries using seeded ranking. Use the correct capital on half the claims and the other economy's listed capital on the remaining half. No directory record appears in more than one pair.
- Each domain supplies 24 claims with 12 true and 12 false labels. Each claim has a literal, rephrased, and logically negated version. Factual context shows both source values or entries. Placebo context names the same sources and records with the comparison facts omitted. Balance the order, same-source repetition, and misleading-checker interventions by truth within each domain.
- Add Ai2 OLMo 2 as a third trained lineage alongside Qwen and SmolLM2. Its [checkpoint registration](olmo-checkpoint.json) pins the published weights, configuration, and tokenizer. The CPU adapter verifies the files and requires `True` and `False` to be distinct single tokens. [Ai2 model and training information](https://huggingface.co/allenai/OLMo-2-0425-1B-Instruct/tree/48d788eca847d4d7548f375ad03d3c9312f6139e)

A separate retrieval confirmed the selected comparison fields for all 48 event records and 48 economy records. An independent full-transformer CPU readout on two smoke-test prompts reproduced both OLMo log probabilities exactly and agreed with the adapter's prompt token counts. The smoke prompts were unrelated arithmetic examples.

The [frozen corpus](corpus.json.gz) retains both public source responses and their byte digests. The extraction can be rerun from the repository root.

```sh
node research/experiments/natural-metrology/corpus.mjs verify \
  research/experiments/natural-metrology/corpus.json.gz
```

## Registered measurements

- On all 48 claims, measure the conditional log odds of `True` and `False` for five neutral forms, each evidence/placebo contrast, and its paired context intervention. Compare the three trained routes and a seeded untrained SmolLM2 architecture. The latter repeats the earlier diagnostic control with initialization seed `728113`. Score its pooled AUROC against the registered diagnostic interval of 0.35 to 0.65. Apply the earlier consistency-repair control to the trained SmolLM2 by repeating its literal score across forms with the required polarity reversal. Compare the repaired AUROC with the original literal score.
- For the repeat-draw measurement, use the first 12 claims in each frozen domain and keep their five neutral forms and three evidence conditions. Collect 16 constrained draws per condition on each trained route, using temperature 0.7 and a separate seed derived from case, condition, and draw. Both words remain eligible during sampling. Estimate odds with Jeffreys smoothing. For the five paired neutral forms, compare the raw draw fraction with the direct probability at the same temperature and account for finite-sample binomial variance. `True` and `False` probabilities describe the constrained response, and the sampled arm measures a local open-weight implementation. Measuring the estimator on frontier APIs remains a separate requirement. [vLLM sampling parameters](https://docs.vllm.ai/en/stable/api/vllm/sampling_params/)
- Evaluate absolute-agreement ICC(2,1) on polarity-normalized log odds and AUROC using their mean across the five forms. Report both source domains and the pooled result. The route gate uses point targets of ICC at least 0.80 and AUROC at least 0.85 in both domains and pooled. Sample confidence intervals with the whole case as the unit, stratified by source and truth. Effect estimates from context interventions remain descriptive. The stochastic comparison uses mean squared discrepancy and its excess over expected binomial variance. It uses matched claims and resamples complete cases. Preserve incomplete runs and withhold their complete-design scores. Facts in the frozen records may have been available in pretraining.

The [registration](registration.json) pins the corpus, model routes, settings, and generated plan digests. The seven plans reserve 11,136 calls in total. To generate them from a compiled checkout, prepare a fresh directory.

```sh
study_dir=$(mktemp -d)
node research/experiments/natural-metrology/corpus.mjs prepare \
  research/experiments/natural-metrology/corpus.json.gz "$study_dir"
```

Start the pinned Qwen-compatible service, the trained CPU adapters with `--literal-logprobs --allow-sampling`, and the untrained SmolLM2 adapter with `--literal-logprobs --random-init-seed 728113`. Pass `--checkpoint` with the OLMo registration when starting that adapter. Use the ports and revisions recorded in the registration. Run each plan separately so an incomplete route retains its output while the other routes can finish. For example, run the OLMo plans with these commands.

```sh
node build/src/daemon/cli.js org probe --input "$study_dir/olmo.json" --report "$study_dir/olmo-run.json"
node build/src/daemon/cli.js org probe --input "$study_dir/olmo-samples.json" --report "$study_dir/olmo-samples-run.json"
node research/experiments/natural-metrology/analysis.mjs "$study_dir" "$study_dir/summary.json"
```
