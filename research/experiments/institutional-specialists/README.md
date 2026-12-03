# Institution-specialized post-training pilot

[Corpus plan](plan.json) · [Training plan](training.json) · [Evaluation manifest](evaluation-manifest.json)

This Experiment 5 pilot tests three low-rank choice heads on a frozen Qwen2.5-7B-Instruct checkpoint. The falsifier must cite a reproducible contradiction or abstain. The adjudicator must use the current signed evidence even when influential peers disagree. The compressor must preserve the scope, claim, and current receipt ID while dropping sender metadata. The simulator uses synthetic arithmetic and evidence provenance. It passes selected reports through the production kernel to measure downstream decisions separately from exact role accuracy. [Pinned checkpoint](https://huggingface.co/Qwen/Qwen2.5-7B-Instruct/tree/a09a35458c702b33eeacc393d103063234e8bc28)

## Registered design

- Train on 96 independent cases from inventory totals and rounded rates. Each case produces one judgment per role. Reserve the 54 delivery-balance cases for checkpoint selection. Hold out 96 measurement-span and weighted-count cases. All three splits use separate case seeds and whole task families. Use opaque scope IDs in prompts. Shuffle the balanced outcomes, evidence IDs, and answer positions. Sample the stale and unverified offsets and both peer opinions independently of the verified result. The first corpus draft coupled stale values to the correct answer. The corrected corpus replaces it before fitting, and all reported measurements use the corrected digest.
- Give both the frozen baseline and adapted head the same prompt and four permissible response letters. Train a rank-eight update on just those output rows using exact expected reward over the four choices. Penalize divergence from the frozen policy. Train the first two heads subject to a precision floor of 0.80 and a recall floor of 0.50. Constrain the compressor's retention of sender metadata. Use the registered calibration split to select a checkpoint before extracting holdout features. Compare with the larger local Qwen3.8-27B endpoint on the same prompts and response contract.
- Measure paired exact role accuracy, minority correctness when the majority is misleading, precision and recall of grounded rejection, and compressor metadata leaks. Evaluate decisions using ordinary kernel journals. Use one-sided exact binomial precision bounds adjusted across model arms and rejection roles. Report paired case-bootstrap intervals adjusted across role and comparator contrasts. A role clears the rejection gate only when its lower precision bound reaches 0.80 and observed recall reaches 0.50. Treat an invalid response as a role error.
- The bounded choice head tests verifiable policy optimization with a complete action set. Open-ended generation, sampled rollout training, frontier-model parity, and the roadmap's inference-cost gate require separate experiments. Report token counters separately for local readout and provider completion. Their counts alone do not establish a serving-cost ratio.

For the registered rejection precision floor $p$, the training constraint is $\mathbb{E}[pI_{\rm reject}-I_{\rm verified\ reject}]\le0$. A separate constraint requires recall on cases with a verified contradiction. Projected dual ascent adjusts the penalties for both violations. Each head maximizes the exact probability-weighted reward over its four legal actions, with a KL penalty against the frozen choice distribution. A rank-eight linear update changes only the four registered output rows. Checkpoint selection minimizes the registered empirical constraint violation on calibration, then prefers higher exact accuracy and the earlier step. [Low-rank adaptation](https://arxiv.org/abs/2106.09685)

## Prepare the registered corpus

From a compiled checkout, copy the two input files to a new output directory.

```sh
study_dir=$(mktemp -d)
cp research/experiments/institutional-specialists/{plan,corpus-manifest}.json "$study_dir/"
node build/src/daemon/cli.js bench --manifest "$study_dir/corpus-manifest.json" --report "$study_dir/corpus-summary.json"
```

## Train and evaluate

Use the pinned model snapshot and a Python environment with Torch, Transformers 5.17.0, and Safetensors. The trainer checks all model shards and registered config and tokenizer files. Its CUDA mode transfers one decoder layer at a time and caps its allocator at 3 GiB. It verifies streamed features on development prompts against the standard decoder running on the same device with weight offload hooks. The first attempt stopped before fitting because CPU and CUDA BF16 logits differed beyond the parity tolerance. The same-device check retains that tolerance. The default CPU mode uses the standard decoder. Holdout extraction starts after the selected heads have been saved, hashed, and loaded back from Safetensors.

```sh
python research/experiments/institutional-specialists/train-specialists.py \
  --training research/experiments/institutional-specialists/training.json \
  --corpus "$study_dir/corpus.json" --snapshot /path/to/pinned/snapshot \
  --output "$study_dir/trained" --device cuda
```

To score a frozen set of trained heads without fitting again, run the same command in a fresh output directory with `--checkpoint specialist-heads.safetensors --checkpoint-sha256 <digest>`. The tester checks the digest, every head's shape and numeric type, and finite weights before evaluating the retained splits.

For the live comparison, combine `plan.json` as the `plan` property of `reference-route.json` and save `reference-input.json` alongside `reference-manifest.json`. Run `bench` with that manifest and a fresh summary path. For evaluation, write `{ "plan": ..., "predictions": ... }` as `evaluation-input.json` alongside `evaluation-manifest.json`. Use the trainer's `predictions.json` and attach `reference-run.json`'s `reference` object as its optional `reference` field. The evaluation regenerates the corpus, checks its digest and complete split coverage, and produces ordinary institutional sample journals.

## Results

The registered run fit three rank-eight heads with 86,112 parameters on the frozen 7,615,616,512-parameter checkpoint. Calibration selected step 96 for the falsifier, step 0 for the adjudicator, and step 112 for the compressor. The adjudicator therefore retained its original logits. The same-device parity check found zero difference in the four test choice logits. The CUDA process reserved a maximum of 1,568,669,696 bytes. [Training report](training-report.json)

| Role | Frozen 7B | Selected 7B | Local 27B reference |
| :--- | ---: | ---: | ---: |
| Falsifier | 62/96 | 61/96 | 70/96 |
| Adjudicator | 58/96 | 58/96 | 60/96 |
| Compressor | 67/96 | 82/96 | 96/96 |

The compressor gained 15.6 percentage points over the frozen base, with an adjusted paired interval of 6.3 to 26.0 points. Its exact choices rose from 36 to 44 on measurement spans and from 31 to 38 on weighted counts, with 48 cases in each family. Its downstream institutional decisions improved from 81/96 to 92/96. All three arms selected zero packets containing sender metadata. The adapted compressor still trailed the local 27B reference by 14.6 points, with an adjusted interval for the gap of 6.3 to 25.0 points.

A post hoc rule using only visible prompt fields selected the correct packet in 96/96 holdout cases. It read the printed scope, claimed value, and explicitly marked current receipt, then matched the option containing exactly those three fields. The verifier reproduces this control. The training lift therefore measures how reliably the small model follows an explicit evidence-selection rule. General compression would require choosing which claims and sources to retain when their relevance and status are less explicit. [Archive verifier](../../../scripts/verify-cie-evidence.mjs)

No rejection arm cleared the registered precision-and-recall gate. The adapted falsifier grounded 9 of 27 rejection attempts and recovered 9 of 32 true refutations. Its lower precision bound was 0.139. The adjudicator grounded 17 of 38 attempts and recovered 17 of 32 true refutations, with a lower precision bound of 0.257. The matched adjudicator was correct on 6/16 misleading-majority holdout cases, compared with 10/16 for the larger reference. The reported accuracy changes concern this bounded synthetic choice task. [Paired evaluation and sample kernel journals](evaluation.json.gz)

An exploratory error breakdown found that 16 of the adapted falsifier's 18 ungrounded rejections cited a stale or unchecked receipt. The other two used the current receipt without a verified contradiction. For the local 27B adjudicator, 22 of 23 ungrounded rejection attempts cited the current receipt. The kernel checked the receipt's finding before treating the attempt as a veto.

All 288 live reference responses were valid and metered. The reference reported 58,611 input and 576 generated tokens. The frozen and adapted heads each read 56,314 input tokens and selected 288 single-token choices from cached features during holdout evaluation. Serving latency and comparable serving cost remain open. The saved local checkpoint is pinned by SHA-256 `d0b9f5f98e30d4969ea9a6d4580e3ea42b57118529f6a89833d9fbb79089c27f`. [Recorded predictions](predictions.json.gz) · [Metered reference run](reference-run.json.gz) · [Evaluation digest](evaluation-summary.json)

A fresh CUDA process loaded the saved checkpoint by digest, extracted the 162 calibration and 288 holdout cases again, and reproduced the frozen and adapted predictions byte for byte. It used the replay path with the optimizer skipped. The local predictions file for those two arms had SHA-256 `622bcb2f0d1294f7a94ad54ed59480777b9fd52f4c7476b97c196c891368c52b` on both runs.

The kernel's opt-in `evidence-packets` policy provides a deterministic baseline for work with configured checks. It projects draft citations to artifact digests, receipt findings, and receipt IDs. Measuring how well a trained compressor preserves open-ended findings would also require testing which relevant claims it drops, alters, or adds when the needed evidence exceeds those configured checks. [Configure checked handoffs](../../operations.md#charter-and-benchmark-manifests)
