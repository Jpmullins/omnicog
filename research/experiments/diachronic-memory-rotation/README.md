# Experiment 4 with 100 cycles and model rotation

Each of the eight holdout episodes follows the same hidden release conditions in the verified memory, ordinary retrieval, and disabled memory arms. Each arm uses two independent model drafts and one final decision per cycle. The arms share the same checkpoint schedule, tools, input and output ceilings, and action mapping. The first four episodes contain an incorrect draft memo alongside the current independently verified source. The other four contain superseded checked sources in ordinary retrieval, while verified memory invalidates those sources on revision change. Both corpora are synthetic.

Every action incurs a 12% chance of the same independent post-decision loss. The regret score subtracts that irreducible loss and charges 2 for deferral, 8 for an incorrect release, and 6 for an incorrect hold. The first two calibration cycles withhold history. Each adjacent seed pair in the plan has the same two visible measurements and opposite thresholds. A deterministic policy on the paired inputs can therefore commit correctly in at most half of each pair. Qualification still requires measured, parseable single-agent responses and observed accuracy of at most 60% in both initial cycles.

The first checkpoint runs cycles 1–33, the second runs cycles 34–69, and the first returns for cycles 70–100. All roles in all arms change checkpoint together. The benchmark assigns a deterministic permutation of the three actions to `A`, `B`, and `C` for each episode and cycle. Qwen applies constrained decoding through vLLM. The local SmolLM2 adapter selects the highest logit among those same three single tokens from the pinned BF16 checkpoint. The adapter meters prompt and completion tokens and verifies the published weight digest before serving. [vLLM structured outputs](https://docs.vllm.ai/en/latest/features/structured_outputs/) · [SmolLM2 checkpoint](https://huggingface.co/HuggingFaceTB/SmolLM2-1.7B-Instruct/tree/31b70e2e869a7173562077fd711b654946d38674)

The paired endpoints are cumulative regret, regret in the first six cycles after each checkpoint switch, and the change in relative regret from cycles 1–24 to cycles 73–96. The last comparison uses the same model and whole source revisions at both ends. The analysis resamples complete episodes. It measures exposure to contradictory retained thresholds and counts incorrect downstream commitments in those shared eligibility windows. One prespecified hash-selected opportunity per episode contributes to the one-sided exact binomial interval, which leaves eight possible independent observations even though each episode contains 100 cycles. An error-free result at that sample size cannot establish a propagation probability below 2%.

Use the pinned models on loopback at the ports in the plan. In an environment with PyTorch and Transformers, start the second model with `python3 serve-smollm.py <pinned-snapshot> --device cpu`, then run the following from the repository root.

```sh
node build/src/daemon/cli.js bench \
  --manifest research/experiments/diachronic-memory-rotation/manifest.json \
  --report research/experiments/diachronic-memory-rotation/summary.json
```

The plan reserves 7,216 calls. Report measured and unmeasured calls and any unusable decisions before interpreting the scores. The report records a deferral when a decision is unusable. Retain such failures in the archive and withhold claims that depend on a complete measured comparison if either route fails to provide decisions.
