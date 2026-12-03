# Collective Intelligence Engineering — Research & Venture Program (v2)

This research directory contains the scientific foundations, experimental roadmap, implementation decisions, and evidence for the **Capability-First Collective Intelligence Suite**. The original Antigravity research history comes from `cie-research`. The implementation and experimental records are on `codex/cie-suite`.

---

## Core deliverables
1. **Deliverable A — Scientific Landscape & Literature Review (Chicago Author–Date + BibTeX):** [A-scientific-landscape-and-literature-review.md](./deliverables/A-scientific-landscape-and-literature-review.md) · [references.bib](./deliverables/references.bib)
2. **Deliverable B — Formal Research Framework (Non-Mentalistic / NAE-Aligned):** [B-formal-research-framework.md](./deliverables/B-formal-research-framework.md)
3. **Deliverable C — 18–36 Month Research Roadmap (Power-Calibrated, `Exp 0–5`):** [C-research-roadmap.md](./deliverables/C-research-roadmap.md)
4. **Deliverable D — Product & Competitive Landscape (Capability-First Suite):** [D-product-and-competitive-landscape.md](./deliverables/D-product-and-competitive-landscape.md)
5. **Deliverable E — Product Requirements & Technical Architecture (Clean-Room Suite):** [E-product-requirements-and-architecture.md](./deliverables/E-product-requirements-and-architecture.md)
6. **Deliverable F — Founding & Commercial Execution Plan (2026 Market-Calibrated):** [F-founding-and-commercial-execution-plan.md](./deliverables/F-founding-and-commercial-execution-plan.md)
7. **Deliverable G — Ongoing Decision & Evidence Tracker:** [G-decision-and-evidence-tracker.md](./deliverables/G-decision-and-evidence-tracker.md)

## Source Brief, Engineering Audit & Review Records
- [Suite implementation and verification](./implementation-and-verification.md) records the delivery stages, acceptance checks, and published reviews.
- [Behavioral metrology pilot](./experiments/behavioral-metrology/README.md) records the first Experiment 0 run.
- [Cross-family probe format pilot](./experiments/cross-family-metrology/README.md) records all 72 metered calls for a separate CPU model, including the responses the probe could not score.
- [Paired context metrology](./experiments/paired-context-probes/README.md) adds message order, repeated sources, and incorrect partner controls.
- [Two-letter response pilot](./experiments/choice-metrology/README.md) records the fixed-letter shortcut under counterbalanced answer labels.
- [Literal probabilities and negative controls](./experiments/literal-metrology/README.md) compares two trained routes, an untrained model, and a consistency wrapper on 48 new claims.
- [Paired verification comparison](./experiments/paired-verification/README.md) records the matched baseline and reviewer-count comparisons.
- [Published browser-report verification](./experiments/wpt-compatibility/README.md) compares commitments on passing, failing, and genuinely incomplete Web Platform Tests reports.
- [Published browser handoffs](./experiments/published-browser-handoff/README.md) measures generated packets and source-verified augmentation on a separate browser-report revision.
- [Stale browser citations](./experiments/stale-browser-citations/README.md) registers a paired falsification test using genuine older results cited for a newer execution.
- [Evidence memory and signed decisions](./experiments/verified-memory/README.md) records source updates and conflict resolution across runs.
- [Continuing viability benchmark](./experiments/continuing-viability/README.md) defines the no-sure-win environments, initial difficulty gate, and paired holdout.
- [Iterative single-agent comparison](./experiments/iterative-single-viability/README.md) registers the same number of model calls per cycle for an iterative agent, a blind review panel, and a best-of-two selector.
- [Controlled reviewer report faults](./experiments/reviewer-faults/README.md) records the 20% report intervention and matched model trajectories.
- [Best-of-two shadow benchmark](./experiments/viability-shadow/README.md) defines the stronger baseline and amended input allowances.
- [Adaptive compiler transfer study](./experiments/adaptive-compiler/README.md) compares a frozen contextual selector with three fixed resource allocations on a separate continuing workload.
- [Continuing kernel reorganization study](./experiments/kernel-reorganization/README.md) measures a qualified mid-run charter change against two fixed reading allocations through the production reducer and journal.
- [Metered charter reorganization](./experiments/live-kernel-reorganization/README.md) tests whether disagreement-triggered review preserves decisions and saves provider tokens against fixed reviewers and a strong single-agent control.
- [Institution-specialized post-training pilot](./experiments/institutional-specialists/README.md) trains and evaluates 7B choice heads on independent task families and replays their decisions through the kernel.
- [Matched institutional memory comparison](./experiments/diachronic-memory/README.md) compares checked history, ordinary retrieval, and disabled memory over changing source revisions.
- [100-cycle memory rotation](./experiments/diachronic-memory-rotation/README.md) evaluates those memory conditions across two model rotations and independent holdout episodes.
- [CSV reproduction execution check](./experiments/csv-reproduction/README.md) records the approved and rejected model-backed execution paths.
- [Live directed review](./experiments/directed-review/README.md) verifies receiver-specific views and compares two report formats on the same charter.
- [Online backup recovery](./experiments/online-backup-recovery/README.md) restores the exact checkpoint of an in-flight run and verifies its resumed decision.
- [Metered A2A reproduction](./experiments/a2a-reproduction/README.md) records separate worker identities, provider accounting, and a quorum that remained inconclusive.
- [Executable counterfactual fork](./experiments/counterfactual-fork/README.md) reruns only the review after an independently verified historical checkpoint.
- [Control service operations](./operations.md) covers local deployment, run lifecycle, paired routes, and backup and restore.
- [brief.md](./brief.md) — Founding brief (§§1–12 verbatim; §§13–36 structured summary of full prompt).
- [experiments/omnicog-testbed-gap-analysis.md](./experiments/omnicog-testbed-gap-analysis.md) — Line-verified audit of `src/` vs. $S = (A, G, P, E, B, M)$ and complete 18-item §19 infrastructure checklist.
- [reviews/adversarial-review-synthesis.md](./reviews/adversarial-review-synthesis.md) — **Swarm Audit v1** (5-agent red-team of v1 deliverables).
- [reviews/v2-adversarial-review.md](./reviews/v2-adversarial-review.md) — **Review #1 (Adversarial Audit of v2)**: Science/math/citation audit + Strategy/architecture red-team of the v2 rebuild.
- [reviews/build-design-review.md](./reviews/build-design-review.md) — **Review #2 (Creative & Constructive Build Design Review)**: Iconic product design (*Charter · Cognitive Observatory · Living Evidence Ledger · Governance Console*, 6 signature UX instruments, *The Living Research Institute* #1 archetype) + unified `src/kernel/` TypeScript build blueprint (2w $\to$ 6w $\to$ 12w vertical slices).

---

## Canonical Registry (Single Source of Truth — Prevent Cross-File Drift)

### Experiments (`Exp 0–5`)
| ID | Canonical Name | Phase | Primary Target |
| :--- | :--- | :--- | :--- |
| **`Exp 0`** | Behavioral Metrology & Instrument Validation | Phase 0 (M1–4) | 2D log-odds profile ($S_{\text{evid}}, \mathbf{u}_{\text{non-evid}}$), equivariant ICC, $\bar{\kappa}_i$, $\eta_i$, Partner-Correction E-C, negative controls |
| **`Exp 1`** | Epistemic Resilience & Strategic vs. Contextual Attribution | Phase 1 (M4–8) | Martingale-breaking protocols, fault injection, pre/post $\Delta\hat{\rho}_{ij}$, $2\times 2$ incentive-vs.-framing test |
| **`Exp 2`** | Institutional Verification & Correlated Judgment | Phase 1 (M6–10) | Separation of duties, cross-family factor correlation, oracle-integrity/reproducer gating, Neyman–Pearson false-approval reduction |
| **`Exp 3`** | Matched-Budget Organizational Scaling Laws | Phase 1 (M7–12) | Fractional-factorial Pareto hypervolume over separate USD / FLOP / latency axes, tool-matched baselines, generational drift slope |
| **`Exp 4`** | Diachronic Institutional Memory ($M_{\text{inst}}$) | Phase 2 (M12–18) | Content-hash-pinned persistent memory over $T = 100$ sequential tasks vs. RAG + delayed poisoning resistance |
| **`Exp 5`** | Institution-Specialized Post-Training | Phase 2 (M15–24) | 7B–32B Specialist Falsifier / Adjudicator / Compressor via precision-constrained RLVR on synthetic adversarial simulators |

### Phases & Hard Gates
- **Pre-Seed (M1–12, 4 FTEs, \$2.25M):** Phase 0 (`M4` Metrology Gate) + Phase 1 (`M12` Generational Pareto / Attenuation Gate + 2 paid design partners).
- **Seed (M12–24/30, 10–14 FTEs, \$8M–\$12M):** Phase 2 (`M18` Diachronic Memory + `ORG-COMP` OOD Gate; `M24` Specialist Models Gate).
- **Series A (M24–36, 25–40 FTEs, \$25M–\$45M+):** Phase 3 (`M30` Auditable Latent Comm Gate; `M36` Multi-Month Persistent Organization Viability Gate).

### Canonical Symbols
- $S = (A, G, P, E, B, M)$ — Collective system tuple; $P = (Q, \mathcal{I}, \delta_{\text{inst}}, \Gamma_{\text{reg}}, \Gamma_{\text{stat}})$ (alphabet $\mathcal{I}$, reserving $\Sigma$ for covariance).
- $b_{i,t,E}(\phi \mid h, c)$ — Speaker-at-a-time behavioral assent disposition (never reified as $[\phi]$).
- $\delta_{i,t,E}(\phi, m)$ — Measured log-odds update with finite-sample smoothing. Report evidential response and signed non-evidential contrasts separately.
- $\Delta_{\text{org}}(B)$ — Organizational advantage over tool-matched baseline envelope $J_{\text{baseline}^*}(B)$.
- $n_{\text{eff}} = n / [1 + (n-1)\bar{\rho}]$ — Exchangeable Bernoulli diagnostic only (aggregation uses factor-structured Dawid–Skene / shrunk non-negative LDA).
- $\mathcal{V}_P$ — Institutional viability kernel for non-terminating environments (§15).
