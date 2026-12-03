# Deliverable E: Product Requirements and Technical Architecture (v2 — Capability-First Collective Intelligence Suite)

**Product Scope:** A ground-up, model-agnostic **Collective Intelligence Suite** for building, compiling, and operating **Persistent Artificial Organizations**—with mechanically enforced institutional coordination physics built inside as core scaling infrastructure, designed to land on the discovery-selected flagship capability workload (Deliverable D §4) while remaining architected for multi-domain scale.

---

## 1. User Personas and Core Capabilities

| Persona | Core Problem Today | What the Collective Intelligence Suite Delivers |
| :--- | :--- | :--- |
| **VP of R&D / Head of Complex Engineering / Technical Program Director** | Single frontier agents hit context-horizon walls, repeat past mistakes across sessions, and lose coherence across multi-week projects; agent coordination adds execution overhead and can propagate shared errors. | A **Persistent Artificial Organization** that decomposes multi-week objectives across configured specialist agents, accumulates verified institutional memory across episodes, and delivers Pareto-superior throughput and quality under strict budget ceilings. |
| **Principal AI Systems Architect / Platform Lead** | Stitching LangGraph/A2A scripts together produces fragile, unobservable, sycophantic loops with zero formal invariants or cost predictability. | A declarative **Organization & Institution Compiler** (`OrgSpec` $\to$ compiled `(G, P, B, M)`) with deterministic audit-log replay, live behavioral/viability monitoring, and drop-in MCP/A2A/sandbox integration. |
| **Chief Risk Officer / CISO / Assurance Executive** (Internal Stakeholder / Economic Co-Buyer) | Refuses to authorize autonomous multi-agent execution without provable separation of duties, tamper-evident provenance, VPC/ZDR isolation, and protection against correlated hallucinations. | Mechanically enforced structural invariants ($\Gamma_{\text{reg}}$), empirical cross-family error-correlation reporting ($\Gamma_{\text{stat}}$), signed **Decision & Assurance Certificates**, and zero-data-retention VPC/air-gapped deployment. |

---

## 2. Functional and Non-Functional Requirements

### Functional Requirements
1. **Declarative Organization & Institution Specification (`OrgSpec`):** Versioned declarative spec defining functional roles, communication topology policy $G_t$, deterministic protocol phases $P$, escalation/quorum policies, memory read/write gates, viability invariants (§15), and multi-dimensional budgets $B = (B_{\text{tok}}, B_{\$}, B_{\text{lat}}, B_{\text{tool}}, B_{\text{msg}})$.
2. **Deterministic Coordination Kernel ($\Gamma_{\text{reg}}$ — Internal Scaling Physics):**
   - *Pure State-Transition Reducer:* Implement as a deterministic event reducer with transactions for budget changes and receipt recording. The current TypeScript runtime uses a SQLite journal. Evaluate PostgreSQL when deployment needs separate control-plane processes.
   - *Barrier-Synchronized Visibility Isolation:* Enforces blind independent Round-1 hypothesis/artifact generation before peer disclosure, preventing anchoring and information cascades. *(Note: Cryptographic commit-reveal `H(payload || nonce)` is used specifically when coordinating untrusted remote A2A agents; centralized API orchestration uses deterministic barrier isolation + tamper-evident hash-chained event logs, with optional external RFC 3161 TSA or TEE attestation when external non-repudiation against a compromised control plane is required.)*
   - *Separation of Duties & Quorum Rules:* Mechanically prevents self-approval, enforces minimum distinct model-family diversity where configured, and supports graceful **degraded-quorum operation** (e.g., 2-of-3 family fallback with explicit certificate annotation during provider outages).
   - *Strict Typed Claim & Handoff Schemas (No LLM Prose Sanitizer):* Inter-agent communication in high-rigor phases uses structured JSON schemas (`{claimId, scopeRef, claimClass, minimalExcerpt, evidenceReceiptIds[], reproducerCmd?}`) with deterministic stripping/randomization of author identity, model-family tags, and peer presentation order—eliminating LLM-sanitizer latency, prompt-injection choke points, and model-bias re-correlation.
   - *Oracle-Integrity & Structured Evidence Gating:* External tool/test/retrieval receipts are parsed structurally (e.g., JUnit XML, SARIF, coverage deltas, cryptographic source captures) rather than trusting bare `exitCode === 0`. Any modification to test harnesses, assertions, or evaluation configs triggers automatic escalation; high-assurance falsification anchors on **executable reproducer/counterexample receipts**.
   - *Immutable Artifact / State Pinning (Anti-TOCTOU):* Every run and certificate pins exact `(artifactRef, baseSha/version, headSha/version, orgSpecHash)` and automatically invalidates or re-bases on upstream state mutation.
3. **Persistent Institutional Memory (`M_inst`) & Organization Continuity (§25):**
   - Maintains persistent organizational identity across weeks/months even as underlying constituent models rotate across generations.
   - Stores strictly **content-hash-pinned structured invariants** `(domainScope, artifactHash, sourceReceiptIds, validUntil/TTL)` and numeric reliability/confusion matrices `(modelFamily, role, taskClass) -> empiricalStats`—never injecting raw unverified LLM prose into future prompts, and automatically invalidating entries when referenced artifacts mutate.
4. **Statistical Coordination & Behavioral Metrology Layer ($\Gamma_{\text{stat}}$):**
   - Offline/periodic calibration via Experiment 0 probes (2D log-odds susceptibility profile $S_{\text{evid}}$, $\mathbf{u}_{\text{non-evid}}$, equivariant $\sigma^2_{\text{pert}}$, $\bar{\kappa}_i$, $\eta_i$) using local logprobs where available and Monte Carlo perturbation grids on closed APIs.
   - Online empirical disagreement tracking and held-out **factor-structured correlated Dawid–Skene / non-negative shrunk LDA** aggregation weights (calibrated strictly inside the customer's VPC).
   - **Viability Monitor (§15):** Tracks non-terminating operational invariants—burn rate $\dot{B}$, loop/oscillation detection, unresolved dissent backlog, calibration drift, and recovery SLA—triggering automated pause, escalation, or topology restructuring when approaching viability boundaries.
5. **Live Command Surface & Deterministic Audit-Log Replay:**
   - Interactive web/desktop observatory for inspecting topology graphs, message flows, evidence provenance DAGs, live budget burn, dissent threads, and human steering/intervention.
   - **Precision on Replay:** Guarantees **deterministic audit-log replay** of every recorded event, visibility mask, state transition, and evidence receipt; explicitly distinguishes this from *stochastic inference re-execution* (which external APIs cannot deterministically reproduce).

### Non-Functional Requirements
- **Deployment Modes (Solving the VPC vs. Cross-Family Tension):**
  1. *Multi-VPC Hybrid Enterprise Mode:* Control plane and memory reside inside customer VPC (ZDR); model adapters route over customer-owned Enterprise ZDR endpoints (e.g., AWS Bedrock + Azure OpenAI + GCP Vertex).
  2. *Air-Gapped / Sovereign Open-Weight Mode:* 100% on-prem/air-gapped execution across maximally distinct open-weight lineages (e.g., Llama, Qwen, Gemma, Mistral/DeepSeek on local vLLM/SGLang) paired with structural role and tool asymmetry.
- **Zero Customer Trace Egress:** All VPC-local calibration ($\hat{\rho}_{ij}$, $M_{\text{inst}}$, lightweight routing/LoRA adaptation) stays inside the customer boundary—turning ZDR compliance into durable customer lock-in.
- **Sandboxed Execution (Zero Host `docker.sock`):** Untrusted code/browser/tool execution runs strictly inside rootless Kubernetes Jobs, Firecracker/gVisor/Kata microVMs, NVIDIA OpenShell sandboxes, or customer pre-warmed CI runners—never mounting host `docker.sock` inside the control plane.
- **Tiered Latency & Cost Governance:** Explicitly tiered execution budgets (e.g., *Tier 0 fast deterministic/single-screener* $<60\text{s}$; *Tier 1 2-family structured synthesis/review* $2$–$4\text{ min}$; *Tier 2 full multi-family persistent/adversarial workflow* async $5$–$30\text{ min}$ or multi-day batch) with hard per-task and per-organization USD/token caps.
- **Prompt-Injection Defense in Depth:** Strict provider-native `system`/`developer` vs. delimited untrusted `data` separation, schema-constrained outputs, pre-inference secret/PII redaction before external API calls, and provenance taint-tracking across handoffs.

---

## 3. System Architecture (Clean-Room Layered Stack)

```text
+-------------------------------------------------------------------------+
|  Surface & Interop Layer                                                |
|  Command Observatory UI · SDK/CLI · MCP & A2A Gateway · Webhooks/CI     |
+-------------------------------------------------------------------------+
                                    |
+-------------------------------------------------------------------------+
|  Layer 4: Adaptive Compilation, Metrology & Viability (v1.0 -> v1.5+)   |
|  - Organizational Compiler ORG-COMP: (task, pool, B) -> (G*, P*, M*)    |
|  - Behavioral Metrology Runner (offline/shadow calibration)             |
|  - Factor Correlation & Aggregation Engine (VPC-local calibration)      |
|  - Viability & Drift Controller (burn, loops, calibration, recovery)    |
+-------------------------------------------------------------------------+
                                    |
+-------------------------------------------------------------------------+
|  Layer 3: Deterministic Coordination Kernel (Gamma_reg — "The Raft")    |
|  - Pure Reducer: (State, Event) -> (State', Commands[]) + TLA+ Spec     |
|  - Barrier Visibility Isolation & Typed Communication Graph Router (G)  |
|  - Separation of Duties, Quorum Degradation & Minority Escalation (P)   |
|  - Typed Claim Schema Enforcer & Oracle-Integrity Receipt Validator     |
|  - Transactional Budget Governor & Artifact/Commit TOCTOU Pinning (B)   |
+-------------------------------------------------------------------------+
                                    |
+-------------------------------------------------------------------------+
|  Layer 2: Immutable Provenance Ledger & Institutional Memory (M)        |
|  - Append-Only Hash-Chained Event Log (PostgreSQL + Open JSONL/OTel)    |
|  - Claim-Evidence Provenance DAG (InternalRecord vs DisclosedPeerView)  |
|  - Content-Hash-Pinned Institutional Memory M_inst + Auto-Invalidation  |
+-------------------------------------------------------------------------+
                                    |
+-------------------------------------------------------------------------+
|  Layer 1: Adopted Execution & Security Substrate                        |
|  - Unified Model Adapters (OpenAI/Anthropic/Gemini/Bedrock/Vertex/vLLM) |
|  - External Sandboxes (Firecracker/K8s/NVIDIA OpenShell) & MCP Tools    |
+-------------------------------------------------------------------------+
```

---

## 4. Core Data Models & APIs (Audit-Hardened)

### Key Schemas (Separating Ledger-Internal vs. Peer-Visible Views)
- **`InferenceReceipt`**: `{ requestId, providerRequestId?, agentId, modelFamily, modelSnapshot, inputTokens, outputTokens, reasoningTokens?, cachedTokens?, estimatedFlops?, costUsd, latencyMs, decodingParams, logprobsSummary?, promptHash, outputHash }`
- **`EvidenceReceipt`**: `{ id, kind: 'test_junit' | 'sarif' | 'reproducer' | 'doc_capture' | 'sql_query' | 'formal_check', artifactRef, versionPin, structuredSummary, rawOutputHash, executedInSandbox, capturedAt }`
- **`InternalClaimRecord`** *(ledger-only, never serialized directly to peers)*: `{ claimId, authorAgentId, modelFamily, round, rawOutputHash, commitHash?, revealedAt? }`
- **`DisclosedPeerView`** *(strictly typed view routed across $G_t$)*: `{ anonymizedSlotId, claimClass, scopeRef, structuredFields, evidenceReceiptIds[], reproducerCmd? }` — omits explicit identity fields. Validate whether structured or free-text content carries identifying or persuasive signals.
- **`OrganizationCertificate`**: `{ runId, orgId, artifactRef, versionPins: { base?, head?, mergeBase? }, orgSpecHash, verdict, distinctModelFamilies, degradedQuorum?: { expected, achieved, reason }, effectiveSampleDiagnostic?, unresolvedMinorityReports[], evidenceReceiptIds[], totalBudgetUsed, issuedAt, expiresAt, signingKeyId, signature }`

### Primary Control-Plane APIs
- `POST /v1/orgs` / `GET /v1/orgs/{orgId}/memory` — Create/manage a persistent artificial organization and inspect/audit its content-pinned institutional memory.
- `POST /v1/runs` *(requires `idempotencyKey`)* — Launch an organizational workflow with `orgSpec`, `artifactRef + versionPin`, `budgetPolicy`, and optional webhook callback.
- `GET /v1/runs/{runId}` / `POST /v1/runs/{runId}/cancel` / `POST /v1/runs/{runId}/steer` — Poll status, cancel safely with transactional budget reconciliation, or inject audited human guidance.
- `GET /v1/runs/{runId}/certificate` / `GET /v1/runs/{runId}/events` — Retrieve signed `OrganizationCertificate` and stream open JSONL / OTel-GenAI audit logs for replay.
- **MCP / A2A Gateway:** Expose compiled institutional workflows (e.g., blind multi-family synthesis, adversarial falsification panels) as standard MCP tools / A2A skills.

---

## 5. Build vs. Adopt / Integrate / Defer Matrix

| Layer / Component | Decision | Rationale |
| :--- | :--- | :--- |
| **OS/Kernel Sandboxing & Tool Access Control** | **ADOPT / INTEGRATE** (Firecracker, rootless K8s Jobs, NVIDIA OpenShell, customer CI) | Heavily funded security perimeter (§8, §21); never rebuild sandboxes or mount host `docker.sock`. |
| **Tool & Inter-Agent Transport Standards** | **ADOPT** (MCP, A2A, OpenTelemetry GenAI semantic conventions) | Standardized plumbing; maximizes drop-in enterprise compatibility. |
| **Durable Workflow Infrastructure (Optional)** | **EVALUATE / ADOPT** (PostgreSQL transactional event sourcing or Temporal for long-running multi-week orgs) | Avoid reinventing durable timers/crash recovery from scratch. |
| **Deterministic Coordination Kernel ($\Gamma_{\text{reg}}$), Typed Schemas & Receipt Gating** | **BUILD (Core IP — Go or TypeScript)** | The internal "Raft" scaling physics; compact, formally specified in TLA+, tested via deterministic simulation. |
| **Behavioral Metrology, Factor Correlation & `ORG-COMP` Compiler** | **BUILD (Core IP — Python/TypeScript)** | Core scientific differentiation turning collective organization into a measurable scaling dimension. |
| **Verification-Gated Persistent Memory ($M_{\text{inst}}$) & Command Observatory** | **BUILD (Clean-Room IP)** | Open JSONL/OTel event schema on Day 1 (cleanly separated from Omnicog's desktop UI/Store for IP hygiene). |
| **Specialist Institutional Models & Latent/World-Model R&D** | **BUILD (Phase 2–3 Core IP)** | Deepest long-term AI moat once synthetic adversarial simulators and Seed/Series A compute are online. |

---

## 6. Clean-Room Implementation Roadmap (Aligned With Deliverable C & F)

- **Months 1–4 (Pre-Seed Phase 0 — Clean Experimental CLI):** Standalone TypeScript/Python harness + open JSONL/OTel event schema + multi-provider telemetry + `Exp 0` metrology suite. *(Never couple commercial codebase to Omnicog desktop `Store` or `recording.ts`.)*
- **Months 5–12 (Pre-Seed Phase 1 — Suite Alpha v0.5):** Commit to single core runtime language (TypeScript or Go) for the pure-reducer Layer 3 Coordination Kernel + PostgreSQL append-only ledger + typed claim schemas + structured receipt gating + 2 paid design-partner deployments on the discovery-validated flagship workload.
- **Months 12–18 (Seed Phase 2a — Enterprise Suite v1.0 GA):** Multi-VPC & Air-Gapped Open-Weight packaging, MCP/A2A gateway, VPC-local factor-correlation aggregation, Content-Pinned Persistent Memory ($M_{\text{inst}}$ v1), Live Command Observatory, SOC 2 Type I (Type II observation window starting M15–18) & ISO 42001 alignment.
- **Months 18–24 (Seed Phase 2b — Adaptive Suite v1.5):** `ORG-COMP` dynamic organizational compiler + Viability Monitor + first post-trained 7B–32B Specialist Falsifier & Adjudicator models trained on proprietary synthetic adversarial simulators.
