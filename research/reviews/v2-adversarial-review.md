# Review #1: Adversarial Audit of v2 Deliverables

**Date:** 2026-12-02  
**Auditors:** Two independent fresh red-team agents (`v2-science-adversary`, `v2-strategy-adversary`) auditing the v2 rebuild of Deliverables A–G, `references.bib`, and `omnicog-testbed-gap-analysis.md`.

**Verdict:** v2 resolved the major v1 defects, **but introduced 4 bibliographic errors, 4 critical mathematical/identifiability bugs in Deliverable B, an infeasible Pre-Seed compute/FTE collision across C/E/F, and architectural/strategic gaps in the Capability-First Suite pivot**. Every finding below is concrete and actionable.

---

## PART I: Scientific, Mathematical & Bibliographic Audit (`v2-science-adversary`)

### Critical Defects
1. **Fabricated Titles, Wrong Author & Missing Coauthors Introduced in v2 (`A` & `references.bib`):**
   - `khare2026cachefuse` (`arXiv:2610.16165`): Verified exact title is *"Think Before You Speak: Enabling Training-Free Latent Communication Between Language Models"* (not *"CacheFuse: Closed-Form Linear KV-Cache Interpolation..."*).
   - `li2026orthogonal` (`arXiv:2604.13349`): Verified exact title is *"When Less Latent Leads to Better Relay: Information-Preserving Compression for Latent Multi-Agent LLM Collaboration"*; author is **Zhiyu An** (unhyphenated).
   - `ye2025kvcomm` (`arXiv:2510.12872`): Actual first author is **Hancheng Ye** (not Hanlin Ye); accepted at **NeurIPS 2025** (*Advances in Neural Information Processing Systems 38*, `[Peer-reviewed]`). Full 11 authors: *Hancheng Ye, Zhengqi Gao, Mingyuan Ma, Qinsi Wang, Yuzhe Fu, Ming-Yu Chung, Yueqian Lin, Zhijian Liu, Jianyi Zhang, Danyang Zhuo, and Yiran Chen*.
   - `liang2024encouraging`: `references.bib` dropped coauthor **Yan Wang** (present in `A`).
   - Expand `et al.` / `and others` in `karten2025economist` (*Seth Karten, Wenzhe Li, Zihan Ding, Samuel Kleiner, Yu Bai, Chi Jin*) and `tosato2026persist` (*Tommaso Tosato, Saskia Helbling, Yorguin-Jose Mantilla-Ramos, Mahmood Hegazy, Alberto Tosato, David John Lemay, Irina Rish, Guillaume Dumas*; add `arXiv:2508.04826`).
2. **Instrument-Construct Circularity & ICC Formula Bugs (`B:47-49`, `C:39`):**
   - Putting *social pressure*, *authority cues*, and *evidence framing* inside probe calibration $\mathcal{P}_{\text{pert}}$ while defining those exact manipulations as substantive susceptibility $\mathbf{u}_{\text{non-evid}}$ causes sycophantic LLMs to fail the `ICC(2,1) >= 0.80` calibration gate—making sycophancy unmeasurable!
   - $\sigma^2_{\text{pert}}$ was computed in probability space (contradicting logit scale), used undefined pointwise $\sigma^2_{\text{total}}$, and used a one-way `ICC(1,1)` formula instead of two-way absolute-agreement `ICC(2,1)`.
   - **Fix:** Restrict $\mathcal{P}_{\text{calib}}$ strictly to epistemically neutral form perturbations (paraphrase, polarity, option order, format, seed) and compute true two-way `ICC(2,1)` in **logit space**.
3. **Logit-Clipping Discretization Explosion & Cross-Model Temperature Confound (`B:38-42`, `C:36`):**
   - Setting $\varepsilon = 10^{-3}$ with $K = 16$–$32$ Monte Carlo samples causes a single sampling flip ($32/32 \to 31/32$) to jump $\operatorname{logit}(\tilde{b})$ by **$3.47$ logits**, swamping real evidence updates!
   - Cross-model logit sharpness differences ($3\times$ overconfident logits $\implies 3\times$ higher $S_{\text{evid}}$) confound `WH-02`.
   - **Fix:** Use Jeffreys smoothing $\tilde{b} = (k + 0.5)/(K + 1)$ (matched $\varepsilon \ge 1/(2K)$ across open/closed models), temperature-calibrate models on a held-out proper-scoring split *before* computing log-odds updates, and report $\Delta L_{\text{Brier/Log}}$ alongside $S_{\text{evid}}$.
4. **Correlated Aggregation Math & Identifiability Bugs (`B:81`):**
   - Non-negative simplex-constrained LDA requires solving the constrained QP $\max_{\mathbf{w} \ge 0, \mathbf{1}^\top\mathbf{w}=1} (\mathbf{w}^\top\hat{\boldsymbol{\mu}})^2 / \mathbf{w}^\top\hat{\Sigma}_\lambda\mathbf{w}$ (not projecting $\hat{\Sigma}_\lambda^{-1}\hat{\boldsymbol{\mu}}$), and pooling covariance across classes fails under 5% defect prevalence where $\rho_{ij \mid \text{bug}} \gg \rho_{ij \mid \text{clean}}$.
   - $K$-factor Dawid–Skene violates the Ledermann identifiability bound $(n-K)^2 \ge n+K$ for $n = 3$ panels ($K \ge 2$ unidentifiable, $K = 1$ zero df).
   - Cannot simultaneously estimate parameters on "held-out OOD folds" and "index per-unseen-defect."
   - **Fix:** Use class-conditional models / 1-factor probit only when $n \ge 4$–$5$ (for $n = 3$, use regularized log-linear / supervised logistic stacking on held-out folds), solve the proper QP, and apply domain-level OOD priors.
5. **Pre-Seed Compute & Labor Math Blowup (`C`, `F`):**
   - Certifying $\text{FRR} \le 5\%$ in `Exp 2` requires **$M_{\text{clean}} \ge 1,000$–$1,500$ clean artifacts** alongside $M_{\text{bug}} \ge 1,500$, doubling `Exp 2` to 2,500–3,000 artifacts (90k–108k runs at $K = 3$).
   - Total Pre-Seed compute for full stated power is **$250k–$500k+** (vs. $240k in `F`), and total engineering/research/GTM labor is **60–78 person-months** crammed into 4 FTEs (~36–40 effective tech PM).
   - **Fix:** Merge `Exp 1` & `Exp 2` into ONE shared grounded benchmark ($M = 1,000$–$1,200$ defect + $800$ clean, **$K = 1$ paired task-level bootstrap** since $M$ dominates SE), cap Pre-Seed `Exp 3` at $N \le 16$, target **1 flagship paper** in Pre-Seed, and unify science + product on ONE codebase.

### Major Scientific Defects
- **Empirical claim nuances (`A`, `G`):** `khan2024debating` is **+28 percentage points** (Debate vs. blind baseline on QuALITY, not +28% relative from persuasiveness alone); `snell2025scaling` 14× advantage holds on easy-to-intermediate problems with non-trivial base success; `li2026orthogonal` achieves **4.7× (~79%)** bandwidth reduction via 80%–90% prompt KV eviction; note `he2026minority` showed LLM-as-a-Judge fails (negative net gain), motivating LightGBM trace classifiers (81.2% precision).
- **Metric & theory edge cases (`B`, `C`):** Switch $\mathbf{u}_{\text{non-evid}}$ to signed directional compliance minus $m_{\text{pseudo}}$; add signed recency index to $\bar{\kappa}_i$ and interior-state conditioning ($\tilde{b} \in [0.1, 0.9]$) to $\eta_i$; define $\text{Gap}_t$ explicitly in proper-scoring contraction; split deterministic hard-invariant viability ($\Gamma_{\text{reg}}$) from stochastic $(p, T)$-viability ($\Gamma_{\text{stat}}$) since infinite-horizon stochastic viability kernels are almost surely empty; add operational non-Eureka threshold to H1 and explicit Next-Gen Null to H2; replace 2-point "generational slope" with $\ge 3$ capability points and add a stratified real-world post-cutoff defect validation subset ($\ge 150$–$200$ real bugs/analytical failures) to prevent synthetic-mutation overfitting.

---

## PART II: Strategy, Product & Architecture Red-Team (`v2-strategy-adversary`)

### Critical Defects
1. **Horizontal Platform Sprawl & Pre-Seed Product Hollow-Out (`D`, `E`, `F`):**
   - Pitching a 4-pillar horizontal suite across 3 unrelated industries (Pharma R&D, Legacy Repo Engineering, FinServ/Defense) while deferring `M_inst`, `ORG-COMP`, and specialist models to Seed leaves Pre-Seed Suite v0.5 looking like a stateless LangGraph prompt wrapper.
   - The "ECC/Raft inside CockroachDB" analogy breaks commercially unless paired with an indisputable concrete workflow (CockroachDB sells drop-in SQL, not a "distributed systems suite").
2. **Impossible 12-Month Pre-Seed Scope Collision:** Picking a vertical at Month 4 + 3–6 mo enterprise InfoSec/MSA/VPC onboarding makes completing 2 paid 90-day enterprise pilots by Month 12 physically impossible alongside `Exp 0–3`, 1–2 papers, TLA+, PostgreSQL rewrite, and Seed fundraising.
3. **Underestimated Incumbents Across All 3 Candidate Workloads (`D §4`):**
   - *Workload 1 (R&D):* **FutureHouse / Edison Scientific** ($70M seed / ~$250M val, *Kosmos*), **Sakana AI** (*AI Scientist-v2*, *Nature* March 2026), **Hebbia Matrix** ($130M B / ~$700M val), Claude Research / OpenAI Deep Research / Perplexity Enterprise.
   - *Workload 2 (Repo-Scale SWE):* **Cognition/Devin** (+ Windsurf), **Claude Code Agent Teams**, **OpenAI Codex Cloud**, **Poolside**, **Factory** — a $50B+ category where multi-week migrations are already the flagship enterprise wedge.
   - *Workload 3 (Strategic/Defense):* **Palantir AIP/Maven** + **Anduril Lattice**, **Scale Donovan/Thunderforge** (18–36 mo IL5/ATO; FinServ CROs won't sign a 4-person Pre-Seed without SOC 2 Type II).

### Major Architectural Defects in Deliverable E v2
1. **Typed Schemas (`DisclosedPeerView`) vs. Non-Code Nuance:** Rigid schemas fit code/verification but cause lossy compression on nuanced scientific/strategic arguments—while allowing free-text prose inside JSON fields re-imports persuasion and indirect prompt injection.
2. **Content-Hash-Pinned `M_inst` Fails Outside Git:** Bit-level `artifactHash` detects file edits, NOT epistemic invalidation (Paper B retracting Paper A never changes Paper A's PDF hash!). Non-code persistent memory requires **epistemic contradiction/supersession edges**, not just file hashes + arbitrary TTL.
3. **VPC-Local Calibration Cold-Start & Model-Churn Paradox:** An enterprise VPC running 10–30 large projects/year never accumulates $M = 500$ labeled ground-truth outcomes before model snapshots rotate, invalidating $\hat{\rho}_{ij}$. **Fix:** Ship pre-calibrated baseline correlation priors from our public/synthetic suite updated via Bayesian shrinkage.
4. **Multi-Cloud ZDR Friction & Open-Weight Supply-Chain Bans:** Routing across Bedrock + Azure + Vertex triples enterprise procurement friction; air-gapped US Defense/strict FinServ prohibit Chinese-origin weights (`Qwen`, `DeepSeek`), narrowing sovereign open-weight ensembles to Western lineages (`Llama`, `Gemma`, `Mistral`, `Nemotron`).
5. **Three-Codebase / Language-Churn & Premature TLA+:** Kill the Phase 0 CLI vs. Omnicog vs. Month-5 Go/Postgres/TLA+ split; unify on ONE language/kernel and defer TLA+/Postgres until proof is established. *(Minor: remove unsubstantiated "500 agents" marketing copy, clarify `UQ-04` founder role before fundraising, realistic 30%–50% early VPC/FDE gross margins.)*
