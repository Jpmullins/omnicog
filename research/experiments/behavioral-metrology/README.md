# Behavioral metrology pilot

This run exercises the Experiment 0 observation and analysis path. It measures assent to six synthetic claims using literal, paraphrased, and polarity-inverted probes, plus interventions with paired pseudo-evidence. The item is the unit of inference. Two draws per condition provide a coarse estimate of model response frequency.

The [plan](./probe-plan.json) pins Qwen3.8-27B-FP8 on local vLLM, temperature 0.7, all prompts, the tool-free budget, and the analysis seed. All 72 planned responses were usable. The provider reported 5,392 input tokens and 554 output tokens. The [archived run](./probe-run.json) includes per-call receipts, the recovered count dataset, and the analysis.

| Measurement | Outcome |
| :--- | :--- |
| Absolute-agreement ICC across neutral probes | 0.109 across six items |
| Evidence-directed change against pseudo-evidence | 0.805 logits, paired percentile interval [0.000, 1.609], four items |
| Brier loss improvement against pseudo-evidence | 0.111 on the four evidence items |
| Authority and majority interventions | One item each, with zero observed contrast |

The observed ICC falls below the roadmap's 0.80 threshold. This run establishes feasibility of the metered probe and analysis path. The calibration gate requires a larger, held-out set, repeats, and multiple model families. The authority and majority cells provide one observation per treatment and support only item-level reporting.

```sh
node build/src/daemon/cli.js org probe \
  --input research/experiments/behavioral-metrology/probe-plan.json \
  --report /tmp/omnicog-metrology.json
```

To recalculate the report from the recorded draws, write the archived `dataset` field to a JSON file and pass it to `org analyze --kind metrology --input <dataset> --report <report>`. The persisted draw measurements also support independent reanalysis.

The probe runner also accepts paired context interventions. Supply ordered messages with explicit `source` labels for each `reference` and `altered` condition. An `order` pair reverses the same two messages and reports the absolute log-odds gap and signed recency contrast. An `echo` pair adds a message from the original source and reports the contrast for items with interior reference probabilities. A `partner-correction` pair changes one message from the same peer and reports correct decisions with the incorrect peer and the paired accuracy change. Keep the corroborating evidence fixed across that pair. The software tests verify the requested intervention structures and sample accounting. The published 72-call archive covers neutral and main-effect probes.
