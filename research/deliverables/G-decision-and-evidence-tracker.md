# Deliverable G: Ongoing Decision and Evidence Tracker (v2 — Post-Audit & Capability-First Rebuild)

**Purpose:** Cumulative scientific, technical, and commercial ledger (§34.G). Strictly distinguishes verified primary-source evidence, preprints/corporate reports, working hypotheses, unvalidated commercial assumptions, confirmed requirements, and rejected approaches.

**Last Updated:** 2026-12-03

---

## 1. Established Findings (Verified Primary Sources Only)

| ID | Finding | Source & Verified Epistemic Standing | Implication for CIE |
| :--- | :--- | :--- | :--- |
| **EF-01** | Symmetric unguided multi-agent debate induces a martingale over belief trajectories in static tool-free settings; Majority Voting explains nearly all empirical accuracy gains across 7 benchmarks. | Choi, Zhu, and Li (2025, NeurIPS Spotlight, `arXiv:2508.17536`) `[Peer-reviewed]` | Symmetric communication without an asymmetric truth-gradient is sterile; protocols $P$ must break symmetry. |
| **EF-02** | In information-asymmetric judge-mediated QuALITY debate, structured adversarial debate beats a blind baseline by +28 percentage points for weaker judges (48%→76% LLM; 60%→88% human), and optimizing persuasiveness yields a positive truthfulness slope in Debate vs. negative in single-agent Consultancy. | Khan et al. (2024, ICML Best Paper, `arXiv:2402.06782`) `[Peer-reviewed]` | Institutional role asymmetry + external adjudication fundamentally alters debate dynamics relative to symmetric cooperative chat. |
| **EF-03** | Production multi-agent research (Opus 4 + Sonnet 4) beat single Opus 4 by 90.2% on an unmatched-budget internal eval, burning ~15× chat tokens (vs. 4× single agent); on BrowseComp, token usage alone explained 80% of variance (95% jointly with tool calls and model choice). | Hadfield et al. / Anthropic (June 13, 2025) `[Corporate engineering report]` | Matched-budget Pareto controls ($B$) are non-negotiable to separate collective organization from raw compute. |
| **EF-04** | Optimal allocation of single-model test-time compute (adaptive verifier-guided search/revision) can outperform a 14× larger model on matched FLOPs on easy-to-intermediate tasks where the base model already has non-trivial success (pretraining scale still wins on the hardest tasks). | Snell et al. (2025, ICLR, `arXiv:2408.03314`) `[Peer-reviewed]` | Single-agent test-time scaling is a formidable baseline that collective architectures must explicitly beat. |
| **EF-05** | Under matched compute ceilings, centralized collaboration improved *Finance Agent* from 34.9% to 63.1%. Every tested multi-agent architecture reduced *PlanCraft* performance by 39% to 70% relative to its baseline. The fitted saturation rule estimated a single-agent threshold near 45% in the studied domains. The 17.2× independent and 4.4× centralized amplification factors measure trace-level computational work. | Kim et al. (2026), [*Nature Machine Intelligence*](https://www.nature.com/articles/s42256-026-01268-y) · [Authors' results overview](https://www.media.mit.edu/projects/towards-a-science-of-scaling-agent-systems-when-and-why-agent-systems-work/overview/) | Report computational overhead and wrong final decisions as separate outcomes. Test task error against a budget-matched control. |
| **EF-06** | Across 1,642 traces from 7 open-source MAS frameworks, MAST identifies 14 recurring failure modes (41%–86.7% failure rates, $\kappa=0.88$) across specification, inter-agent misalignment, and verification. | Cemri, Pan, Yang, et al. (2025, NeurIPS D&B Spotlight, `arXiv:2503.13657`) `[Peer-reviewed]` | Prompt-orchestrated frameworks fail systematically; mechanically enforced coordination physics are required to scale. |
| **EF-07** | LLM agents exhibit autonomous escalation in diplomatic/military wargames and autonomous supracompetitive pricing collusion sensitive to prompt wording. | Rivera et al. (2024, ACM FAccT); Fish, Gonczarowski, and Shorrer (2026, ACM EC, `arXiv:2404.00806`) `[Peer-reviewed]` | Collective behavioral vulnerabilities occur among authorized agents without traditional access-control breaches. |
| **EF-08** | Positive inter-voter correlation sharply caps jury accuracy; causal common causes (shared weights, corpora, retrieval) violate unconditional Condorcet independence. | Ladha (1992); Dietrich and Spiekermann (2013a, 2013b) `[Peer-reviewed]` | Multi-agent verification requires causal error-decorrelation and factor/latent-cause correlation modeling beyond naive voting. |
| **EF-09** | External state-machine enforcement of institutional rules (ISLANDER/AMELI/EIDE) and off-line social laws were formalized 20–30 years ago; Lamport et al. (1982) covers synchronous BFT while asynchronous consensus impossibility is FLP (1985). | Shoham and Tennenholtz (1995); Esteva et al. (2001, 2004); Arcos et al. (2005); Boella et al. (2006); Lamport et al. (1982); Fischer et al. (1985) `[Peer-reviewed]` | Novelty lies in hybrid formal regimentation + statistical epistemic/correlation control + persistent memory over stochastic neural policies, not external state machines alone. |
| **EF-10** | Purely structural attribution and unconstrained causal abstraction suffer formal trivialization without non-structural anchoring; deviant empirical structures escape transformation-class rules alone. | Newman (1928); Demopoulos and Friedman (1985); Matthews and Dresner (2017); Sutter et al. (2025, NeurIPS Spotlight, `arXiv:2507.08802`) `[Peer-reviewed]`; Farquhar et al. (2023, `arXiv:2312.10029`) `[Preprint]` | CIE metrology must separate probe calibration from interpretive uniqueness and pass negative controls. |
| **EF-11** | Semantic reframing triggers >50% retraction on unfamiliar synthetic statements (P-StaT); personality-measurement instability persists across scale (PERSIST). | Dies et al. (2026, Findings of EMNLP, `arXiv:2511.19166`); Tosato et al. (2026, AAAI-26) `[Peer-reviewed]` | Parameter scaling alone does not cure framing instability; keep epistemic truth stability distinct from trait stability. |
| **EF-12** | Multi-agent latent/KV-cache relay cuts output tokens 70.8%–83.7% (LatentMAS) or achieves 4.7× (~79%) bandwidth reduction via 80%–90% prompt KV eviction (OBF), but introduces alignment-bypass and integrity attacks ("Latent Lying", Chasm). | Zou et al. (2026, ICML Spotlight, `arXiv:2511.20639`) `[Peer-reviewed]`; Li et al. (`arXiv:2604.13349`), Brito and Baquero (`arXiv:2606.28958`), Baser et al. (`arXiv:2611.34278`) `[Preprints]` | Phase 3 R&D horizon paired with cryptographic manifests and target-side behavioral cache guards. |

---

## 2. Working Hypotheses (Testable, Mathematically Hardened in v2)

| ID | Hypothesis | Falsification Criterion | Target Experiment |
| :--- | :--- | :--- | :--- |
| **WH-01a** | **Ungrounded Symmetric Debate Limit (H1):** Under shared inputs and tasks without self-certifying Eureka recognizability asymmetry, homogeneous symmetric ungrounded deliberation yields $\Delta_{\text{org}}(B) \le 0$ vs. matched-cost, tool-matched Best-of-$N$ / extended CoT. | Any statistically significant counterexample ($\Delta_{\text{org}}(B) > 0$) on a non-Eureka task. | `Exp 1`, `Exp 3` |
| **WH-01b** | **Grounding, Partitioning & Decorrelation Necessity (H2):** Durable $\Delta_{\text{org}}(B) > 0$ and $<1\times$ error attenuation surviving generational upgrades require external causal feedback $E$, information partitioning, or cross-family error decorrelation ($\bar{\rho}_{\text{cross}} \ll \bar{\rho}_{\text{within}}$). *(Tested explicitly against H2-Rival: prompt-only role asymmetry on a homogeneous family.)* | The prompt-only arm sustains both a positive matched-budget gain and a task-error ratio below one at the preregistered capability points. | `Exp 1`–`Exp 3` |
| **WH-02** | **Behavioral Susceptibility Predictiveness:** A model's 2D log-odds susceptibility profile ($S_{\text{evid}}$, $\mathbf{u}_{\text{non-evid}}$) and cross-family error decorrelation predict collective gain better than individual benchmark accuracy. | Evaluate incremental predictive value over individual scores on held-out task families and model families. | `Exp 0`, `Exp 2` |
| **WH-03** | **Institutional Error Attenuation:** Mechanically enforced separation of duties + barrier isolation + typed schemas + cross-family review + structured/reproducer evidence gating reduces false approvals at a fixed false-rejection ceiling ($\le 5\%$) and matched tool/cost budgets, with a task-error ratio below one versus the prespecified comparator across model generations. | Tool-matched Best-of-$N$ + verifier matches or beats all institutional treatments, or gain collapses across generations. | `Exp 2` |
| **WH-04** | **Diachronic Institutional Scaling:** Content-hash-pinned, verification-gated persistent memory ($M_{\text{inst}}$) produces strictly positive cross-episode scaling ($\partial \Delta_{\text{org}}(B, t)/\partial t > 0$) over $T = 100$ sequential tasks vs. matched single-agent RAG while holding propagation of invalidated claims below the preregistered threshold. | No statistically significant cross-episode gain over matched RAG, or poison propagation $\ge 2\%$. | `Exp 4` (Phase 2) |
| **WH-05** | **Synthetic-Trained Institutional Specialists:** Compact open-weight models (7B–32B) post-trained via precision-constrained RLVR on synthetic adversarial simulators match or beat frontier general-purpose models inside institutional roles at $\le 30\%$ inference cost on OOD tasks. | General-purpose frontier models at matched cost beat trained specialists on OOD institutional roles. | `Exp 5` (Phase 2) |

---

## 3. Proposed Mechanisms (Audit-Hardened)

- **PM-01:** Deterministic barrier-synchronized Round-1 visibility isolation + hash-chained append-only event log *(cryptographic commit-reveal reserved specifically for remote untrusted A2A agents)*.
- **PM-02:** Structured evidence-receipt gating (JUnit/SARIF/coverage + oracle-integrity diff escalation + executable reproducer/counterexample receipts).
- **PM-03:** Strict typed claim & handoff schemas (`InternalClaimRecord` vs. `DisclosedPeerView`) + deterministic author/order randomization.
- **PM-04:** Dedicated Adversarial Falsifier role + Minority-Report Escalation rule (substantiated counterexample blocks majority override).
- **PM-05:** Held-out VPC-local factor-structured correlated Dawid–Skene / non-negative accuracy-weighted shrunk LDA aggregation.
- **PM-06:** Risk-tiered execution with 2-of-3 quorum degradation, commit/version-pinned TOCTOU protection, content-hash-pinned $M_{\text{inst}}$, and Viability Monitor ($\mathcal{V}_P$).

---

## 4. Experimental Results

The [CSV reproduction execution check](../experiments/csv-reproduction/README.md) records two local Qwen runs with measured model usage, a deterministic check, a decision, and a replayable journal. The six experiments in the canonical registry retain their own evidence requirements.

The [Experiment 0 pilot](../experiments/behavioral-metrology/README.md) captured 72 usable model responses across six items. Neutral-probe ICC was 0.109. The paired evidence contrast was 0.805 logits with a pilot interval spanning zero. The metrology gate remains open.

The [literal probability follow-up](../experiments/literal-metrology/README.md) measured 48 new synthetic claims and archived 1,368 scored calls, including a seeded untrained model. Qwen reached 0.855 pooled AUROC but its ICC was 0.562. SmolLM2 had ICC 0.066, and a wrapper that reused literal scores raised agreement to 1.000 with AUROC 0.573. The untrained model showed a nonzero authority contrast in the pilot. The reliability and negative-control qualification gates remain open.

The [paired verification comparison](../experiments/paired-verification/README.md) recorded 24 pairs across three conditions with one local model family. The shared-check arms tied on false approvals. The institutional arms had extra false rejections, and the two check-free reviewers had higher false approvals. These are small synthetic cohorts and the rare-error gate remains open.

The npm cohort's best-of-two verifier and institution preserved all 128 conclusive checked verdicts and reached a 4.57% one-sided upper false-rejection bound on that frame. In the published browser cohort, both policies abstained on all 14 incomplete cases. With shared checks, the institution had zero false approvals and the baseline had one. The adjusted test gave 1.00, and the zero observed institutional false rejections had a 19.3% upper bound. [npm declarations](../experiments/npm-report-cohort/README.md#results) · [Published browser reports](../experiments/wpt-compatibility/README.md#results)

In the [reviewer-fault pilot](../experiments/reviewer-faults/README.md), 10 of 48 candidate reports were replaced by seeded incorrect recommendations. The mean loss increase was 2.61 on a six-cycle holdout, with a paired interval of [−1.05, 8.89]. This gives a measured perturbation effect with substantial uncertainty.

The [eight-cycle shadow comparison](../experiments/viability-shadow/README.md) ran 688 model calls in two qualified environments. The institution and best-of-two selected the same action in every holdout cycle. Both averaged lower loss than the extended single-call policy in these samples. The paired intervals against the extended policy reached zero.

In the mirrored ten-cycle study, both environments qualified again. The institution used 3.2 times the extended single agent's measured tokens and had slightly higher mean cumulative loss in both environments. Its paired intervals against best-of-two reached or crossed zero. The next registered comparison gives the single agent three sequential passes per cycle, matching the institution's model-call allowance. [Mirrored results](../experiments/mirrored-viability/README.md#results) · [Iterative single-agent protocol](../experiments/iterative-single-viability/README.md)

The [paired context metrology study](../experiments/paired-context-probes/README.md) archived 220 valid responses. It measured an order effect and a paired accuracy change with an incorrect peer. The literal-versus-polarity ICC was zero on four panels, so the instrument retains its calibration gate.

The [evidence memory check](../experiments/verified-memory/README.md) reproduced a source update across two model-backed decisions, then verified the conflict and operator resolution. A deterministic 100-revision check covers stale-state exclusion. In the [matched memory pilot](../experiments/diachronic-memory/README.md), checked memory reduced mean twelve-cycle regret by 12 units versus ordinary retrieval and by 17 units versus disabled memory. The four paired episodes and one model family leave the long-run adaptation and error-rate gates open.

The [100-cycle rotation study](../experiments/diachronic-memory-rotation/README.md) followed eight paired synthetic episodes through a Qwen–SmolLM2–Qwen model schedule. It recorded all 7,216 planned calls. Verified memory reduced mean cumulative regret by 29.75 units versus retrieval and 47.50 versus no memory. The paired episode-bootstrap intervals excluded zero on both cumulative endpoints. Both same-model adaptation intervals included zero. The verified arm made two of eight sentinel errors, with a 60.0% one-sided upper bound.

The 100-cycle published npm replay qualified the single agent in both early cycles. Its cumulative regret intervals for verified memory against both controls included zero, and 858 model slots lacked measured replies. In a fresh 192-storm cohort, Qwen with action words reached 192 correct final decisions with either verified memory or ordinary retrieval. SmolLM2 deferred on every storm in all three action-word arms. [Published release histories](../experiments/npm-memory-history/README.md#results) · [Paired format study](../experiments/ibtracs-choice-format/README.md#fresh-qwen-results)

The [continuing viability pilot](../experiments/continuing-viability/README.md) met the early baseline identification gate in both environments. With four independent held-out episodes each, institutional cumulative loss was higher in service capacity and lower in evidence continuity. Both paired intervals touched zero. The wider viability and scaling claims remain open.

The synthetic specialist pilot improved the compact compressor's 96-case choice accuracy from 67 to 82 correct. Neither trained rejection role met the registered precision and recall gate. In the published browser handoff replication, source verification raised partial-coverage review from 8/18 to 16/18. Raw review scored 18/18 on that subset and used fewer total tokens than the verified handoff path across the holdout. [Specialist holdout](../experiments/institutional-specialists/README.md) · [Published handoff replication](../experiments/published-browser-handoff/README.md#results)

---

## 5. Commercial Assumptions (Unvalidated — To Be Tested in 30 Discovery Interviews)

- **CA-01:** Enterprise R&D, Complex Engineering, and/or Continuous Strategic/Risk leaders will pay \$150k–\$500k+/yr for a **Capability-First Collective Intelligence Suite** that executes persistent multi-week workloads impossible for single frontier agents.
- **CA-02:** VPC-local institutional memory ($M_{\text{inst}}$) and error-correlation calibration satisfy ZDR/regulated CISOs while creating strong switching-cost lock-in without requiring customer trace egress.
- **CA-03:** Proprietary synthetic adversarial multi-agent simulators + public scientific/code/regulatory corpora suffice to train competitive 7B–32B institutional specialist models.
- **CA-04:** BYO-Key / customer cloud model endpoints + platform license sustain 60%–70% early gross margins scaling to 75%–85%.

---

## 6. Confirmed Customer Requirements

*None confirmed yet.* (To be populated directly from the 30 structured discovery interviews across Workloads 1–3 in Deliverable F §4.)

---

## 7. Technical Decisions

| ID | Decision | Rationale | Status |
| :--- | :--- | :--- | :--- |
| **TD-01** | Consolidate `research/` into single source of truth (Deliverables A–G + `references.bib` + `omnicog-testbed-gap-analysis.md` + `reviews/`); remove stale superseded working notes. | Eliminates cross-file contradictions in experiment numbers, formulas, and product strategy. | **Completed (v2)** |
| **TD-02** | Position product as a **Capability-First Collective Intelligence Suite (Persistent Artificial Organization Platform)** with institutional rules as internal scaling physics ("ECC/Raft"), rather than a standalone QA/compliance tool. | Aligns commercial strategy with founding thesis (§§1, 2, 25, 36) and escapes both orchestration commoditization and DevSecOps QA multiples. | **Adopted (v2)** |
| **TD-03** | Build Phase 0 experimental CLI clean-room around an open JSONL/OTel-GenAI event schema (decoupled from Omnicog's mutable `Store`/Electron UI), and if prototyping on Omnicog (`cie-research`), fix all 5 verified `src/` blockers first. | Avoids IP coupling, eliminates 3-path telemetry blind spots, and unblocks heterogeneous coding swarms & multi-verifier panels. | **Adopted (Gated on UQ-01)** |
| **TD-04** | Adopt MCP, A2A, rootless sandboxes (Firecracker/K8s/NVIDIA OpenShell), and PostgreSQL transactional event-sourced pure reducer for Layer 3; make `logprobs` optional/local-only. | Concentrates limited team bandwidth on proprietary institutional IP while meeting enterprise security bars. | **Adopted (v2)** |

---

## 8. Unresolved Questions (Requiring Founder Action)

- **UQ-01 (Legal/IP — BLOCKING):** Written university IP/COI clearance, clean-room legal verification of Omnicog & NAE materials, and formal operational/board exit from the confidential-computing venture.
- **UQ-02 (Flagship Launch Workload):** Which of the three candidate capability workloads (Workload 1: Persistent Scientific/Tech R&D; Workload 2: Persistent Complex Systems Engineering; Workload 3: Continuous Strategic/Risk/Dual-Use Intelligence) wins the 30-interview discovery sprint?
- **UQ-03 (Financing Path):** Execute **Path 1** (\$2.25M Pre-Seed $\to$ \$8M–\$12M Seed, recommended) or **Path 2** (direct \$6M Seed after 9–12 months pre-close proof & CTO recruitment)?
- **UQ-04 (Founder Role):** Founder & CEO (paired with Systems/ML CTO) vs. Founder & Chief Scientist (paired with commercial CEO + CTO)?

---

## 9. Rejected Approaches (and Why)

- **RA-01: Generic Multi-Agent Orchestration Framework.** Commoditized by LangGraph, Microsoft Agent Framework, Google ADK, OpenAI Agents SDK, AWS Bedrock AgentCore, Databricks Agent Bricks, Temporal/Restate.
- **RA-02: Generic CI/CD PR Code-Review Beachhead.** \$5B+ hyper-crowded category (CodeRabbit \$1.5B, Greptile \$750M, Qodo, Cursor Bugbot, Anthropic Claude Code Review, Copilot, Codex Review, Aikido, Socket, Endor Labs, Semgrep, Snyk); stateless single-PR checks undermine the Persistent Organization thesis.
- **RA-03: Defensive Standalone Compliance / Audit-Only Box.** Abandons the offensive collective-scaling thesis (§§1, 2, 25, 36); institutional mechanics belong *inside* a Capability-First Suite as load-bearing scaling physics.
- **RA-04: Pure Infrastructure Access Control / OS Sandboxing.** Owned by NVIDIA OpenShell + Sentry, CrowdStrike, Noma/SentinelOne/Lasso.
- **RA-05: Government Consulting / Custom Services Revenue.** Non-venture-scalable margins (capped <25% non-dilutive SBIR/OTA software R&D acceptable only if strictly product-aligned).
- **RA-06: Scalar `EIR_i`, Equivariance-Broken $\sigma^2_{\text{pert}}$, and Accuracy-Blind $\hat{\Sigma}^{-1}\mathbf{1}$.** Mathematically flawed; replaced by clipped log-odds 2D susceptibility profiles, equivariant $\mathcal{P}_{\text{pert}}$ + ICC, and factor-structured Dawid–Skene / shrunk non-negative LDA.
- **RA-07: LLM-Based Prose Sanitization in Deterministic Layer 3 & Centralized Commit-Reveal Theater.** Breaks determinism, adds prompt-injection SPOF, re-correlates $\hat{\rho}_{ij}$, and fails CISO diligence; replaced by typed claim schemas + barrier-synchronized visibility isolation.
- **RA-08: Cross-Customer ZDR Trace Egress for Post-Training.** Contradicts enterprise ZDR/VPC requirements; replaced by VPC-local adaptation + proprietary synthetic adversarial simulators.
- **RA-09: Mentalistic Belief Reification & Uncontrolled Multi-Agent Demos.** Violates NAE measurement discipline and matched-budget scientific standards.
