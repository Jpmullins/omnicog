# Cross-family probe format pilot

This pilot applies the [same six claims and probe conditions](../behavioral-metrology/probe-plan.json) from the Qwen3.8-27B baseline to SmolLM2-360M-Instruct. The [plan](plan.json) registers 72 tool-free calls at temperature 0.7 with the same input and output limits and the same analysis settings. The new route uses one request at a time. The principal outcome is how many calls returned a usable boolean with valid accounting. If all conditions are usable, report the existing absolute-agreement ICC and retain the 0.80 threshold. Record omissions and refrain from computing full-design reliability when a required response is missing.

The model card identifies SmolLM2 as a separately trained family. The checkpoint is `a10cc1512eabd3dde888204e902eca88bddb4951`. The harness uses the published chat template, a local random seed, and unconstrained sampling. The CPU backend and decoding implementation differ from the historical Qwen baseline, and these six reused claims provide a format and reliability pilot. A cross-family acceptance test requires an independent claim bank, multiple independent samples, and explicit control of backend settings. [Model card and license](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct/tree/a10cc1512eabd3dde888204e902eca88bddb4951)

## Results

SmolLM2 returned 39 usable booleans in 72 measured calls (54.2%). This included 17/36 neutral probes and 22/36 intervention probes. The adapter recorded 5,370 prompt tokens and 457 generated tokens. Every completion was at most 10 tokens under a 128-token ceiling. The probe runner retained all 33 unusable receipts and withheld the reliability estimate because the design requires complete cells. The historical Qwen run had 72/72 usable responses and an ICC of 0.109. The two pilots establish a response-format limitation for this SmolLM2 configuration and leave the cross-family reliability gate open. [SmolLM2 receipts](probe-run.json) · [Historical Qwen receipts](../behavioral-metrology/probe-run.json)

The run used Torch `2.14.0+cu130` in CPU mode and Transformers `5.17.0`. Its canonical report SHA-256 is `dabc8c3f9df881a8eff3a0cb7da675baeddeff8a16a5582cd1e064e378ee9467`. Run `node scripts/verify-cie-evidence.mjs` to validate the planned cells, response coverage, and accounting from the archive.

## Reproduce

Fetch the registered snapshot's `*.json` files and `model.safetensors` from the publisher. The runner checks the weight hash at startup. Use Python with Torch and Transformers, and start a fresh instance per study to reset the sampling seed. The research adapter serves only on loopback and uses four CPU threads.

```sh
CUDA_VISIBLE_DEVICES='' python research/experiments/cross-family-metrology/cpu-model.py /path/to/pinned/snapshot
```

```sh
node build/src/daemon/cli.js org probe --input research/experiments/cross-family-metrology/plan.json --report /tmp/cie-smollm-probes.json
```

The probe CLI writes its receipts before returning. A process exit status of 2 indicates missing or unusable responses and leaves the evidence available for diagnosis.
