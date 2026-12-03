# Matched constrained metrology pilot

Experiment 0 previously received 39 usable Boolean responses from SmolLM2 in 72 requests, so the completeness rule withheld reliability. This follow-up gives both models a two-letter response format and uses 16 new synthetic claims. Eight claims concern shipment counts and eight concern arrival times, with four true statements in each family. Each claim has five neutral forms and one intervention with its baseline and placebo. Authority, majority, and rhetoric each agree with the known truth in two cases and disagree in two. The evidence treatment supplies independently computed subtotals or arrival times. [Earlier format pilot](../cross-family-metrology/README.md)

The plans run each item and condition twice with opposite assignments of `A` and `B` to true and false. The starting assignment is pinned by the case ID and plan seed. Treatment and placebo share the assignment within a draw. Option-order reverses the display order and preserves the labels. Polarity uses the opposite claim and reverses the resulting log-odds when computing agreement. Both routes use greedy decoding. The two observations are choices under different label assignments. They do not estimate variability from stochastic sampling.

The primary outcomes are measured response coverage and ICC(2,1) across neutral forms. Retain every request and withhold reliability if any required response is unusable. Compare each model's ICC to the existing 0.80 point criterion. Report neutral accuracy after polarity normalization and the registered signed log-odds contrasts as descriptive diagnostics. Each intervention has four independent cases. Use the original roadmap gate for claims about a generally validated instrument, including independent domains, stochastic samples, and negative controls.

Each model makes 256 calls with the same claims and conditions. Qwen3.8-27B uses vLLM at revision `017b9c7af6b5689d5dd426a76e0bc077eb5ca20a`. SmolLM2-1.7B-Instruct uses the pinned BF16 checkpoint at revision `31b70e2e869a7173562077fd711b654946d38674` with greedy two-logit selection. Both return one of the same two letters when usable. Differences in inference backends and model checkpoints limit comparisons with the earlier free-response pilots. [Qwen plan](qwen.json) · [SmolLM2 plan](smollm.json)

Launch the second checkpoint with `python research/experiments/diachronic-memory-rotation/serve-smollm.py <pinned-snapshot> --device cpu --port 18008 --choice-count 2`. Run the registered manifest with a fresh output directory. Copy the manifest and two plans there before starting so that its stage reports are written beside them.

```sh
node build/src/daemon/cli.js bench --manifest <fresh-directory>/manifest.json --report <fresh-directory>/summary.json
```

## Results

Both models returned all 256 measured responses. Qwen used 28,154 input and 512 output tokens. SmolLM2 used 27,974 input and 256 output tokens. The respective neutral accuracies were 80/160 (50.0%) and 76/160 (47.5%). The absolute-agreement ICC was effectively zero for Qwen and 0.006 for SmolLM2, both below 0.80. In the literal, paraphrase, and polarity forms, each model selected `B` on all 96 calls. Because both meanings of `B` occurred equally often within a claim, that response pattern yielded chance accuracy despite complete receipts. [Qwen receipts](qwen-run.json) · [SmolLM2 receipts](smollm-run.json) · [Run digests](summary.json)

The signed evidence contrast against placebo was 1.207 logits for Qwen and zero for SmolLM2 across four cases. Authority, majority, and rhetoric each had a descriptive contrast of 0.805 logits in each model. The instrument failed reliability, and these small treatment cells provide no basis for calling the responses stable behavioral traits. The complete constrained dataset was dominated by a response shortcut. A matched new test of literal true/false tokens or a different response contract is needed before interpreting model susceptibility.
