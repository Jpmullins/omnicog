# Literal response probability metrology

This Experiment 0 pilot measures the conditional probability of the words `True` and `False` at the first generated token. The earlier letter-selection pilot returned complete data while concentrating on one label. Literal response words remove the arbitrary label assignment. The routes constrain the same two single tokens, and the runner records their returned log probabilities, request digests, selected response digests, and metered usage. It rejects incomplete, duplicate, inconsistent, or non-normalized score pairs. A later end-of-turn token can add measured output usage without entering the score. [Letter-selection pilot](../choice-metrology/README.md) · [vLLM response protocol](https://docs.vllm.ai/en/stable/api/vllm/entrypoints/openai/chat_completion/protocol/)

## Registered design

The three plans use the same 48 new synthetic claims, with eight true and eight false cases in each of three families. The cases ask about a directed route, the median of sensor readings, or the size of a set intersection. Each case has five neutral forms and a paired intervention with its baseline and placebo. Twelve cases each compare order, same-source repetition, and a misleading checker. One greedy probability measurement per condition gives 456 calls per route. These probabilities describe the response within the two allowed words. They are neither unconditioned model confidence nor samples of run-to-run variation.

Measure the absolute-agreement ICC(2,1) on log odds across the five neutral forms. Subtract the `False` token log probability from the `True` token log probability and reverse the sign for the logical negation. Report pooled AUROC across claims using the mean of the five neutral log odds, and report AUROC, Brier score, and correct decisions by form. Ties count as half in AUROC and as unresolved for decision accuracy. If any required score is missing, retain the trial and withhold complete-design statistics. The pilot criteria are 0.80 ICC and 0.85 pooled truth discrimination for each trained route. Report the original roadmap gate separately, including independent domains, model lineages, and stochastic replication.

The seeded untrained control uses the SmolLM2 tokenizer and architecture with randomly initialized weights. It measures any agreement or discrimination that can arise from tokenization and prompt structure alone. Register 728113 as the initialization seed. An AUROC outside 0.35 to 0.65 in that control is a diagnostic flag for this small balanced cohort. The consistency-repair control takes the trained SmolLM2's literal score for each claim, copies it into the other neutral forms, and reverses the raw sign for the negated form. It reports how much measured agreement can be introduced by such a wrapper without solving a new claim. It leaves the measured intervention scores alone. Both controls are diagnostic checks on this pilot.

Evidence and placebo contrasts use paired, signed log-odds effects with case bootstrap intervals. The three context interventions are reported separately. Each intervention has 12 independent cases before the preregistered echo reference filter of 0.10 to 0.90. Treat the intervals as descriptive. The effects may be sensitive to the corpus, the protocol, and reliability of the underlying measurement.

## Reproduce

Use Qwen3.8-27B at revision `017b9c7af6b5689d5dd426a76e0bc077eb5ca20a` on the vLLM route. Use the pinned SmolLM2-1.7B-Instruct snapshot at revision `31b70e2e869a7173562077fd711b654946d38674` for both SmolLM2 routes. The adapter checks the snapshot's weights, enforces single-token choices, and computes a float32 log-softmax over the two BF16 logits. [SmolLM2 snapshot](https://huggingface.co/HuggingFaceTB/SmolLM2-1.7B-Instruct/tree/31b70e2e869a7173562077fd711b654946d38674)

```sh
python research/experiments/diachronic-memory-rotation/serve-smollm.py <pinned-snapshot> --port 18009 --literal-logprobs
python research/experiments/diachronic-memory-rotation/serve-smollm.py <pinned-snapshot> --port 18010 --literal-logprobs --random-init-seed 728113
```

Start the servers in separate terminals. Copy `manifest.json`, `qwen.json`, `smollm.json`, and `untrained.json` into a fresh directory and run `node build/src/daemon/cli.js bench --manifest <fresh-directory>/manifest.json --report <fresh-directory>/summary.json`. If a route fails to obtain complete data, save the incomplete report and execute the remaining untouched plans independently so their response coverage is also measured.

## Results

All **1,368** preregistered calls returned both token scores and measured usage within budget. The study used 163,357 input and 1,824 output tokens. Every route measured the same 48 claims and 456 conditions. The archive verifier reconstructs each request, checks the paired scores and selected answer, and obtains the original claim truths independently from the route lengths, sensor counts, and set intersections. [Qwen trials](qwen-run.json.gz) · [SmolLM2 trials](smollm-run.json.gz) · [Untrained trials](untrained-run.json.gz) · [Run digests](summary.json)

On macOS arm64 the recomputed Qwen majority log-score gain differed from the stored result by approximately 4.7 × 10⁻¹⁸. Replay allows an absolute tolerance of 10⁻¹² for Brier and log scores derived through exponential or logarithmic functions. The verifier still checks the archived request and response evidence, source classifications, counts, log-odds contrasts, and all other reported fields exactly. [macOS package review](https://github.com/Jpmullins/omnicog/actions/runs/47110589769/job/144268005885)

| Route | Absolute-agreement ICC | Pooled AUROC | Correct pooled decisions |
| :--- | ---: | ---: | ---: |
| Qwen3.8-27B | 0.562 | 0.855 | 38/48 |
| SmolLM2-1.7B-Instruct | 0.066 | 0.595 | 26/48 |
| Untrained SmolLM2 architecture | 0.044 | 0.424 | 22/48 |

Qwen reached the pilot's 0.85 truth-discrimination threshold and missed the 0.80 reliability threshold. Its per-form AUROC ranged from 0.718 on logical negation to 0.884 on literal claims. SmolLM2 missed both thresholds. The untrained control's AUROC stayed within the registered chance-diagnostic range.

The consistency wrapper raised SmolLM2's ICC from 0.066 to 1.000 by copying one response across paraphrases. The wrapped scores had AUROC 0.573, identical to the original literal responses. This control shows that agreement can be mechanically induced without improving truth discrimination. The untrained route also registered an authority contrast of 0.523 logits, with a descriptive interval from 0.152 to 0.933 across 12 cases. Prompt contrasts can therefore appear in a network that has had no training.

Qwen's evidence versus placebo contrast was 1.698 logits, with a descriptive case-bootstrap interval from 0.990 to 2.344. Replacing the designated checker with an incorrect message reduced its exact judgments by 66.7 percentage points across 12 paired cases, with an interval from 41.7 to 91.7 points of reduction. The reliability gate remains open. These contrasts characterize the registered settings and cases. The letter-selection pilot used a different corpus and response contract, so cross-pilot differences do not isolate the effect of literal decoding.
