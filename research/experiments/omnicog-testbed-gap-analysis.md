# Omnicog Codebase Audit & Experimental Testbed Gap Analysis (v2 — Code-Verified)

> **IP Hygiene Gate (`UQ-01`):** Before modifying Omnicog for *company* research or product work, verify its clean-room ownership/licensing status with startup counsel (Deliverable F §1). Regardless of legal outcome, this document records the exact, line-verified capabilities and limitations of `src/` as an experimental testbed for `S = (A, G, P, E, B, M)`.

---

## Implementation evidence on `codex/cie-suite`

The audit below describes the original desktop execution engine. An independent institutional runner now implements the experiment path and feeds journal evidence into the desktop Observatory. The [published stage reviews](../implementation-and-verification.md) document the underlying checks.

| §19 items | Institutional testbed coverage | Remaining work |
| :--- | :--- | :--- |
| 1–4 | OpenAI, Anthropic, Gemini, compatible models, and metered A2A. Prompt and config digests, explicit decoding, and allowance settings. | Independently evaluate vendor and version parity. Broad logprob telemetry and exact model re-execution need route-specific work. |
| 5–7 | Per-phase visibility, separate authority, deterministic adjudication, and synthetic continuing environments with actual model inference. | Arbitrary reactive graphs, independent corpora, and workload-specific graded environments. |
| 8–10 | A replayable hash-linked journal, pinned evidence, authenticated export, and external head verification. | External attestations and coverage of additional sandbox and provider event paths. |
| 11–12 | Controlled false or superseded draft reports, Jeffreys-smoothed measurement, absolute-agreement ICC, and paired task- or episode-level statistics. | Full reviewer fault sweep, attribution interventions, cross-family factor calibration, and power validation. |
| 13–15 | Metered distributed A2A, durable pause and resume, billed token and cost measurements, and deterministic CSV and continuing graders. | Active FLOPs, broader verifier adapters, remote load and recovery evidence across host failures. |
| 16–18 | Versioned pinned plans, paired trials, separate calibration and holdout, and reproducible uncertainty estimates from the archived model receipts. | Larger rollouts, independent model families, simultaneous uncertainty for multi-objective effects, and the full preregistered gate studies. |

## 1. Original mapping of `src/` to $S = (A, G, P, E, B, M)$

| Component | Verified Actual Capabilities in `src/` | Verified Gaps & Hidden Constraints in `src/` |
| :--- | :--- | :--- |
| **$A$ (Agent Population)** | Multi-provider routing (`openai`, `openai-plan`, `anthropic`, `gemini`, OpenAI-compatible/vLLM, remote A2A workers); per-lane/per-assignment model pinning for **text & CSV swarms** (`src/shared/assignment-models.ts`). | **CRITICAL:** Coding swarms **hard-reject** `assignmentModels`, `laneModels`, and per-task providers (`src/daemon/engine.ts:276, 417, 432, 936, 974`)—every worker and verifier in a coding swarm is locked to one runtime + one model (`engine.ts:220-226, 1414-1416`). `claude-code` is locked to Anthropic/compatible; `codex-container` to OpenAI/compatible (`src/shared/coding.ts:23-28`). No `temperature`/`seed`/`logprobs` controls. |
| **$G$ (Topology)** | Four enum topologies (`mesh`, `hub`, `lanes`, `pipeline`) in `src/shared/topology.ts`; DAG workflows up to 1,024 tasks / 896 workers for text/CSV (`grouped-swarm.ts`). | **MAJOR:** Local provider concurrency is hardcoded to **`taskLimit = 8`** (`engine.ts:130, 1133`), NOT 64; coding & browser swarms are capped at **`flat = 32`** workers (`engine.ts:679-682`). Topologies are limited to 4 static enum modes + acyclic task DAGs. |
| **$P$ (Protocols & Institutions)** | Coordinator planning, `report`/`wait` loop (up to 6 worker attempts, `engine.ts:1135-1142`), mechanical diff checks (`inspect`/verifier fail on git mutation, `coding.ts:361-364`; `edit` fails on empty patch, `engine.ts:1483-1484`), independent Docker verification command (`coding.ts:289-309`, `coding-container.ts:68-92`), MCP provenance receipts (`protocol.ts:74-96`). | **CRITICAL:** Singleton-verifier assumption (`engine.ts:852, 1111`) AND **fail-stop abort**: any verifier returning `passed: false` (`engine.ts:1473`) pauses the run and **aborts all in-flight sibling tasks** (`engine.ts:1535-1542`)—breaking multi-verifier panels! Also `coding.ts:365` counts any shell command (even `true`/`git status`) as executed commands. No barrier-isolated blind Round-1 or typed claim schemas. |
| **$E$ (Environments)** | Isolated Chromium browser research (`src/desktop/research-*.ts`), hardened Docker coding sandboxes (`--network none --read-only --cap-drop ALL --security-opt no-new-privileges`, `coding-container.ts:46-54`) with key-isolating host relay (`serveCodingRelay`, `coding-container.ts:153-222`), CSV datasets (`dataset-swarm.ts`), GitHub PR review helpers (`github-review.ts`). | Hardcoded single container image (`node:24-bookworm@sha256:...` at `coding-container.ts:22`) blocks Python/Go/Rust/Java/C++ test suites; uses host `docker.sock` (unacceptable in enterprise VPCs). |
| **$B$ (Budgets & Telemetry)** | Timestamps, timeouts (120s in `providers.ts:41`, 130s A2A `worker-pool.ts:122`, 15m coding `coding.ts:251`), partial `Observation.stats.cost` field (`observation.ts:50`). | **CRITICAL (Three-Path Telemetry Blind Spot):** (1) `providers.ts:129` returns bare `Promise<string>` (no tokens, cost, FLOPs, logprobs); (2) containerized coding bypasses `providers.ts` via `serveCodingRelay()` (`coding-container.ts:153-222`) with zero token/call ceilings; (3) native `codex` calls OpenAI directly (`coding.ts:136-149`), and remote A2A workers return plain text (`a2a-worker.ts:64-68`). **Asymmetric decoding confounds:** `providers.ts:143` hardcodes `max_tokens: 4096` for Anthropic only; `providers.ts:156` strips Gemini thought blocks; all prompts collapse into one `role: 'user'` message with no `system` separation (`providers.ts:138-147`); zero HTTP 429/502/503 retry/backoff. |
| **$M$ (Memory & Storage)** | SQLite run storage (`src/daemon/store.ts`), `.swarm-recording.json` replay, reusable Team Setups. | **MAJOR:** `Store` (`store.ts:20, 50-51`) performs mutable full-blob `JSON.stringify(run)` overwrites on every `codingEvent` ($O(N^2)$ write amplification, zero tamper-evidence). No cross-run verified institutional memory $M_{\text{inst}}$. |

---

## 2. Brief §19 Experimental Infrastructure Checklist (18 Items)

Mapping all 18 infrastructure requirements from `brief.md §19` against Omnicog today vs. our Phase 0 Clean-Room Experimental CLI:

| # | §19 Requirement | Omnicog Today | Phase 0 Clean-Room CLI Plan |
| :-: | :--- | :--- | :--- |
| 1 | Model-agnostic execution | Partial (blocked in coding swarms) | Unified adapter across OpenAI, Anthropic, Gemini, Bedrock/Vertex, local vLLM |
| 2 | Local & remote inference | Yes (vLLM + API + A2A) | Yes (open-weight vLLM for logprobs/FLOPs + APIs) |
| 3 | Controlled model configs | Missing (`max_tokens` asymmetry, no `temp`/`seed`) | Explicit normalized config per provider + retry/backoff |
| 4 | Reproducible agent init | Partial (no seed logging/config pinning) | Versioned prompt/config/model-snapshot hashes (noting API non-determinism) |
| 5 | Explicit communication graphs | Partial (4 static enums) | Arbitrary directed adjacency matrix + visibility masks per phase |
| 6 | Configurable institutional mechanisms | Partial (hardcoded verifier/retry loop) | Pluggable deterministic Layer-3 protocol reducer |
| 7 | Simulated & real environments | Real only (browser/coding/CSV) | Add synthetic fault/evidence simulators for Exp 0–1 + real repo/R&D tasks |
| 8 | Complete event histories | Mutable JSON overwrites | Append-only hash-chained JSONL / OTel-GenAI log |
| 9 | Information provenance | Partial (`McpReceipt`, browser visits) | Typed `EvidenceReceipt` DAG pinning every claim to source/tool hashes |
| 10 | Deterministic environment replay | Audit replay only (UI-coupled schema) | Decoupled audit-log replay + commit/container-pinned env snapshots |
| 11 | Agent fault injection | None | Configurable Byzantine / persuasive-error / colluding / corrupted-partner injector |
| 12 | Statistical measurement | None | Built-in `Exp 0` metrology + task-clustered bootstrap + ICC + factor Dawid–Skene |
| 13 | Distributed experiment execution | Local `taskLimit = 8` / A2A text only | Parallel worker runner with configurable concurrency & checkpoint resume |
| 14 | Resource accounting | Missing (3-path gap) | Capture tokens, reasoning tokens, USD cost, active FLOPs (open-weight), latency across all paths |
| 15 | Automated evaluation | Manual/LLM verifier only | Deterministic benchmark graders + JUnit/SARIF/reproducer parsers |
| 16 | Versioned experiment configs | None | Immutable YAML/JSON experiment specs hashed into every run record |
| 17 | Controlled counterfactual interventions | None | Paired task-level A/B treatment runner with matched $B_{\text{tool}}$ |
| 18 | Repeated trials & uncertainty estimation | None | Automated $M$-task $\times$ $K$-seed matrix with Holm/BH FDR & Pareto hypervolume CIs |

---

## 3. Recommended Phase 0 Engineering Path (Canonical `Exp 0–5` Alignment)

Rather than spending Months 1–4 deeply refactoring Omnicog's Electron-coupled desktop `Store`/`Engine` internals (which carries both schedule and IP-coupling risk):

1. **Clear `UQ-01` IP status first.**
2. **Build a thin, clean-room Phase 0 Experiment CLI** outputting an open JSONL/OTel-GenAI event schema (Omnicog's Observatory can optionally render those logs via a lightweight read-only adapter without coupling commercial code to Omnicog).
3. **If using Omnicog directly for internal rapid prototyping (`cie-research` branch), fix these exact five blockers first:**
   - Capture telemetry across **all three paths** (`providers.ts`, `serveCodingRelay()` stream tee in `coding-container.ts:153-222`, and A2A `artifact.metadata` in `a2a-worker.ts`).
   - Normalize decoding (`system`/`user` separation, explicit `maxTokens`, retry/backoff on 429/502/503, configurable timeouts) in `providers.ts`.
   - Remove the coding-swarm heterogeneity lock (`engine.ts:276, 417, 432, 936, 974`) and allow per-task `{runtime, provider, model}` in `coding.ts:249`.
   - Decouple verifier `passed: false` from run-aborting `blocked` status (`engine.ts:1473, 1535-1542`) to support multi-verifier panels.
   - Replace hardcoded `taskLimit = 8` (`engine.ts:130`) and single `node:24-bookworm` image (`coding-container.ts:22`) with configurable limits and polyglot images—enabling **`Exp 0`** (Metrology), **`Exp 1`** (Epistemic Resilience), **`Exp 2`** (Institutional Verification), and **`Exp 3`** (Matched-Budget Scaling) cleanly.
