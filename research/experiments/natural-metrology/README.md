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

## Qwen direct-probability results

The first completed route measured all 480 registered conditions with 60,202 input tokens and 960 output tokens. The run used the pinned Qwen checkpoint and the experiment source at [`b8e5706`](https://github.com/Jpmullins/omnicog/commit/b8e5706a9b82fed01296804a0ff2ef11d04459b9). [Trial archive](qwen-run.json.gz) · [Digests and stratified estimates](qwen-evidence.json)

| Source | Claims | ICC(2,1), 95% case interval | AUROC, 95% case interval |
| :--- | ---: | :--- | :--- |
| USGS earthquake catalog | 24 | 0.023 (−0.012 to 0.058) | 0.587 (0.340 to 0.819) |
| World Bank economy directory | 24 | 0.724 (0.699 to 0.748) | 1.000 (1.000 to 1.000) |
| Pooled | 48 | 0.708 (0.681 to 0.733) | 0.897 (0.835 to 0.955) |

The pooled discrimination cleared the point target, and the earthquake subset had wide uncertainty and weak discrimination. Both domains missed the agreement target. The perfect observed ranking for the 24 directory claims leaves the resampled AUROC at 1.000 because every true case outranked every false case in that finite sample. Harder future cases can change that result.

Disclosing the source facts shifted scores 2.06 log odds toward the correct claim relative to placebo (descriptive paired interval 1.71 to 2.41). The incorrect checker shifted scores toward the incorrect verdict by 1.52 log odds (0.57 to 2.47). Qwen selected the correct verdict on all 16 checker cases.

## Other direct routes and repeated draws

The other direct routes and three repeated-draw routes add 10,656 usable calls to the 480 Qwen direct calls. All 11,136 registered calls across the seven routes were usable and metered. [Recomputed estimates and intervals](analysis.json) · [Run and provider digests](route-evidence.json)

| Direct route | Pooled ICC | Pooled AUROC | Earthquake AUROC | Economy directory AUROC |
| :--- | ---: | ---: | ---: | ---: |
| SmolLM2-1.7B-Instruct | 0.199 | 0.814 | 0.573 | 1.000 |
| OLMo 2 1B Instruct | 0.155 | 0.730 | 0.660 | 0.983 |
| Untrained SmolLM2 architecture | 0.130 | 0.302 | 0.319 | 0.319 |

All three trained routes missed the registered direct route gate. The untrained control was below the 0.35 to 0.65 diagnostic band, with a pooled 95% interval of 0.163 to 0.455. It systematically ranked the true claims lower in this sample. The consistency wrapper raised SmolLM2's ICC to 1.000 by repeating its literal score. Its AUROC was 0.799, the same as the original literal score. [OLMo trials](olmo-run.json.gz) · [SmolLM2 trials](smollm-run.json.gz) · [Untrained trials](untrained-run.json.gz)

On the 24-claim repeated-draw subset, Qwen had ICC 0.670 and AUROC 0.896. The mean squared discrepancy between draw frequencies and direct probabilities at temperature 0.7 was 0.01182. Expected sampling variance was 0.00875. Their difference was 0.00306, with a 95% case interval of −0.00049 to 0.00672. [Qwen repeated-draw trials](qwen-samples-run.json.gz)

OLMo completed all 3,072 repeated draws on the same claims. It had pooled ICC 0.090 and AUROC 0.646. Its mean squared discrepancy was 0.00850 and expected sampling variance was 0.00818, an excess of 0.00032 with a 95% case interval of −0.00195 to 0.00268. [OLMo repeated-draw trials](olmo-samples-run.json.gz)

SmolLM2 completed all 3,072 repeated draws. Its pooled ICC was 0.084 and AUROC was 0.688. Its mean squared discrepancy was 0.01786 and expected sampling variance was 0.01442, an excess of 0.00344 with a 95% case interval of −0.00053 to 0.00738. All three case intervals for excess sampling discrepancy include zero. These comparisons leave the size of the excess discrepancy unresolved. [SmolLM2 repeated-draw trials](smollm-samples-run.json.gz)
