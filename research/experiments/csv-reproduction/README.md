# CSV reproduction execution check

Two organization runs exercised the released interfaces against Qwen3.8-27B-FP8 on a local vLLM server. The three roles used one model family. The policy required two independent review assignments and at least one supporting receipt for approval. The deterministic CSV check recomputed the total as 42.

| Input claim | Decision | Inference calls | Input tokens | Output tokens | Tool calls | Journal |
| :--- | :--- | ---: | ---: | ---: | ---: | :--- |
| Total is 42 | Approved by quorum | 3 | 1,200 | 227 | 1 | [Clean case](./clean.jsonl) |
| Total is 41 | Rejected by reproduced counterexample | 3 | 1,206 | 216 | 1 | [Flawed case](./flawed.jsonl) |

The clean run used [organization.json](./organization.json). For the flawed run, change the claimed total in both `objective` and `checks[0].expected` from 42 to 41. Both runs use the same [pinned CSV](./measurements.csv). The provider routes declared zero API fees for local inference.

Run `omnicog org verify --archive <journal>` to reconstruct each decision. Run `omnicog org project --archive <journal> --recording <file>` to open the same evidence and decision sequence in the Observatory. The journals include provider request receipts, token counts, role outputs, and the independently recomputed total.

This check exercises the execution path on two known outcomes. Estimating the effect of organizational design requires matched baselines, additional independent tasks, and held-out evaluation.
