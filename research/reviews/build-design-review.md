# Review #2: Creative & Constructive Build Design Review

**Date:** 2026-12-02  
**Designers:** Two independent visionary builders (`product-visionary` + `build-architect`) thinking constructively from first principles about **what this product actually IS** and **how to build v0.1 $\to$ v0.5 cleanly on `cie-research`**, cross-reconciled with Track 1's adversarial constraints.

---

## PART I: Product Identity, Metaphor & Experience Design (`product-visionary`)

### 1. The Iconic Mental Model: Founding and Governing an Institution
Both existing AI metaphors poison collective intelligence:
- **Chat threads** optimize for conversational fluency—the exact trigger of LLM sycophancy and polite false consensus.
- **Node-edge flowcharts (LangGraph/n8n)** turn humans into JSON-wiring plumbers with zero visibility into epistemic tension or institutional learning.

**Core Product Paradigm:** *You are not prompting agents or wiring flowcharts—you are founding, observing, stress-testing, and governing a Persistent Artificial Organization* through **four tangible first-class objects**:

1. **The Charter (Constitutional Rulebook):** A git-versioned, readable constitution (`Charter v1.4`) where institutional physics are physical switches—not English pleas (`Blind Round-1 Isolation: ON`, `Cross-Family Quorum: >=3 lineages`, `Author != Approver: LOCKED`, `Falsifier Budget Share: 30%`, `Unverified Prose -> Memory: BLOCKED`, `Shadow Single-Model Race: ON`, `Weekly Viability Cap: $150`).
2. **The Cognitive Observatory (Epistemic Geometry in Motion):** Evolves Omnicog's 3D/2D WebGL Observatory from dots passing chat messages into live epistemic structure: frosted **Quarantine Curtains** during blind rounds, glowing crystalline convergence when alien model lineages independently agree, bright **Fracture Lines** where they split, and provenance beams anchoring claims to external receipts. Humans zoom straight into the **2–3 load-bearing fractures** instead of reading 20 pages of agent chatter.
3. **The Living Evidence Ledger (`M_inst` — Knowledge Crystals + Open Dissent Dossiers):** Replaces rotting vector-RAG with **Knowledge Crystals**—structured claims pinned to exact `EvidenceReceipt`s (code/test outputs, crash reproducers, primary-source excerpts, data hashes). Crystals carry **dual invalidation triggers** *(incorporating Track 1's M2 fix)*:
   - *Bit-level mutation:* Upstream file/commit/dataset mutates $\implies$ Crystal visibly **amber-cracks (`Source Mutated`)** and auto-dispatches targeted re-verification.
   - *Epistemic contradiction/supersession:* A newly ingested paper, finding, or receipt contradicts an existing Crystal's claim predicate $\implies$ Crystal **amber-cracks (`Contradicted by Receipt #N`)** and opens a targeted Falsification Duel.
   - Unresolved disagreements persist explicitly as **Open Dissent Dossiers** rather than being smoothed away by forced consensus.
4. **The Governance Console (Zero-Babysitting Executive Steering):**
   - **Adjudication Docket:** Interrupts the human *only* for irreducible splits (evidence-backed Minority Reports, oracle-integrity alerts, genuine value trade-offs). Each ruling becomes a **Precedent** in `M_inst`.
   - **Charter Amendments:** Versioned adjustments to roles, rosters, rules, or budgets with before/after telemetry.
   - **One-Click Chaos Drills:** Secretly inject a persuasive corrupted analyst or poisoned source into a live cycle and watch the Observatory detect and quarantine it.
   - **Time-Travel Replay & Counterfactual Forking:** Scrub back in Omnicog's replay timeline to any consensus moment and fork a counterfactual (*"Re-run from here with Blind Round 1 OFF"* or *"Compare vs. matched single frontier model"*).

### 2. Six Signature UX Instruments (Making Hidden Coordination Physics Visceral)
1. **The Quarantine Curtain & Reveal:** Frosted isolation chambers stamped `Gamma_reg: ISOLATION SEALED · 0 bytes cross-channel` that simultaneously drop after Round-1 commitment to project independent claims onto a **Claim Constellation**.
2. **The Decorrelation Prism & `n_eff` Gauge:** Pairs raw agreement counts with effective independent votes (`4 same-family agents -> n_eff = 1.2 Echo Warning` vs. `3 distinct families -> n_eff = 2.7 Decorrelated`) plus a **Family Lens** coloring nodes by lineage.
3. **The Minority-Truth Lifeline:** When a dissenting minority attaches an external `EvidenceReceipt` contradicting an ungrounded majority, a gold **Lifeline Beam** cuts across the Observatory, *mechanically freezing* majority approval and launching a **Forced Falsification Duel**—stamping permanent **⚡ Minority Rescue** markers on the timeline.
4. **The Rhetoric X-Ray Toggle (`Raw <-> Peer X-Ray`):** Visually dissolves persuasive prose, authority cues, and model identities to reveal the bare `DisclosedPeerView` actually routed across $G_t$, paired with each model's **2D Epistemic Profile Card** ($S_{\text{evid}}$ vs. $\mathbf{u}_{\text{non-evid}}$ from `Exp 0`).
5. **The Crystal Vault & Decay Pulse:** Displays each Crystal's reuse count (`Reused 14x · Saved 180k tokens`), pin health (`Valid` / `Amber-Cracked` / `Tombstoned`), and **Model Rotation Continuity** (`Institutional Memory Retained` when hot-swapping new frontier models).
6. **The Live `Δ_org(B)` Shadow Race:** Runs a **matched-USD, tool-identical single-frontier-model Shadow Baseline** side-by-side in split screen, turning abstract scaling claims into an undeniable live race every customer and investor can watch in real time.

### 3. Three Buildable Product Archetypes (Same Chassis) & #1 Pick

| Archetype | Core Identity | 5-Minute "Holy Shit" Demo | Persistence Loop |
| :--- | :--- | :--- | :--- |
| **1. The Living Research Institute (#1 Pick)** | Persistent cross-family technical/scientific R&D organization operating over **papers + code + data**. | Drop 20 arXiv PDFs + repo + benchmark CSVs with **Shadow Race ON** ($2 matched budget). Majority + Shadow Single Model accept headline claim; Minority + Falsifier run sandboxed Python on the CSV, firing a **⚡ Minority Lifeline** exposing a subtle data-leakage/denominator bug. | Weekly arXiv/repo/Drive ingestion $\to$ amber-cracking Crystals $\to$ auto re-verification $\to$ Monday State-of-Program Brief + 10-min Adjudication Docket. |
| **2. The Living Codebase Guild** | Persistent multi-week systems engineering corps guarding codebase invariants across worktrees (*not* PR linting). | Multi-file concurrency refactor with Shadow Race ON. Single agent silently weakens a test (`exit 0`); Guild's Oracle-Integrity Alarm blocks test tampering + Adversarial Falsifier writes a 15-line crash reproducer catching a race condition. | Continuous commit-pinned Invariant Vault across sprints; PRs touching pinned invariants auto-trigger cross-service reproducers. |
| **3. The Persistent War Room** | Non-terminating risk, governance, or dual-use analytical council modeled on Three Lines of Defense / IC red-teaming. | High-stakes dossier with buried contradiction + circular authority source. Rhetoric X-Ray flags circular echo (`eta_i`), preserves Minority Report, and survives live one-click "Inject Compromised Analyst" chaos drill. | Tracks load-bearing decision assumptions continuously under stochastic $(p, T)$-viability gauges; auto-reopens past decisions when assumptions break. |

**Why #1 (*The Living Research Institute* on Code+Data+Paper Technical R&D) Wins:**
- Escapes the $5B+ PR-linter and $50B+ SWE-copilot red oceans while retaining **hardcore executable grounding ($E$)** via Python/code/data sandboxes alongside literature synthesis.
- Unmatched founder-market fit (philosophy of science + naturalized epistemology + formal assurance).
- Runs on 90% identical kernel/Observatory DNA to Archetypes 2 & 3, preserving effortless horizontal expansion.

---

## PART II: Unified Engineering & Build Blueprint (`build-architect`)

### 1. Solving the "Two Codebases" Trap: ONE Pure Kernel, Two Shells
Instead of splitting into a throwaway Python benchmark script + Omnicog patches + a Month-5 Go/Postgres rewrite (flagged by `v2-strategy-adversary` M5), build **ONE zero-UI, zero-Electron TypeScript kernel (`src/kernel/`)** on branch `cie-research` enforced by an import-boundary lint test (forbidding imports from `src/daemon/engine.ts`, `src/daemon/store.ts`, `src/desktop/`, or `src/ui/`). Clean-room extraction to standalone `@cie/kernel` after `UQ-01` is a single directory copy.

```text
  [Headless Bench CLI: Exp 0-4]          [Live Omnicog 3D/2D Observatory]
       src/bench/cli.ts                  src/ui/SwarmMap.tsx + ReplayTransport.tsx
              |                          + src/ui/institution/ (DeltaOrgHud, DAG, Crystals)
              v                                            ^
    +------------------------------------------------------+---------------------+
    | src/runtime/ (Runner, ShadowRunner, InferenceGateway, RelayMeter,          |
    |               SandboxExecutor, FaultInjector, OTel Exporter)               |
    +-------------------------------------+--------------------------------------+
                                          | (Event -> State', Commands[])
    +-------------------------------------v--------------------------------------+
    | src/kernel/ (PURE DETERMINISTIC CORE -- zero I/O, clean-room extractable)  |
    | OrgSpec DSL · Layer-3 Reducer (Gamma_reg) · Visibility Projector           |
    | Adjudicator (Quorum / Minority Veto / Stacking) · Budget Governor          |
    | Hash-Chained Ledger (JSONL + node:sqlite WAL) · Living Memory (M_inst)     |
    | Pure eventsToObservation(events) -> Omnicog Observation contract           |
    +----------------------------------------------------------------------------+
```

**Key Architectural Unlock:** Omnicog's `SwarmMap.tsx` and `ReplayTransport.tsx` consume the pure read-only `Observation` type (`src/shared/observation.ts`). One ~150-line pure projector `eventsToObservation(events)` means **every headless `Exp 0–3` benchmark run AND every live Living Research Institute run shares the exact same kernel, exact same hash-chained `events.jsonl`, and renders immediately in 3D WebGL + time-travel replay!**

### 2. Core `OrgSpec` Primitives (6 Composable Primitives)
Typed via `defineOrg()` + Zod 4, canonically hashed as `orgSpecHash`:
1. **`roles[]`** — Heterogeneous slots `(roleKind, modelFamily, providerRoute, runtime?, decoding, toolProfile)`.
2. **`phases[]`** — Deterministic barrier stages (`barrier_parallel`, `adversarial_falsify`, `adjudicate`, `synthesize`) with explicit visibility masks (`self_only` | `anonymized_peer_claims` | `evidence_receipts_only`).
3. **`envelope`** — Hybrid typed claim schema split mechanically by `src/kernel/visibility.ts` into ledger-only `InternalClaimRecord` vs. peer-routed `DisclosedPeerView` (strict structured slots + token-capped neutral premise pinned to `evidenceReceiptIds[]`, stripped author/family, randomized order — zero LLM prose sanitizer).
4. **`adjudication`** — Separation of duties, degraded-quorum annotation, **Minority-Truth Veto** (substantiated receipt blocks majority override), and pluggable aggregation (`quorum` | `logistic_stacking` for $n=3$ | `factor_dawid_skene` for $n \ge 4$ | `constrained_qp_lda` with pre-calibrated priors + VPC shrinkage).
5. **`memory` (`M_inst`)** — Verification-gated Knowledge Crystals supporting **both** bit-level `artifactHash` invalidation and epistemic contradiction edges + cross-episode reliability tracking.
6. **`shadowBaseline`** — First-class matched-USD, tool-identical counterfactual runner (`single_extended` | `best_of_n_with_verifier`) powering both the live **Shadow Race HUD** and paired A/B science benchmarks.

### 3. Omnicog `src/` Keep vs. Refactor Map (on `cie-research`)
- **KEEP & EVOLVE:** `SwarmMap.tsx`, `ReplayTransport.tsx`, `observation.ts` (fed by `eventsToObservation()`); hardened Docker container isolation & key relay (`coding-container.ts:46-54, 153-222`, adding digest-pinned `python312`/`go124` images behind a `SandboxExecutor` interface); browser/MCP provenance receipts (`research-*.ts`, `protocol.ts:87-96`).
- **REFACTOR:** Three-path inference telemetry (`providers.ts` upgraded to `infer()` returning full `InferenceReceipt` + `system`/`user` separation + retry/backoff + optional local `logprobs`, keeping `generate()` shim; `relay-meter.ts` SSE tee + budget cutoff inside `serveCodingRelay()`; `a2a-worker.ts` `artifact.metadata.receipt`); unlock heterogeneous coding swarms (`engine.ts:276, 417, 432, 936, 974`, `coding.ts:249`).
- **REPLACE (for Org runs):** New pure `src/kernel/reducer.ts` (decoupling verifier dissent from `engine.ts:1535` fail-stop sibling abort; per-provider concurrency lifting `taskLimit = 8`); append-only hash-chained JSONL + `node:sqlite` WAL ledger replacing O(N²) mutable JSON overwrites in `store.ts`.

### 4. Vertical-Slice Build Plan (2-Week $\to$ 6-Week $\to$ 12-Week)
*(Reconciled with Track 1: deferring premature TLA+ gold-plating and PostgreSQL rewrite until after Milestone 2 empirical proof, and using $K=1$ task-clustered paired designs to keep compute lean.)*

- **Milestone 1 (End of Week 2 — "The Beating Heart"):**
  - Build `src/kernel/{spec,types,reducer,visibility,budget,ledger,projector}.ts` + import-boundary lint test.
  - Upgrade `providers.ts` + `src/runtime/{inference-gateway,runner,shadow-runner}.ts`.
  - Build `src/bench/{cli,exp0-metrology}.ts` (v0 with Jeffreys smoothing, logit-space `ICC(2,1)`, held-out temperature calibration, neutral $\mathcal{P}_{\text{calib}}$).
  - **Deliverable Proof:** One CLI run executing a 3-family Living Research / Technical Verification org vs. matched-USD single-model Shadow Baseline emitting hash-chained `events.jsonl` that loads directly into Omnicog's 3D Observatory + first real `Exp 0` metrology table on 1 local vLLM model + 2 frontier APIs.
- **Milestone 2 (End of Week 6 — "Live Observatory Demo + Exp 0 Gate & Exp 1/2 Pilot"):**
  - Close Telemetry Paths 2 & 3 (`relay-meter.ts`, A2A receipts); unlock heterogeneous coding/Python-sandbox runs; build `fault-injector.ts` (including Partner-Correction E-C); add `src/ui/institution/{DeltaOrgHud,ProvenanceDag}.tsx` (Quarantine Curtain, Minority Lifeline, Peer X-Ray).
  - **Deliverable Proof:** **5-minute jaw-dropping live demo** in Omnicog's 3D Observatory (3-family Institute vs. matched-USD Shadow Single Model on a real code+data+paper R&D dossier) + full `Exp 0` Month-4 metrology report + pilot grounded `Exp 1/2` results ($M = 200$).
- **Milestone 3 (End of Week 12 — "Powered $\Delta_{\text{org}}(B)$ + Compounding Knowledge Crystals"):**
  - Build `src/kernel/memory.ts` (dual-invalidation Knowledge Crystals) + `MemoryInspector.tsx`; add regularized stacking / constrained-QP LDA in `adjudicator.ts` + task-clustered bootstrap/FDR in `stats.ts`; run deterministic simulation fuzzer (10k traces).
  - **Deliverable Proof:** Merged, properly powered grounded `Exp 1/2` benchmark ($M = 1,000$–$1,200$ defect + $800$ clean + $\ge 150$ real-world post-cutoff cases, $K = 1$ paired) + multi-axis `Exp 3` Pareto frontier ($N \le 16$) + **20-episode live Persistent Living Research Institute demo** visibly compounding Knowledge Crystals and widening $\Delta_{\text{org}}(B, t)$—all running on the clean-room extractable `@cie/kernel`.
