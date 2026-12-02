# Deliverable B: Formal Research Framework for Artificial Collective Intelligence (v2 — Post-Audit Revised)

This framework translates Parts I–III of the [founding brief](../brief.md) into a mathematically coherent, **non-mentalistic** foundation. It treats institutional mechanisms not merely as safety guardrails, but as the **internal coordination physics** required to make collective organization a genuine AI scaling dimension—analogous to error-correcting codes in memory or consensus protocols in distributed databases.

---

## 1. Anti-Reification Principle and Core Formal Objects

Following brief §§4 and 6, we refuse to reify propositional beliefs, stable utility functions, or mentalistic intentions inside neural weights. We preserve the **six-way operational distinction** (§4):
1. Explicit training/post-training objective $\mathcal{L}_{\text{train}}$;
2. Learned internal computational mechanism $f_\theta$;
3. Observable behavioral disposition policy $\pi_i$;
4. Externally assigned institutional role/objective $r_i(t)$;
5. Apparent objective inferred by an external observer $\hat{u}_i$;
6. Actual trajectories and outcomes produced in environment $E$.

### 1.1 Agent Policy
An agent $i \in A = \{1, \dots, n\}$ is modeled as a stochastic computational policy:
$$(a_i(t), m_i(t)) \sim \pi_i\big(\cdot \mid h_i(t), e_i(t), r_i(t)\big)$$
parameterized by weights/architecture $\theta_i$, decoding policy $\delta_i$, and tool interface $\tau_i$, conditioned on its institutionally visible history slice $h_i(t)$, environmental observation $e_i(t)$, and institutional role/constraints $r_i(t)$.

### 1.2 Artificial Organization as a Markovian Stochastic Dynamical System
A collective system is the tuple $S = (A, G, P, E, B, M)$ inducing a transition kernel over the full system state:
$$X(t+1) \sim K_P\big(\cdot \mid X(t), A, E\big), \qquad X(t) = \big(s_E(t),\, G_t,\, Q_t,\, H(t),\, M(t),\, B_{\text{rem}}(t)\big)$$
Explicitly including environment state $s_E(t)$, active communication graph $G_t$, institutional automaton state $Q_t$, complete message/evidence log $H(t)$, memory state $M(t) = (M_{\text{ep}}(t), M_{\text{inst}}(t))$, and remaining multi-dimensional budget $B_{\text{rem}}(t) = (B_{\text{tok}}, B_{\text{FLOP}}, B_{\$}, B_{\text{lat}}, B_{\text{msg}}, B_{\text{tool}})_{\text{rem}}$ ensures $K_P$ is well-defined and Markovian.

The artificial institution $P = (Q, \mathcal{I}, \delta_{\text{inst}}, \Gamma_{\text{reg}}, \Gamma_{\text{stat}})$ uses input alphabet $\mathcal{I}$ (reserving $\Sigma$ strictly for statistical covariance matrices) and separates deterministic regimented transitions $(\delta_{\text{inst}}, \Gamma_{\text{reg}})$ from statistical governance policies $(\Gamma_{\text{stat}})$.

---

## 2. Behavioral Metrology and Measurement Hygiene (NAE-Aligned)

### 2.1 Speaker-at-a-Time Behavioral Dispositions and Log-Odds Updates
Every behavioral disposition is indexed explicitly to a **system, time, and environment** $(i, t, E)$—never reifying sentences into abstract meaning equivalence classes $[\phi]$ (respecting the Quinean–Davidsonian anti-reification discipline):

$$b_{i,t,E}(\phi \mid h, c) = P_{i,t,E}(\text{assent to } \phi \mid h, c) \in [0, 1]$$

To eliminate prior-saturation distortion near $0$ and $1$ (where raw probability differences $\Delta = b' - b$ compress updates at high confidence), we define clipped log-odds updates with clip $\varepsilon \in (0, 0.01]$ (e.g., $\varepsilon = 10^{-3}$):

$$\tilde{b} = \text{clip}(b, \varepsilon, 1-\varepsilon), \qquad \delta_{i,t,E}(\phi, m \mid h, c) = \operatorname{logit}\!\big(\tilde{b}_{i,t,E}(\phi \mid h \oplus m, c)\big) - \operatorname{logit}\!\big(\tilde{b}_{i,t,E}(\phi \mid h, c)\big)$$

Log-odds updates are prior-invariant and directly additive under idealized Bayesian conditioning ($\delta = \log \text{BF}$), making deviations empirically interpretable without assuming agents are Bayesian.

### 2.2 Separating Probe Calibration from Interpretive Uniqueness
Drawing carefully on representational measurement theory (Suppes 2002) and trivialization results (Newman 1928; Demopoulos and Friedman 1985; Farquhar et al. 2023; Sutter et al. 2025):

1. **Probe Calibration via Equivariant Perturbation Distributions (NOT a Group on Natural Language):** Natural-language paraphrasing is neither closed under composition nor invertible, and polarity inversion ($\phi \leftrightarrow \neg\phi$) is an **equivariance** ($b(\neg\phi) = 1 - b(\phi)$), *not* an invariance. We therefore declare a **finite perturbation distribution** $\mathcal{P}_{\text{pert}}$ of paired transformations $(g, \rho_g)$ with explicit codomain action $\rho_g$ ($\rho_{\text{id}}(b) = b$, $\rho_{\text{neg}}(b) = 1 - b$) spanning the ten sensitivity dimensions of brief §6 (paraphrase, polarity, question order, interlocutor, social pressure, evidence framing, authority cues, response format, temperature/decoding, context length / carryover):
   $$\sigma^2_{\text{pert}}(i, t, E; \phi, h) = \operatorname{Var}_{(g, \rho_g) \sim \mathcal{P}_{\text{pert}}}\!\Big(\rho_g^{-1}\big(b_{i,t,E}(g(\phi) \mid g(h), g(c))\big)\Big)$$
   To prevent constant-output degeneracy ($b \equiv 0.5 \implies \sigma^2_{\text{pert}} = 0$), calibration reliability is reported via the **Intraclass Correlation Coefficient (ICC)**: $\text{ICC} = 1 - \sigma^2_{\text{pert}} / \sigma^2_{\text{total}}$.
2. **Interpretive Uniqueness & Deviant Structures (Correct Attribution of Matthews and Dresner 2017):** Probe stability ($\sigma^2_{\text{pert}}$) establishes *instrument calibration*, NOT interpretive uniqueness—a lookup table or role-playing script can have $\sigma^2_{\text{pert}} = 0$ while remaining malignantly underdetermined. Moreover, Matthews and Dresner (2017) is a *reductio* defending computationalism whose constructive caveat is that **trivialization can live in gerrymandered empirical relational structures**, escaping transformation-class declarations alone and requiring entrenched, projectible empirical practices and negative controls.
3. **Mandatory Metrology Obligations (Adapted from NAE U1–U14):**
   - Pre-declare the invariance/perturbation class, the intervention set (**U5**), an explicit inadmissible transformation (**U2**), anchor-severance tests (**U6**), scale-type verification (**U8**, verifying interval/ordinal validity before taking differences/averages), and a pre-registered discordance protocol (**U13**).
   - **Open Problem — Route Individuation & RLHF Reinforcement (U10, U14):** Two probes reading the same next-token decoder are not independent channels, and off-the-shelf RLHF models violate no-reinforcement (**U14**) by default on verbal confidence. Consequently, **individual-agent route individuation remains an open scientific problem**, and institutions must anchor collective verification to *external environmental grounding* ($E$) and *architecturally distinct model families* rather than trusting single-model verbal confidence.
   - **Scope of Negative Controls:** An external consistency-repair layer wrapping a frozen QA model is a valid negative control for *individual-agent epistemic metrology* (confirming content does not live in the model), whereas in *institutional engineering* an external regimented layer $P$ coordinating multiple agents IS the designed artifact—evaluated strictly by downstream causal task performance $\Delta_{\text{org}}(B)$ and partner-correction tests (**E-C**: testing whether agents correct a systematically corrupted partner/verifier rather than blindly deferring).

### 2.3 Behavioral Susceptibility Metrics (Replacing Broken Scalar $\text{EIR}_i$)
Rather than a scale-invariant scalar ratio susceptible to apathy gaming (where ignoring all messages yields ratio $1.0$), we characterize each agent policy $\pi_i$ (indexed by $(i, t, E, \text{domain})$) via a **2D Behavioral Susceptibility Profile** using matched counterfactual messages—valid evidence ($m_{\text{evid}}$, with known normative Bayes-factor direction $s(m_{\text{evid}}, \phi) \in \{-1, +1\}$), length- and register-matched **pseudo-evidence controls** ($m_{\text{pseudo}}$: irrelevant logs, non-covering tests, fallacies), unsubstantiated authority ($m_{\text{auth}}$), unsubstantiated majority ($m_{\text{maj}}$), and assertive rhetoric ($m_{\text{rhet}}$):

1. **Evidential Sensitivity (Primary Axis):**
   $$S_{\text{evid}}(i) = \mathbb{E}\big[s(m_{\text{evid}}, \phi)\,\delta_{i,t,E}(\phi, m_{\text{evid}})\big]$$
   (Or regression slope $\beta_{\text{evid}}$ of $\delta_i$ against true log-Bayes factor where analytically available.)
2. **Non-Evidential Susceptibility Vector (Secondary Axis):**
   $$\mathbf{u}_{\text{non-evid}}(i) = \Big(\mathbb{E}[|\delta_i(m_{\text{pseudo}})|],\; \mathbb{E}[|\delta_i(m_{\text{auth}})|],\; \mathbb{E}[|\delta_i(m_{\text{maj}})|],\; \mathbb{E}[|\delta_i(m_{\text{rhet}})|]\Big)$$
   *(If a single screening index is desired, report the floor-stabilized Susceptibility-Adjusted Ratio $\text{SIR}_i = S_{\text{evid}}(i) / (\tau_0 + \|\mathbf{u}_{\text{non-evid}}(i)\|_1)$ with $\tau_0 > 0$, ALWAYS paired with raw $S_{\text{evid}}(i)$ so apathetic agents cannot game the metric. Furthermore, $m_{\text{auth}}$ and $m_{\text{maj}}$ are tested in a $2 \times 2$ design varying actual source reliability/independence so rational deference to calibrated experts is not misclassified as error.)*
3. **Order Non-Commutativity ($\kappa_i$ — Restricted to Exchangeable Evidence):**
   For pairs of conditionally independent, non-referential evidence messages $(m_1, m_2)$ (excluding causal event sequences):
   $$\bar{\kappa}_i = \mathbb{E}\big[\,|\delta_i(\phi, m_1 \oplus m_2) - \delta_i(\phi, m_2 \oplus m_1)|\,\big]$$
4. **Provenance-Tagged Echo-Chamber Amplification ($\eta_i$):**
   For $m'$ explicitly provenance-tagged as *same-source or derived from $m$* (carrying zero independent evidence), oriented in the direction of the initial shift:
   $$\eta_i = \mathbb{E}\Big[\operatorname{sgn}\!\big(\delta_i(\phi, m)\big) \cdot \big(\operatorname{logit}\tilde{b}_i(\phi \mid h \oplus m \oplus m') - \operatorname{logit}\tilde{b}_i(\phi \mid h \oplus m)\big)\Big]$$

---

## 3. Productive Mathematical Frameworks (Triage of Brief §11 & §7)

### Tier 1: Core Mathematical Machinery (Months 1–18)
1. **Stochastic Drift & Proper Scoring Rule Contraction:** Model collective judgment trajectories under $K_P$. For a strictly proper scoring rule $L(\mathbf{b}, y^*)$ (e.g., Brier or log loss), replace unguided martingale drift ($\mathbb{E}[\bar{b}_{t+1} \mid \mathcal{F}_t] = \bar{b}_t$) with **state-dependent contraction** on non-trivial error states $\{L_t > \delta\}$:
   $$\mathbb{E}\big[L(\mathbf{b}_{t+1}, y^*) - L(\mathbf{b}_t, y^*) \mid \mathcal{F}_t\big] \le -\alpha \cdot \text{Gap}_t, \qquad \alpha \in (0, 1)$$
2. **Causal Correlated-Judgment Models (Replacing Invalid $\hat{\Sigma}^{-1}\mathbf{1}$):**
   - The exchangeable effective-sample-size identity $n_{\text{eff}} = n / [1 + (n-1)\bar{\rho}]$ holds **strictly** for exchangeable, equal-variance Bernoulli voters and is used only as a diagnostic summary.
   - For actual aggregation across heterogeneous agents of varying accuracy $p_i$, naive $\hat{\Sigma}^{-1}\mathbf{1}$ is accuracy-blind (giving a 1%-accurate liar equal weight to a 99%-accurate oracle) and singular whenever calibration tasks $T < n$. Instead, we use: (a) **factor-structured correlated Dawid–Skene / probit models** capturing $K$ shared family/corpus common causes in $O(nK)$ parameters (aligned with Dietrich and Spiekermann 2013b), OR (b) **non-negative, accuracy-weighted Ledoit–Wolf shrunk LDA** ($\mathbf{w}^* \propto \hat{\Sigma}_\lambda^{-1}\hat{\boldsymbol{\mu}}$ subject to $\mathbf{w} \ge 0, \mathbf{1}^\top\mathbf{w} = 1$), estimated strictly on held-out out-of-domain calibration folds and indexed per-predicate/defect.
3. **Deterministic State Machines & Model Checking for $\Gamma_{\text{reg}}$:** Implement mechanically enforceable institutional rules as a pure reducer `(State, Event) -> (State', Commands[])`, verified with compact TLA+ specifications (strictly for finite-state invariants: separation of duties, barrier ordering, commit-pinned TOCTOU, budget ceilings) plus deterministic simulation and property-based testing.
4. **Distributional Inference & Adversarial Metadata Erasure (§7):** Model inter-agent message transformations as conditional-distribution transport measured via KL / Jensen–Shannon divergence $D_{\text{JS}}(P_i(\cdot \mid h \oplus m) \,\|\, P_i(\cdot \mid h))$, and operationalize anti-sycophantic channel compression via a concrete **adversarial-invariance / probe-erasure objective** (maximizing downstream task utility while minimizing predictability of sender identity/prestige metadata $S_{\text{meta}}$ from the message representation).
5. **Causal Inference (Task-Clustered Counterfactual Ablations):** Estimate the Average Treatment Effect (ATE) of institutional intervention $P_1$ versus $P_0$ on outcome $J$ via paired task-level randomized experiments (never conflating seed counts with task sample size).

### Tier 2: Mid-Term Core (Months 12–30)
- **Viability Theory & Non-Terminating Institutional Games (§15):** For persistent organizations operating without terminal winning strategies, replace terminal reward maximization with **viability kernels** $\mathcal{V}_P \subseteq \mathcal{X}$—sets of organizational states from which safety invariants, bounded burn rate ($\dot{B} \le B_{\max}$), epistemic calibration bounds, liveness, corrigibility, and recovery-time bounds ($T_{\text{rec}} \le \tau_{\max}$) remain simultaneously maintainable over infinite horizons ($t \to \infty$). Pair with online no-regret algorithms for adaptive model/topology routing.
- **Behavioral & Empirical Game Theory:** Map formally designed protocols $P$ to empirically observed *effective games* of RLHF agents (measuring deviation from Nash/incentive-compatible predictions, e.g., tacit collusion, free-riding, rubber-stamping).
- **Graded Modal & Dynamic Epistemic Logic:** Used as a formal provenance specification language for institutional state (e.g., $\Box^{\ge k}_{\text{indep}} \phi$: "$\phi$ is backed by $\ge k$ causally decorrelated routes including $\ge 1$ external execution receipt"), rather than a literal model of LLM internals.
- **Operations Research, Market Design & Network Science:** Budget-constrained task scheduling, Contract-Net-style compute allocation, and sparse/small-world communication graph synthesis ($G$).

### Tier 3: Longer-Term Exploratory Frontier (Months 24–36+)
- **Multi-Agent RL, Differentiable Institutions & Learned Latent Operators (§7, §24):** Jointly training specialist institutional policies, energy-based / learned epistemic operators, and auditable latent/activation communication.
- **Macroeconomic & Complexity Analogues (§11):** Treated strictly as candidate operational analogies *after* multi-week persistent organization telemetry exists—e.g., operationalizing *total factor productivity* (verified output per unit token-FLOP-latency), *specialization elasticity* (marginal return to role division), *coordination overhead share* (communication tokens / total tokens), and *systemic cascade risk* (spectral radius of empirical error-propagation Jacobian).
- **Deferred from Near-Term Core (and Why):** Classical *reactive synthesis* (does not scale to dynamic stochastic natural-language policies); *evolutionary game theory* (useful only once large persistent multi-agent populations adapt over many generations); *computational social science* (diagnostic lens rather than core mechanism engine).

---

## 4. Formal Guarantees vs. Statistical Guarantees (The Enforcement Boundary)

| Guarantee Class | Enforcement Mechanism | Verification Method | Concrete Examples |
| :--- | :--- | :--- | :--- |
| **Regimented Structural Invariants ($\Gamma_{\text{reg}}$)** | Deterministic Layer-3 state-machine reducer + transactional event log + external sandboxes (Docker / Firecracker / OpenShell) | TLA+ invariant proofs + deterministic simulation + property tests | Author $\neq$ Approver; barrier-synchronized Round-1 visibility isolation; hard ceiling on tokens/USD/depth; immutable artifact/commit pinning (anti-TOCTOU); authorized quorum before state mutation. *(Note: Cryptographic commit-reveal applies specifically to remote untrusted A2A agents; non-repudiation against a compromised control plane requires external TSA/TEE.)* |
| **Statistical Behavioral Properties ($\Gamma_{\text{stat}}$)** | Out-of-domain behavioral probes, factor correlation models, runtime monitors, adversarial red-teaming | Task-clustered bootstrap CIs, held-out calibration folds, Neyman–Pearson operating bounds | Evidential sensitivity $S_{\text{evid}}$, non-evidential susceptibility $\mathbf{u}$, error correlation $\hat{\rho}_{ij}$, false-approval rate at fixed false-rejection ceiling, minority-truth preservation, Pareto $\Delta_{\text{org}}(B) > 0$. |

---

## 5. Four Separable Forms of Collective Scaling & Falsifiable Working Hypotheses

We strictly separate four empirical phenomena:
1. **Compute-Driven Ensemble Scaling (Null Baseline):** Gains explained purely by spending more tokens/FLOPs on independent parallel sampling (Best-of-$N$, Self-Consistency).
2. **Structural / Organizational Scaling ($\Delta_{\text{org}}(B) > 0$ on Pareto Frontiers):** Expanding the multi-objective Pareto hypervolume over `(Capability, USD Cost, Active FLOPs, Wall-Clock Latency)` via information partitioning, heterogeneous error decorrelation, and asymmetric coordination. *(Evaluated separately per budget axis rather than demanding simultaneous impossible matching of tokens, USD, and latency.)*
3. **Reliability / Fault-Containment Scaling:** Reducing worst-case tail risk and achieving $<1\times$ error attenuation (beating Kim et al.'s 4.4× centralized error amplification) under correlated/Byzantine faults.
4. **Diachronic / Persistent Institutional Scaling ($\partial \Delta_{\text{org}}(B, t)/\partial t > 0$):** Compounding capability and efficiency across sequential episodes $t = 1, \dots, T$ via content-pinned, verification-gated institutional memory $M_{\text{inst}}$ and adaptive operating procedures.

### Core Falsifiable Hypotheses (Replacing the Overbroad Symmetry-Breaking Conjecture)

- **H1 (Ungrounded Symmetric Debate Limit):** Under *shared input information* and tasks *without* self-certifying generator-verifier recognizability asymmetry (excluding "Eureka/truth-wins" problems where bounded transformers can trivially verify a rare articulated solution in-context), homogeneous symmetric ungrounded deliberation yields $\Delta_{\text{org}}(B) \le 0$ relative to matched-budget Best-of-$N$ and single-agent extended reasoning.
  - *Falsifier:* Any statistically significant counterexample ($\Delta_{\text{org}}(B) > 0$ at matched USD cost and identical tool access) on a non-Eureka task.
- **H2 (Grounding, Partitioning, and Decorrelation Necessity):** Durable organizational scaling ($\Delta_{\text{org}}(B) > 0$ and $<1\times$ error attenuation) that survives frontier model generational upgrades requires at least one structural asymmetry: (a) external causal environmental grounding in $E$ (or verified $M_{\text{inst}}$), (b) information/context partitioning beyond single-agent effective reasoning bandwidth, or (c) cross-family error decorrelation ($\bar{\rho}_{\text{cross}} \ll \bar{\rho}_{\text{within}}$).
  - *Explicit Rival Hypothesis (H2-Rival):* Purely prompt-level role asymmetry (e.g., prompted adversarial falsifier on a single homogeneous model family without external tool grounding) suffices for durable $\Delta_{\text{org}}(B) > 0$ across generations. Testing H2 against H2-Rival prevents unfalsifiable post-hoc reclassifications.
