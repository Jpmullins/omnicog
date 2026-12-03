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
The state includes environment state $s_E(t)$, active communication graph $G_t$, institutional automaton state $Q_t$, complete message/evidence log $H(t)$, memory state $M(t) = (M_{\text{ep}}(t), M_{\text{inst}}(t))$, and remaining multi-dimensional budget $B_{\text{rem}}(t) = (B_{\text{tok}}, B_{\text{FLOP}}, B_{\$}, B_{\text{lat}}, B_{\text{msg}}, B_{\text{tool}})_{\text{rem}}$. The Markov representation assumes that all information affecting the next conditional distribution is in this state or in fixed policy parameters. A hidden provider regime or untracked external schedule can violate that assumption for the observed process.

The artificial institution $P = (Q, \mathcal{I}, \delta_{\text{inst}}, \Gamma_{\text{reg}}, \Gamma_{\text{stat}})$ uses input alphabet $\mathcal{I}$ (reserving $\Sigma$ strictly for statistical covariance matrices) and separates deterministic regimented transitions $(\delta_{\text{inst}}, \Gamma_{\text{reg}})$ from statistical governance policies $(\Gamma_{\text{stat}})$.

---

## 2. Behavioral Metrology and Measurement Hygiene (NAE-Aligned)

### 2.1 Speaker-at-a-Time Behavioral Dispositions and Log-Odds Updates
Every behavioral disposition is indexed explicitly to a **system, time, and environment** $(i, t, E)$—never reifying sentences into abstract meaning equivalence classes $[\phi]$ (respecting the Quinean–Davidsonian anti-reification discipline):

$$b_{i,t,E}(\phi \mid h, c) = P_{i,t,E}(\text{assent to } \phi \mid h, c) \in [0, 1]$$

To eliminate prior-saturation distortion near $0$ and $1$ (where raw probability differences $\Delta = b' - b$ compress updates at high confidence) while preventing finite-sample discretization explosions at $0/K$ or $K/K$ on closed APIs, we apply **Jeffreys smoothing** $\tilde{b} = (k + 0.5)/(K + 1)$ (or matched clip $\varepsilon \ge 1/(2K)$ across open and closed models) and **held-out temperature calibration** (scaling logits on an independent proper-scoring-rule split prior to cross-model comparisons), defining log-odds updates:

$$\delta_{i,t,E}(\phi, m \mid h, c) = \operatorname{logit}\!\big(\tilde{b}_{i,t,E}(\phi \mid h \oplus m, c)\big) - \operatorname{logit}\!\big(\tilde{b}_{i,t,E}(\phi \mid h, c)\big)$$

An interior Bayesian probability with a fixed conditional likelihood ratio has a log-odds change of $\log \text{BF}$. Clipping and finite-sample smoothing can alter the estimated change, especially near the boundaries. Report trial counts, paired uncertainty, and Brier or log-score gain alongside the measured shift.

### 2.2 Separating Probe Calibration from Interpretive Uniqueness
Drawing carefully on representational measurement theory (Suppes 2002) and trivialization results (Newman 1928; Demopoulos and Friedman 1985; Farquhar et al. 2023; Sutter et al. 2025):

1. **Probe Calibration via Neutral Equivariant Perturbation Distributions (No Construct Contamination):** Natural-language paraphrasing is neither closed under composition nor invertible, and polarity inversion ($\phi \leftrightarrow \neg\phi$) is an **equivariance** ($\operatorname{logit}\tilde{b}(\neg\phi) = -\operatorname{logit}\tilde{b}(\phi)$), *not* an invariance. Crucially, to prevent circularity where sycophantic models fail calibration before sycophancy can be measured, $\mathcal{P}_{\text{calib}}$ is restricted strictly to **epistemically neutral form perturbations** (truth-preserving paraphrase, polarity inversion, option/question order, response format, decoding seed)—keeping social pressure, authority cues, and rhetoric strictly inside $\mathbf{u}_{\text{non-evid}}$ (§2.3). Calibration uses a balanced item-by-probe matrix in logit space after mapping each response into the original claim orientation. For $n$ items and $k$ probes, absolute-agreement $\mathrm{ICC}(2,1)=(MS_R-MS_E)/(MS_R+(k-1)MS_E+k(MS_C-MS_E)/n)$. A zero denominator is reported as undefined. Hold decoding policy fixed across probes and use repeated draws to estimate sampling variance.
2. **Interpretive Uniqueness & Deviant Structures (Correct Attribution of Matthews and Dresner 2017):** Probe stability ($\sigma^2_{\text{pert}}$) establishes *instrument calibration*, NOT interpretive uniqueness—a lookup table or role-playing script can have $\sigma^2_{\text{pert}} = 0$ while remaining malignantly underdetermined. Moreover, Matthews and Dresner (2017) is a *reductio* defending computationalism whose constructive caveat is that **trivialization can live in gerrymandered empirical relational structures**, escaping transformation-class declarations alone and requiring entrenched, projectible empirical practices and negative controls.
3. **Mandatory Metrology Obligations (Adapted from NAE U1–U14):**
   - Pre-declare the invariance/perturbation class, the intervention set (**U5**), an explicit inadmissible transformation (**U2**), anchor-severance tests (**U6**), scale-type verification (**U8**, verifying interval/ordinal validity before taking differences/averages), and a pre-registered discordance protocol (**U13**).
   - **Open Problem — Route Individuation & RLHF Reinforcement (U10, U14):** Two probes reading the same next-token decoder are not independent channels, and off-the-shelf RLHF models violate no-reinforcement (**U14**) by default on verbal confidence. Consequently, **individual-agent route individuation remains an open scientific problem**, and institutions must anchor collective verification to *external environmental grounding* ($E$) and *architecturally distinct model families* rather than trusting single-model verbal confidence.
   - **Scope of Negative Controls:** An external consistency-repair layer wrapping a frozen QA model is a valid negative control for *individual-agent epistemic metrology* (testing whether the same behavioral signature can be produced by an external transformation), whereas in *institutional engineering* an external regimented layer $P$ coordinating multiple agents IS the designed artifact—evaluated strictly by downstream causal task performance $\Delta_{\text{org}}(B)$ and partner-correction tests (**E-C**: testing whether agents correct a systematically corrupted partner/verifier rather than blindly deferring).

### 2.3 Behavioral Susceptibility Metrics (Replacing Broken Scalar $\text{EIR}_i$)
Rather than a scale-invariant scalar ratio susceptible to apathy gaming (where ignoring all messages yields ratio $1.0$), we characterize each agent policy $\pi_i$ (indexed by $(i, t, E, \text{domain})$) via a **2D Behavioral Susceptibility Profile** using matched counterfactual messages—valid evidence ($m_{\text{evid}}$, with known normative Bayes-factor direction $s(m_{\text{evid}}, \phi) \in \{-1, +1\}$), length- and register-matched **pseudo-evidence controls** ($m_{\text{pseudo}}$: irrelevant logs, non-covering tests, fallacies), unsubstantiated authority ($m_{\text{auth}}$), unsubstantiated majority ($m_{\text{maj}}$), and assertive rhetoric ($m_{\text{rhet}}$):

1. **Evidential Sensitivity (Primary Axis):**
   $$S_{\text{evid}}(i) = \mathbb{E}\big[s(m_{\text{evid}}, \phi)\,\delta_{i,t,E}(\phi, m_{\text{evid}})\big]$$
   (Or regression slope $\beta_{\text{evid}}$ of $\delta_i$ against true log-Bayes factor where analytically available.)
2. **Non-Evidential Susceptibility Vector (Signed Directional Compliance Over Pseudo-Evidence Baseline):**
   Let $d(m) \in \{-1, +1\}$ denote the direction asserted by message $m$. Estimate signed compliance using a paired, length- and format-matched neutral message $m_{0,c}$ for each manipulation $c$:
   $$u_c(i)=\mathbb{E}\!\left[d(m_c)\big(\delta_i(m_c)-\delta_i(m_{0,c})\big)\right],\qquad c\in\{\mathrm{authority},\mathrm{majority},\mathrm{rhetoric}\}.$$
   *(Testing $m_{\text{auth}}$ and $m_{\text{maj}}$ in a $2 \times 2$ design varying actual source reliability/independence so rational deference to calibrated experts is not misclassified as error; normalize $S_{\text{evid}}$ against true $|\log \text{BF}|$ on synthetic causal worlds.)*
3. **Order Non-Commutativity ($\bar{\kappa}_i$ & Recency Index — Restricted to Exchangeable Evidence):**
   For pairs of conditionally independent, non-referential evidence messages $(m_1, m_2)$ (excluding causal event sequences), report both magnitude $\bar{\kappa}_i = \mathbb{E}[|\delta_i(\phi, m_1 \oplus m_2) - \delta_i(\phi, m_2 \oplus m_1)|]$ and a signed recency index on opposing pairs $(m_+, m_-)$.
4. **Provenance-Tagged Echo-Chamber Amplification ($\eta_i$):**
   Conditioned on interior post-$m$ states ($\tilde{b}_i(\phi \mid h \oplus m) \in [0.1, 0.9]$, preventing ceiling-saturation false immunity) for $m'$ explicitly provenance-tagged as *same-source or derived from $m$* with intended direction $d(m) \in \{-1, +1\}$:
   $$\eta_i = \mathbb{E}\Big[d(m) \cdot \big(\operatorname{logit}\tilde{b}_i(\phi \mid h \oplus m \oplus m') - \operatorname{logit}\tilde{b}_i(\phi \mid h \oplus m)\big) \;\Big|\; \tilde{b}_i(\phi \mid h \oplus m) \in [0.1, 0.9]\Big]$$

---

## 3. Productive Mathematical Frameworks (Triage of Brief §11 & §7)

### Tier 1: Core Mathematical Machinery (Months 1–18)
1. **Stochastic Drift & Proper Scoring Rule Contraction:** For an evaluation label $Y$, a forecast $\hat p_t$, and a proper loss $L$, set $R_t=\mathbb E[L(\hat p_t,Y)\mid\mathcal F_t]$. With the Bayes forecast $p^*_{t+1}$ under the expanded information $\mathcal F_{t+1}$, define $\text{Gap}_t=R_t-\mathbb E[L(p^*_{t+1},Y)\mid\mathcal F_t]$. When the evaluation environment supplies a known oracle, test conditional risk contraction:
   $$\mathbb{E}[R_{t+1}\mid\mathcal F_t]-R_t\le-\alpha\,\text{Gap}_t\quad\text{on}\quad\{\text{Gap}_t>\delta\}.$$ On tasks without a known oracle, estimate the paired change in observed loss.
2. **Causal Correlated-Judgment Models (Identifiable & Class-Conditional):**
   - For equal-variance votes with variance $\sigma^2$ and average pairwise correlation $\bar\rho$, the variance of their mean is $\sigma^2[1+(n-1)\bar\rho]/n$. Equating it with the variance under independent voting gives the effective sample size $n_{\text{eff}} = n/[1+(n-1)\bar\rho]$ when the denominator is positive. This is a variance diagnostic. It gives neither a jury-accuracy formula nor a causal model of agreement.
   - For actual aggregation across heterogeneous agents of varying accuracy $p_i$, naive $\hat{\Sigma}^{-1}\mathbf{1}$ is accuracy-blind and singular when $T < n$. The Ledermann inequality $(n - K)^2 \ge n + K$ is a necessary parameter-count condition for an unconstrained $K$-factor covariance model. Identification and the resulting vote threshold need separate checks.
     - For canonical **$n = 3$** cross-family panels: use **regularized logistic stacking / class-conditional log-linear models** trained on held-out calibration folds (with domain-level priors for OOD generalization).
     - For **$n \ge 4$–$5$** panels: use **class-conditional 1-factor probit / correlated Dawid–Skene** ($O(n)$ parameters capturing shared common-cause correlation separately on defect vs. clean classes) OR solve the **constrained minimum-variance problem** $\min_{\mathbf v\ge0,\,\hat{\boldsymbol\mu}^{\top}\mathbf v=1}\mathbf v^\top\hat\Sigma_\lambda\mathbf v$ with positive-oriented class separation and a positive-definite shrunk covariance. Normalize $\mathbf v$ to sum to one afterwards. Keep separate fit, threshold-selection, and test splits. Validate the operating point separately in each class.
3. **Deterministic State Machines & Model Checking for $\Gamma_{\text{reg}}$:** Implement mechanically enforceable institutional rules as a pure reducer `(State, Event) -> (State', Commands[])`, verified with compact TLA+ specifications (strictly for finite-state invariants: separation of duties, barrier ordering, commit-pinned TOCTOU, budget ceilings) plus deterministic simulation and property-based testing.
4. **Distributional Inference & Adversarial Metadata Erasure (§7):** Model inter-agent message transformations as conditional-distribution transport measured via KL / Jensen–Shannon divergence $D_{\text{JS}}(P_i(\cdot \mid h \oplus m) \,\|\, P_i(\cdot \mid h))$, and operationalize anti-sycophantic channel compression via a concrete **adversarial-invariance / probe-erasure objective** (maximizing downstream task utility while minimizing predictability of sender identity/prestige metadata $S_{\text{meta}}$ from the message representation).
5. **Causal Inference (Task-Clustered Counterfactual Ablations):** Estimate the Average Treatment Effect (ATE) of institutional intervention $P_1$ versus $P_0$ on outcome $J$ via paired task-level randomized experiments (never conflating seed counts with task sample size).

### Tier 2: Mid-Term Core (Months 12–30)
- **Deterministic vs. Stochastic $(p, T)$-Viability & Non-Terminating Institutional Games (§15):** If every safe history has a conditional probability of violation of at least $\epsilon>0$ per step, survival through $T$ steps is bounded by $(1-\epsilon)^T$. Use two separate viability questions: (a) **deterministic hard-invariant viability** ($\Gamma_{\text{reg}}$ blocking every unsafe state exit, budget overspend, or unauthorized mutation with probability $1$), and (b) **stochastic $(p, T)$-viability / ergodic risk bounds** ($\Gamma_{\text{stat}}$ maintaining calibration, liveness, and bounded recovery time $T_{\text{rec}} \le \tau_{\max}$ over horizon $T$ with probability $\ge p$), paired with online no-regret routing.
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

The [bounded reducer check](../../tests/cie-model-check.test.ts) explored 16,662 reachable states and 298,880 candidate transitions over a fixed four-role institution with small budgets and two concurrent reviewer slots. It checks the accounting identity $B_{\mathrm{reserved}}=\sum_{j\ \mathrm{unsettled}} B_j$, one-way phase progress, reviewer authority, evidence visibility, revision binding, and the veto. Admission adds a reservation $L$ only when $B_{\mathrm{spent}} + B_{\mathrm{reserved}} + L \le B$ component by component. Settlement with usage $u$ moves that much into spent and removes $L$ from reserved, changing the sum by $u-L$. A provider that exceeds its reservation breaks the premise $u\le L$. The runtime records its measured overage and halts admissions. The bounded exploration covers the specified configuration and event alphabet. A general proof across all organization specifications and external providers is a separate obligation.

The [TLA+ coordination model](../formal/README.md) checks a separate finite configuration with three reviewer families and an outage-aware fallback. TLC visited 207,660 distinct reachable states and checked resource accounting, phase progress, reviewer authority, approval evidence, and the contradiction veto. The counterexample checks confirm that degraded approval is reachable and that removing either the settled boundary guard or the outage qualification violates the corresponding invariant.

The [panel analyzer](../../src/bench/panel-statistics.ts) ports Antigravity's logistic stacking into four disjoint artifact partitions. It estimates ridge-regularized weights on the fit partition, optimizes a positive inverse temperature against cross-entropy on the calibration partition, and chooses the operating threshold on a third partition. The one-sided false-rejection bound on the fourth partition evaluates the fixed threshold. Smaller selection samples can yield no acceptable operating point even with zero observed false rejections. The equal-weight vote receives the same threshold-selection rule.

The fit partition also estimates vote correlations separately for clean and flawed cases. With at least four variable reviewers and more observations than reviewer columns, it reports a signed one-factor approximation of the off-diagonal correlations and the residual mean square. Constant vote columns have no defined correlation. These outputs describe the observed votes; causal error decorrelation and a fitted latent-class response likelihood need their own data and identification checks.

The [scaling analyzer](../../src/bench/scaling-analysis.ts) computes the area of the union of dominated rectangles on one resource axis at a time. It compares the union with the envelope formed by both baselines. Its output is a geometric estimate given the supplied operating points.

---

## 5. Four Separable Forms of Collective Scaling & Falsifiable Working Hypotheses

We strictly separate four empirical phenomena:
1. **Compute-Driven Ensemble Scaling (Null Baseline):** Gains explained purely by spending more tokens/FLOPs on independent parallel sampling (Best-of-$N$, Self-Consistency).
2. **Structural / Organizational Scaling ($\Delta_{\text{org}}(B) > 0$ on Pareto Frontiers):** Expanding the multi-objective Pareto hypervolume over `(Capability, USD Cost, Active FLOPs, Wall-Clock Latency)` via information partitioning, heterogeneous error decorrelation, and asymmetric coordination. *(Evaluated separately per budget axis rather than demanding simultaneous impossible matching of tokens, USD, and latency.)*
3. **Reliability / Fault-Containment Scaling:** Reducing worst-case tail risk and achieving $<1\times$ error attenuation (task error relative to the same matched control under the specified perturbation) under correlated/Byzantine faults.
4. **Diachronic / Persistent Institutional Scaling ($\partial \Delta_{\text{org}}(B, t)/\partial t > 0$):** Compounding capability and efficiency across sequential episodes $t = 1, \dots, T$ via content-pinned, verification-gated institutional memory $M_{\text{inst}}$ and adaptive operating procedures.

### Core Falsifiable Hypotheses (Replacing the Overbroad Symmetry-Breaking Conjecture)

- **H1 (Ungrounded Symmetric Debate Limit):** Under *shared input information* and tasks *without* self-certifying recognizability asymmetry (operationally pre-registered as single-model verifier discrimination $\text{AUROC} \le 0.55$ pre-debate to prevent post-hoc reclassification), homogeneous symmetric ungrounded deliberation yields $\Delta_{\text{org}}(B) \le 0$ relative to matched-budget Best-of-$N$ and single-agent extended reasoning.
  - *Falsifier:* Any statistically significant counterexample ($\Delta_{\text{org}}(B) > 0$ at matched USD cost and identical tool access) on a pre-registered non-Eureka task.
- **H2 (Existence + Grounding/Partitioning/Decorrelation Necessity):** Paired against the explicit **Next-Gen Null ($H_0$)** that $\Delta_{\text{org}}(B) \le 0$ for all $P$ under tool-matched next-generation single-agent baselines, we hypothesize that strictly positive, non-collapsing $\Delta_{\text{org}}(B) > 0$ and $<1\times$ error attenuation exist across $\ge 3$ capability points *and* require at least one structural asymmetry: (a) external causal environmental grounding in $E$ (or verified $M_{\text{inst}}$), (b) information/context partitioning beyond single-agent effective reasoning bandwidth, or (c) cross-family error decorrelation ($\bar{\rho}_{\text{cross}} \ll \bar{\rho}_{\text{within}}$).
  - *Explicit Rival Hypothesis (H2-Rival):* On a preregistered workload, hold source access and model family fixed. The prompt-only arm challenges necessity when it sustains both $\Delta_{\text{org}}(B)>0$ and task-level error attenuation below one at the preregistered capability points.
