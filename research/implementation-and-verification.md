# Suite implementation and verification

The suite should support a complete workflow from a versioned organization specification to a reproducible record of what the organization did, what it spent, and why its decisions changed. Omnicog is the desktop surface for that workflow. The same runtime should be usable from a headless benchmark.

## Stages

Each stage has an acceptance check. Commit and push the stage, then review the published diff and record any findings before relying on it in a later stage. Record the command, commit, environment, and outcome for each release check.

| Stage | Work | Acceptance |
| :--- | :--- | :--- |
| Foundation | Bring the complete founding brief, deliverables, and previous reviews onto current Omnicog. Establish one implementation plan and one evidence register. | Every listed research artifact is present. The branch includes current Omnicog and the Antigravity research history. The existing test suite passes. |
| Coordination and audit | Implement the organization specification, deterministic transitions, communication rules, separate review authority, budget reservations, and durable event ledger. | Tests show blind-round isolation, correct handling of dissent and failures, safe retries, a closed budget under concurrent reservations, and replay of the same recorded state. |
| Execution and workbench | Connect model and tool adapters, retain inference and evidence receipts, and expose the run through the CLI and Observatory. | Run a complete recorded workflow with bounded resources and a verifiable result. Exercise direct inference, provider receipt accounting, replay, and failure recovery through their supported entry points. |
| Research and evaluation | Reconcile the formal framework, experiment definitions, and source claims. Implement reproducible metrology, matched-budget baselines, paired evaluations, and task-level uncertainty for Experiments 0–5, with pinned inputs, documented controls, and recorded results. | Recover the reported metrics from the archived configuration and outputs. State the experimental conditions, uncertainty, and results for each claim. Check results from fixtures and actual model runs independently. |
| Persistence and adaptation | Add evidence-linked memory, contradiction and supersession, selective re-verification, organization compilation, model rotation, and governance. Evaluate the specialist and communication proposals with explicit controls and cost accounting. | Demonstrate decisions reopening when evidence changes, repeatable operation across episodes and restarts, and measurable comparisons with the relevant memory and routing baselines. |
| Production release | Complete supported deployment and interoperability paths, access control, observability, backup and restore, failure drills, and operating documentation. Reconcile the product, commercial, and evidence documents with the implementation. | Run build, packaged smoke, integration, and recovery checks from a clean checkout. Verify the pushed release commit and its artifacts. Record external studies and commercial milestones only where evidence exists. |

## Evidence

The [decision and evidence tracker](deliverables/G-decision-and-evidence-tracker.md) keeps claims tied to their evidence. Unit and integration tests establish software behavior under recorded conditions. An empirical result needs the dataset and configuration, a comparison and scoring rule, the actual runs, and an analysis of uncertainty. Commercial evidence needs observed discovery, commitments, or usage. The original [roadmap](deliverables/C-research-roadmap.md) outlines longer-horizon experiments and financing gates.

The [continuing viability benchmark](experiments/continuing-viability/README.md) defines the acceptance workloads. They have no zero-risk winning policy. To qualify, each workload must produce weak single-agent performance in both initial feedback cycles on a prespecified calibration set. Holdout analysis keeps the full trajectory, with particular attention to preventable loss, recovery, and resource use.

## Review log

| Stage | Published review | Evidence |
| :--- | :--- | :--- |
| Foundation | [`a915032`](https://github.com/Jpmullins/omnicog/commit/a91503269c95110e0e2309b9de5ae286d86d32d3) | Fetched the published revision and verified both parent commits and the research-only diff. Checked all 18 relative links. `npm test` passed all 100 tests. |
| Coordination and audit | [`72d96a4`](https://github.com/Jpmullins/omnicog/commit/72d96a4d625907f1f6c71167ba85b8593387a215) | Fetched the published revision, checked its diff, and reran all nine new kernel and ledger tests. The full suite passed 109 tests. |
| Execution and workbench | [`ffce5a9`](https://github.com/Jpmullins/omnicog/commit/ffce5a9e3a591a2c62ce5ed332ba3d0435ad7962) | Reran all four runtime integration checks after fetching the published commit. Verified both local Qwen journal heads and decisions. The full suite passed 113 tests. |
| Measurement | [`e05b391`](https://github.com/Jpmullins/omnicog/commit/e05b39131b6bb9fda6a6c9e7f18b96816cd028d8) | Reproduced the published trial count, plan hash, and metrology analysis from the archive. All four statistics tests passed after fetching the commit. The full suite passed 117 tests. |
| Matched comparisons | [`8543717`](https://github.com/Jpmullins/omnicog/commit/85437177341169f88ff2d0e1835b2204f09a4115) | Verified the published baseline receipts, replayed all 24 institutional journals, and recomputed the statistics for all three conditions. The full suite passed 118 tests. The review identified model confusion about the decision target and permissible evidence citations. |
| Memory and governance | [`9886a75`](https://github.com/Jpmullins/omnicog/commit/9886a7575d72f031d76d65bee7a791d2aa3b30b1) | Verified the fetched commit, the archived Ed25519 signature, the memory audit chain, and the local model follow-up. Reran the five governance checks, including 100 source revisions. The full suite passed 123 tests. |
| Desktop replay | [`e62002d`](https://github.com/Jpmullins/omnicog/commit/e62002dd966ea8c52645b07bed521a6a2795e274) | Verified journal import and tamper rejection after fetching the commit. The full suite passed 125 tests. The [Linux native package checks](https://github.com/Jpmullins/omnicog/actions/runs/47006918632) passed on amd64 and arm64, including opening a journal and scrubbing before the decision. macOS verification is tracked [separately](https://github.com/Jpmullins/omnicog/actions/runs/47006918577). |
