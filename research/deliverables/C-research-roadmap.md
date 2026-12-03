# Deliverable C: 18–36 Month Research Roadmap (v2 — Post-Audit Revised)

This roadmap sequences the scientific program into **four gated phases across 36 months**, explicitly aligned with the **Capability-First Collective Intelligence Suite** vision (§§1, 2, 25, 36) and realistic startup capitalization (Deliverable F). All experiments follow canonical numbering **`Exp 0` through `Exp 5`** and enforce formal statistical power, tool-access parity, contamination controls, and non-gameable pass/pivot gates.

---

## 1. Horizon Overview & Alignment With Capitalization

| Phase | Timeline | Capital / Team Context | Core Scientific Objective | Capability-Suite Bridge |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0: Metrology & Clean Harness** | Months 1–4 | **Pre-Seed** (4 FTEs, \$2M–\$2.5M / 12 mo) | Validate behavioral metrology (`Exp 0`), multi-path telemetry, and matched-tool baseline harness. | Open metrology benchmark + internal clean-room experimental CLI. |
| **Phase 1: Core Empirical Trilogy** | Months 4–12 | **Pre-Seed** (4–5 FTEs) | Execute **`Exp 1`–`Exp 3`** (Epistemic Resilience, Institutional Verification, Matched-Budget Organizational Scaling) + flagship multi-agent capability showcase. | Core **Coordination Physics** (barrier isolation, typed schemas, factor correlation, hierarchical recovery) powering Suite v0.5. |
| **Phase 2: Persistent Memory, Compilation & Specialists** | Months 12–24 | **Seed** (10–14 FTEs, \$8M–\$12M) | Execute **`Exp 4`** (Diachronic Institutional Memory $M_{\text{inst}}$) & **`Exp 5`** (Institution-Specialized Post-Training on synthetic adversarial corpora) + Learned Organizational Compiler (`ORG-COMP`). | **Persistent Artificial Organizations v1.0–1.5**: compounding institutional memory, adaptive topology/budget compilation, specialist falsifier/adjudicator weights. |
| **Phase 3: Beyond-Language & Viable Long-Horizon Orgs** | Months 24–36 | **Series A** (25–40 FTEs, \$25M–\$45M+) | Auditable latent/KV-cache communication, differentiable institutions, distributed world models, collective continual learning, multi-month viability testing. | Category-defining proprietary collaborative architectures beyond third-party LLM APIs. |

---

## 2. Methodological Standards Enforced Across Every Experiment (§20)

The flagship acceptance benchmark uses continuing environments with positive unavoidable risk and no terminal success state. Preregister a low single-agent success threshold for each of the first two feedback cycles and apply it on a calibration cohort before evaluating held-out episodes. Score cumulative loss, recovery, and controllable failures. Retain finite reproducibility and fixture tests as checks of implementation behavior. See the [continuing viability protocol](../experiments/continuing-viability/README.md).

1. **Task-Clustered Statistical Power (Fixing the $K=5$ Fallacy):** The independent task or source artifact is the primary sampling unit. Repeated seeds estimate variation within a task. A paired bootstrap resamples task clusters and preserves the treatment–baseline pairing. Confirmatory comparisons use Holm family-wise error control when a family is preregistered. Exploratory comparisons may use Benjamini–Hochberg false-discovery-rate control under its dependence assumptions.
   - *Power Targets ($\alpha = 0.05$, power $\ge 0.80$):* Estimate the joint discordance rate from the pilot and simulate power at the prespecified absolute effect size. Design separate clean and flawed cohorts. For example, 32 false rejections in 800 clean tasks yields an observed 4% rate and a one-sided 95% exact upper bound near 5.34%. Meeting a 5% ceiling requires enough precision on the clean cohort.
2. **Separate Pareto-Frontier Axes (No Impossible Simultaneous Budget Matching):** Following brief §3, evaluate **Pareto-frontier hypervolume CIs** separately across: (a) **fixed-table USD cost** (with sensitivity bands), (b) **active inference FLOPs** (exact on open-weight vLLM suites), and (c) **wall-clock latency at fixed concurrency**.
3. **Strict Tool-Access Parity ($B_{\text{tool}}$) & Full Baseline Envelope:** Every single-agent baseline receives *identical* tool/sandbox/retrieval/verification access as the collective. Baselines include: (i) single frontier agent with extended reasoning, (ii) single agent with verification tools & iterative self-refinement, (iii) search-based reasoning (tree/best-of-$N$ with verifier), (iv) independent Majority Voting / Self-Consistency, and (v) conventional manager-worker / unguided debate.
4. **Pretraining Contamination & Generational-Drift Controls:** Use post-cutoff tasks and procedurally generated fault/research environments; test generational survival across **actual model generations** (e.g., prior-gen vs. current-gen flagship from the same family, plus mid-tier vs. frontier), measuring the **slope** of $\Delta_{\text{org}}(B)$ across capability tiers—not just single-point positivity.
5. **Strict Held-Out Calibration:** Any empirical estimator ($\hat{\rho}_{ij}$, factor Dawid–Skene parameters, `ORG-COMP` router) must be fitted strictly on disjoint out-of-domain calibration splits.
6. **Complete §19 Experimental Infrastructure Checklist (18 Items):** Tracked explicitly in [omnicog-testbed-gap-analysis.md](../experiments/omnicog-testbed-gap-analysis.md): model-agnostic execution, local+remote inference, controlled configs, reproducible init (distinguishing deterministic audit replay from stochastic API re-execution), explicit graphs, configurable protocols, simulated+real environments, immutable event logs, provenance, replay, fault injection, statistical metrology, distributed execution, multi-axis resource accounting (tokens + FLOPs + USD + latency), automated evaluation, versioned specs, counterfactual interventions, and repeated trials with CIs.

---

## 3. Detailed Phase Breakdown

### Phase 0: Instrument Validation & Clean-Room Experimental Harness (Months 1–4)
- **Prerequisite:** Written university IP / clean-room clearance (`UQ-01`). Build a lightweight, standalone, clean-room experiment CLI (TypeScript/Python) emitting an open JSONL/OTel-GenAI event-log spec (decoupled from Omnicog's desktop UI; Omnicog can consume the log via an adapter).
- **Experiment 0 — Behavioral Metrology & Instrument Validation:**
  - *Protocol:* Evaluate the 2D Behavioral Susceptibility Profile ($S_{\text{evid}}$, $\mathbf{u}_{\text{non-evid}}$ with matched pseudo-evidence controls $m_{\text{pseudo}}$), equivariant perturbation calibration ($\sigma^2_{\text{pert}}$, ICC), exchangeable order sensitivity ($\bar{\kappa}_i$), provenance-tagged echo amplification ($\eta_i$), and the **Partner-Correction Control (E-C)** (systematically corrupting an anchored partner/verifier on a swept fraction of trials to separate world-grounded error correction from authority deference).
  - *Telemetry Split:* Validate direct logprob extraction on **local open-weight models** (vLLM across $\ge 3$ distinct lineages: e.g., Llama, Qwen, Gemma/Mistral/DeepSeek) first, then benchmark Monte Carlo perturbation estimators ($K = 16$–$32$ samples) on closed frontier APIs lacking `logprobs`.
  - *Negative Controls:* Randomly initialized / ungrounded baseline; frozen model wrapped with external consistency-repairer (verifying individual-agent metrology separates internal disposition from external repair).
- **Staffing & Compute (Pre-Seed):** 4 FTEs (Founder, CTO, Founding Research Scientist, Founding ML/Systems Engineer); compute ~\$25k–\$45k.
- **Month 4 Hard Gate:** ICC(2,1) $\ge 0.80$ across *held-out* claim/paraphrase splits; clean separation of negative controls (AUROC $\ge 0.85$, pre-registered U13 discordance protocol). If failed, fix metrology before claiming any Phase 1 behavioral predictors.

---

### Phase 1: The Foundational Experimental Trilogy (Months 4–12)

#### Experiment 1: Epistemic Resilience & Strategic vs. Contextual Attribution (Months 4–8)
- **Questions:** Which institutional mechanisms improve calibration or decision accuracy under the specified reviewer perturbations, relative to tool- and budget-matched controls? Are apparent strategic failures (collusion, withholding, rubber-stamping) driven by stable incentives or contextual prompt priors (§9)?
- **Design:** Grounded information-asymmetry tasks (multi-document synthesis + complex debugging/root-cause localization, $M \ge 500$ tasks) with controlled fault injection (0%, 20%, 33%, 40% persuasive-incorrect or Byzantine peers) plus a $2 \times 2$ incentive-vs.-framing probe testing whether modifying payoffs/scoring changes behavior independently of social-role wording.
- **Treatments ($G, P$):**
  - *T0:* Unrestricted debate + plurality vote; *T1:* Barrier-isolated Round-1 independent judgments; *T2:* Typed claim schemas + author/order anonymization (no LLM prose sanitizer); *T3:* Structured evidence-receipt gating; *T4:* Hierarchical & structured-disagreement topologies; *T5:* Minority-report escalation (substantiated counterexample blocks majority override); *T6:* Held-out factor-structured Dawid–Skene / shrunk non-negative LDA aggregation.
- **Key Metrics:** Accuracy, Brier/log-loss proper scoring rule, error amplification ratio (target $<1\times$ attenuation), minority-truth survival, **pre- vs. post-communication error correlation shift** ($\Delta\hat{\rho}_{ij}$, §14), recovery after correction, and USD/FLOP cost.

#### Experiment 2: Institutional Verification & Correlated Judgment (Months 6–10)
- **Questions:** Which institutional structures minimize false approvals at a fixed false-rejection ceiling across correlated and colluding agents?
- **Design:** Use a separate threshold-selection set and independent clean and flawed holdout cohorts. Predefine how to count abstentions, preserve the underlying source artifact as the sampling unit, and include post-cutoff real reproducibility cases alongside procedural cases.
- **Treatments:** *V0* (single agent with identical test/tool access), *V1* (homogeneous multi-agent), *V2* (mechanically enforced separation of duties + barrier-isolated review + random assignment), *V3* (cross-family heterogeneous review + factor correlation estimation), *V4* (structured JUnit/SARIF/oracle-integrity gating + executable Adversarial Falsifier reproducers), *V5* (auditing + incentive modification + risk-tiered selective escalation).
- **Key Metrics:** Measure false approvals in the flawed cohort, false rejections in the clean cohort, and abstentions in both. Require the one-sided upper confidence bound on clean false rejection to meet the preregistered ceiling. Report paired effects and cost per verified artifact.

#### Experiment 3: Matched-Budget Organizational Scaling Laws (Months 7–12)
- **Questions:** Where does collective organization strictly expand the `(Capability, Cost, Latency, Reliability, Security, Adaptability)` Pareto frontier over strong single-agent test-time compute (Snell et al. 2025), and does the advantage persist across model generations?
- **Design:** **Fractional-factorial + sequential anytime-valid sweep** (avoiding combinatorial budget blowup) across: population size ($N \in \{1, 2, 4, 8, 16, 32, 64\}$, with large-$N$ sweeps run on open-weight vLLM clusters), model heterogeneity, topology ($G \in \{\text{independent}, \text{hub}, \text{lanes}, \text{mesh}, \text{pipeline}, \text{hierarchical}, \text{small-world}\}$), role specialization, task assignment, shared vs. private memory, and dynamic mid-run reorganization. Evaluated across three task classes: (a) decomposable multi-source technical/scientific R&D synthesis, (b) multi-file complex systems engineering, and (c) tightly sequential reasoning (negative boundary test), plus held-out novel-task generalization.
- **Phase 1 Compute Budget:** ~\$120k–\$220k (carefully split between fractional-factorial API sweeps and dedicated open-weight GPU runs, avoiding unbudgeted full-grid blowup).
- **Target Publications (Months 10–15):**
  1. *Behavioral Metrology for Artificial Collectives: Log-Odds Susceptibility, Correlated Failures, and Route Concordance* (ICLR / ICML).
  2. *Task Error and Coordination Cost in Matched-Budget Artificial Institutions* (NeurIPS / AAMAS / ACM EC).

- **Month 12 Hard Gate (Pre-Seed $\to$ Seed Trigger — Pre-Registered, No Loopholes):**
  - **PASS:** (1) Statistically significant Pareto hypervolume expansion over the full **tool-matched** single-agent + Best-of-$N$+verifier envelope on at least one pre-registered flagship workload (decomposable R&D synthesis or complex systems engineering), **OR** $\ge 40\%$ relative reduction in false-approval rate at **fixed false-rejection ceiling ($\le 5\%$)** and matched cost; (2) positive organizational advantage persists at the preregistered capability points, including a newer model generation; and (3) $<1\times$ error attenuation under 20% injected faulty agents.
  - **PIVOT / KILL:** If matched-tool Best-of-$N$ + verifier matches or beats all institutional treatments across both capability and tail-risk frontiers on next-generation models, halt general organizational-scaling claims and reassess the company thesis before raising a Seed round.

---

### Phase 2: Persistent Memory, Adaptive Compilation & Specialist Models (Months 12–24 — Seed Stage)

*Funded by \$8M–\$12M Seed (10–14 FTEs, \$800k–\$1.5M compute budget — realistic for multi-agent simulator RLVR).*

1. **Experiment 4 — Diachronic Institutional Memory ($M_{\text{inst}}$) & Poisoning Resilience (Months 12–18):**
   - Test persistent artificial organizations over $T = 100$ sequential, evolving tasks in living codebases and multi-week R&D corpora.
   - Compare the same organization with verified evidence memory, ordinary retrieval over the same history, and memory disabled. Keep model routes, tools, episode sequence, and budgets fixed across arms. Include conflicting or superseded sources and model rotation. Track memory exposure, corrections, and downstream decisions across independent episode sequences.
   - *Target:* Strictly positive learning curve ($\partial \Delta_{\text{org}}(B, t)/\partial t > 0$) with $<2\%$ poison propagation.
2. **Learned Organizational Compiler (`ORG-COMP`, Months 14–20):**
   - Train a contextual bandit / GNN meta-controller mapping `(task_decomposition_features, model_pool_profiles, budget_vector_B, risk_policy)` $\to$ `(G*, P*, model_assignment, escalation_policy)` including **bounded dynamic reorganization** when mid-run disagreement or burn-rate drift occurs.
   - Evaluated strictly on **out-of-distribution task families** against static hand-tuned topologies.
3. **Experiment 5 — Institution-Specialized Post-Training (Months 15–24):**
   - **Data Source (ZDR-Clean):** Trained strictly on **proprietary synthetic adversarial multi-agent simulators** and public exploit/scientific/regulatory corpora—NEVER requiring egress of confidential enterprise customer data.
   - Post-train compact open-weight specialists (7B–32B via GRPO/RLVR with **precision-constrained utility rewards** to prevent false-rejection Goodharting):
     - *Specialist Falsifier* (maximizing genuine reproducible counterexample discovery while minimizing false alarms);
     - *Minority-Preserving Adjudicator* (calibrated trace-level arbitration);
     - *Structured-Schema Compressor* (maximizing task mutual information while erasing sender/authority metadata).
- **Month 18 & Month 24 Gates:**
  - **M18:** Positive diachronic scaling in Exp 4 + OOD Pareto win by `ORG-COMP` over static protocols + $\ge 3$–$5$ enterprise deployments of the Collective Intelligence Suite generating recurring platform ARR.
  - **M24:** Post-trained 7B–32B institutional specialists match or beat frontier general-purpose models *inside institutional roles* at $\le 30\%$ inference cost on OOD benchmarks.

---

### Phase 3: Beyond-Language Collaboration & Persistent Viable Organizations (Months 24–36 — Series A)

*Staffing: 25–40 FTEs across the three research divisions (§30); Compute: \$3M–\$8M+ dedicated training/simulation clusters.*

1. **Auditable Latent & KV-Cache Collaboration (§24):** Extend cross-model KV/activation relay (building on Zou et al. 2026; Ye et al. 2025; Li et al. 2026) with **cryptographic tensor-session manifests and target-side behavioral cache-guards** explicitly evaluated against *Latent Lying* and *Chasm* alignment-bypass attacks (Brito and Baquero 2026; Baser et al. 2026).
2. **Distributed World Models & Collective Continual Learning (§24):** Investigate shared non-linguistic predictive state representations updated asynchronously by specialist agents interacting with distinct slices of an evolving environment, with formal coherence checks preventing catastrophic forgetting or model-collapse drift.
3. **Differentiable Institutions & Multi-Month Viability Verification (§15, §25):** End-to-end MARL co-design of institutional routing/memory/specialist policies evaluated on **non-terminating 30–90 day persistent organization benchmarks** measuring viability-kernel adherence (liveness, bounded compute burn, automatic fault recovery, rotation of constituent base models without institutional amnesia).
- **M30 & M36 Gates:**
  - **M30:** Auditable latent communication achieves $\ge 50\%$ token/latency reduction over typed text protocols with zero net degradation in adversarial safety/integrity benchmarks.
  - **M36:** Persistent multi-month artificial organizations demonstrate measurable cross-quarter productivity growth and seamless model-generation hot-swapping without institutional degradation.
