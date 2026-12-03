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
