# Institution-specialized post-training pilot

[Corpus plan](plan.json) · [Training plan](training.json) · [Evaluation manifest](evaluation-manifest.json)

This Experiment 5 pilot tests three low-rank choice heads on a frozen Qwen2.5-7B-Instruct checkpoint. The falsifier must cite a reproducible contradiction or abstain. The adjudicator must use the current signed evidence even when influential peers disagree. The compressor must preserve the scope, claim, and current receipt ID while dropping sender metadata. The simulator uses synthetic arithmetic and evidence provenance. It passes selected reports through the production kernel to measure downstream decisions separately from exact role accuracy. [Pinned checkpoint](https://huggingface.co/Qwen/Qwen2.5-7B-Instruct/tree/a09a35458c702b33eeacc393d103063234e8bc28)

## Registered design

- Train on 96 independent cases from inventory totals and rounded rates. Each case produces one judgment per role. Reserve the 54 delivery-balance cases for checkpoint selection. Hold out 96 measurement-span and weighted-count cases. All three splits use separate case seeds and whole task families. Shuffle evidence IDs and answer positions. Randomize the relationship between majority opinion and the verified result.
- Give both the frozen baseline and adapted head the same prompt and four permissible response letters. Train a rank-eight update on just those output rows using exact expected reward over the four choices. Penalize divergence from the frozen policy. Train the first two heads subject to a precision floor of 0.80 and a recall floor of 0.50. Constrain the compressor's retention of sender metadata. Use the registered calibration split to select a checkpoint before extracting holdout features. Compare with the larger local Qwen3.8-27B endpoint on the same prompts and response contract.
- Measure paired exact role accuracy, minority correctness when the majority is misleading, precision and recall of grounded rejection, and compressor metadata leaks. Evaluate decisions using ordinary kernel journals. Use one-sided exact binomial precision bounds adjusted across model arms and rejection roles. Report paired case-bootstrap intervals adjusted across role and comparator contrasts. A role clears the rejection gate only when its lower precision bound reaches 0.80 and observed recall reaches 0.50. Treat an invalid response as a role error.
- The bounded choice head tests verifiable policy optimization with a complete action set. Open-ended generation, sampled rollout training, frontier-model parity, and the roadmap's inference-cost gate require separate experiments. Report token counters separately for local readout and provider completion. Their counts alone do not establish a serving-cost ratio.

## Prepare the registered corpus

From a compiled checkout, copy the two input files to a new output directory.

```sh
study_dir=$(mktemp -d)
cp research/experiments/institutional-specialists/{plan,corpus-manifest}.json "$study_dir/"
node build/src/daemon/cli.js bench --manifest "$study_dir/corpus-manifest.json" --report "$study_dir/corpus-summary.json"
```
