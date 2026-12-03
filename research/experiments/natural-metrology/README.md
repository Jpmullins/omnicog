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
