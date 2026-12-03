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

## Results

The run used the preregistered code and plan at `1fabff5e4af0d7924132bac36adfe9f73e0a0051`. All 7,216 calls returned measured, usable decisions within budget. Providers recorded 1,334,730 input and 11,840 output tokens. The single agent was correct in 4/8 cases in each of its first two cycles, with average regrets of 4 and 3. The independent post-decision loss applied to every action, including actions chosen using correct evidence. [Run archive](memory-run.json.gz) · [Manifest and report digests](summary.json)

| Matched arm | Mean regret per 100-cycle episode | Incorrect commitments over 800 cycles |
| :--- | ---: | ---: |
| Verified evidence memory | 238.50 | 162 |
| Ordinary retrieval | 268.25 | 189 |
| Memory disabled | 286.00 | 205 |

Paired cumulative regret for verified memory fell by 29.75 units versus retrieval, with a 95% episode-bootstrap interval of 19.50 to 40.50 units of improvement. It fell by 47.50 versus no memory, with an interval of 31.25 to 66.75. Both simulated corpora showed lower mean regret. The matched same-model adaptation estimate, which compares the first and last 24-cycle windows, was −0.260 per cycle versus retrieval (95% interval −0.542 to 0.052) and −0.188 versus no memory (−0.708 to 0.375). Both intervals span zero. The first six cycles after the switch to SmolLM2 had a paired interval against retrieval that spanned zero. After the return to Qwen, that interval was −1.417 to −0.125 per cycle.

Ordinary retrieval exposed a wrong threshold in all 608 shared opportunity cycles. Verified memory forwarded no wrong thresholds in those cycles. It still made 150 wrong commitments during the shared opportunities, compared with 176 for retrieval and 187 without memory. Under the registered one-opportunity-per-episode analysis, verified memory made two errors in eight opportunities, with an exact one-sided 95% upper bound of 60.0%. These results support lower regret in the simulated trajectories and leave the adaptation and 2% rare-error gates open. Independent living codebases and research corpora remain outside the measured population.
