# Adversarial Red-Team Review Synthesis (Swarm Audit v1)

**Date:** 2026-12-02  
**Audit Panel:** 5 independent, blind adversarial reviewers (no shared conversation history with initial drafting):
1. `citation-auditor` — Primary-source bibliography, author/title/venue verification, empirical claim accuracy.
2. `math-epistemology` — Mathematical rigor, statistical power, and fidelity to `~/code/artificial_epistemology`.
3. `vc-skeptic` — Tier-1 deep-tech VC red-team of competitive landscape, wedge viability, and financing math.
4. `systems-architect` — Actual `src/` codebase fact-check and distributed-systems/security architecture audit.
5. `brief-compliance` — Line-by-line audit against `research/brief.md` (§§1–36), cross-file contradictions, and anti-hype discipline.

**Overall Audit Verdict:** **MAJOR REVISION REQUIRED BEFORE ANY EXTERNAL USE, EXPERIMENTATION, OR PITCHING.**  
The core scientific direction (hybrid formal institutional regimentation + statistical epistemic control over correlated neural agents) survived scrutiny—and was sharpened—but **v1 of Deliverables A–G contains severe bibliographic errors, broken mathematical definitions, false claims about Omnicog's codebase, security theater in the architecture, and a commercially fatal beachhead selection (PR code review)**.

---

## 1. Critical Defects (Must Fix Immediately)

### A. Citation & Empirical Claim Failures (`citation-auditor`)
1. **Cemri et al. (2025) — 4 Corrupted Author First Names + Outdated Status (`A:61,116`, `references.bib:76-82`, `G:16`):** Listed `Michael Z. Pan, Sicheng Yang, Bhargav Chopra, Rishikesh Tiwari`. Actual verified authors (`arXiv:2503.13657`): **Melissa Z. Pan, Shuyi Yang, Bhavya Chopra, Rishabh Tiwari**. Published at **NeurIPS 2025 (Datasets & Benchmarks Track, Spotlight)** (`[Peer-reviewed]`).
2. **Sutter et al. (2025) — Wrong First Author, Wrong Title, Missing from Bib (`A:51,98,149`, `G:20`):** Actual first author is **Denis Sutter** (not Tobias); exact title is *"The Non-Linear Representation Dilemma: Is Causal Abstraction Enough for Mechanistic Interpretability?"* (`arXiv:2507.08802`, **NeurIPS 2025 Spotlight**, `[Peer-reviewed]`).
3. **Matthews & Dresner (2017) — Wrong Title (`A:137`, `references.bib:266`):** Exact title is *"Measurement and Computational Skepticism"* (*Noûs* 51(4): 832–854), not *"Measurement and Computation"*.
4. **Malformed/Wrong arXiv ID (`A:67`):** *Breaking the Martingale Curse* is **`arXiv:2603.06801`** (Liu et al. 2026), not `arXiv:2603.0535`.
5. **xKV Miscategorization + Distorted Latent Savings (`A:86,100`, `G:22`):** *xKV* (`arXiv:2503.18893`) is single-model cross-layer KV compression, NOT multi-agent relay (replace with *KVCOMM* `arXiv:2510.12872`). *LatentMAS* (`arXiv:2511.20639`, ICML 2026 Spotlight) reports 70.8%–83.7% output token reduction; *Orthogonal Backfill* (`arXiv:2604.13349`) is 80%–90% prompt KV bandwidth compression; *CacheFuse* (`arXiv:2610.16165`) requires identical KV geometry.
6. **P-StaT & PERSIST Conflation (`A:80,98`):** *P-StaT* (Dies et al., `arXiv:2511.19166`, **Findings of EMNLP 2026**, not AAAI) found >50% retraction specifically on *unfamiliar synthetic statements*. *PERSIST* (Tosato et al., **AAAI-26**) measures *personality questionnaires* (BFI/SD3), not propositional truth flips.
7. **Kim et al. (`arXiv:2512.08296`) Venue Update + Omitted Caveat (`A:15,62,97`, `G:15`):** Published in ***Nature Machine Intelligence*** Vol. 8(7): 1157–1172 (July 2026) as *"Capable language models can outgrow the benefits of collaboration."* Critically omitted: **centralized coordination STILL amplifies errors by 4.4×** over single-agent baselines.
8. **Lamport, Shostak, & Pease (1982) Misattribution (`A:46`):** Studied *synchronous* rounds only; asynchronous impossibility is **Fischer, Lynch, & Paterson (1985, FLP)** and partial-synchrony BFT is **Dwork, Lynch, & Stockmeyer (1988)** / **Castro & Liskov (1999, PBFT)**.
9. **13+ Cited/Named Works Omitted from `references.bib` + Major Missing Prior Art:** Missing Du et al. (2024), Liang et al. (2024), Wang et al. (2023 Self-Consistency), Wang et al. (2025 Mixture-of-Agents), Khan et al. (2024 ICML Best Paper), Snell et al. (2025), Condorcet (1785), Arrow (1951), Hong & Page (2004), Woolley et al. (2010), Prelec (2004), Smith (1980 Contract Net), Sukhbaatar et al. (2016 CommNet), Das et al. (2019 TarMAC), Alchourrón, Gärdenfors, & Makinson (1985 AGM), and Bertalanič & Fortuna (2026, `arXiv:2605.00914`, source of the 32.3 pp oracle gap). Also update Zhang et al. G-Designer (ICML 2025 Spotlight), Fish et al. (ACM EC 2026), and Farquhar et al. (remains arXiv preprint).

---

### B. Mathematical, Statistical & NAE Fidelity Failures (`math-epistemology`)
1. **`EIR_i` Is Mathematically Broken and Trivially Gameable (`B:48-49`, `C:83`):** Undefined numerator $\Delta_i^{\text{truth}}$; conflates evidential direction (Bayes factor) with oracle truth $y^*$; raw probability scale distorts updates near 0 or 1; scale-invariant apathy trap ($\Delta_{\text{evid}} = +0.0001$, social shift $= 0 \implies \text{EIR} = 1.0$, beating $+0.60 / 0.05 = 0.923$!). **Fix:** Move to clipped **log-odds updates** $\delta_i(\phi, m)$ and report a **2D profile** (evidential sensitivity $S_{\text{evid}}$ + non-evidential susceptibility vector, plus floor-stabilized ratio only alongside $S_{\text{evid}}$).
2. **Direct Sign Bug & Non-Group Claim in $\sigma^2_{\text{pert}}$ (`B:38-40`):** Putting polarity inversion ($\phi \leftrightarrow \neg\phi$) inside an *invariance* set penalizes an ideal agent ($0.99$ vs $0.01 \implies \text{Var} = 0.2401$) while rewarding a coin-flipper ($0.5 \implies \text{Var} = 0$). Polarity inversion is an **equivariance** ($\rho_{\text{neg}}(b) = 1-b$), and "truth-preserving paraphrasing" is not a group on natural language. **Fix:** Replace with a finite declared perturbation distribution $\mathcal{P}_{\text{pert}}$ of equivariant pairs $(g, \rho_g)$ normalized via ICC.
3. **Inverse-Covariance Weighting $\hat{\Sigma}^{-1}\mathbf{1}$ Is Accuracy-Blind & Singular (`B:65`):** On Bernoulli votes, $\sigma_i^2 = p_i(1-p_i)$ gives a 1%-accurate liar the exact same weight as a 99%-accurate oracle; $\hat{\Sigma}$ is singular whenever calibration tasks $T < n$; and $n_{\text{eff}} = n/[1+(n-1)\bar{\rho}]$ dropped exchangeability caveats. **Fix:** Use a factor-structured correlated Dawid–Skene / probit model or non-negative accuracy-weighted shrunk LDA $\hat{\Sigma}_\lambda^{-1}\hat{\boldsymbol{\mu}}$ on held-out calibration folds, indexed per-defect.
4. **Three Direct NAE Contradictions (`B:36-43`, `C:26`):**
   - Misrepresented Matthews & Dresner (2017): it is a *reductio* defending computationalism, and its real lesson (`Program_Position_Current_State.md`) is that trivialization lives in **deviant empirical relational structures**, escaping $\mathcal{G}_{\text{adm}}$.
   - Conflated **probe calibration** ($\sigma^2_{\text{pert}}$ over prompt perturbations) with **interpretive uniqueness** ($\mathcal{G}_A$ over interpretations $\Phi_A$).
   - Reified equivalence class $[\phi]$ in `C:26` (explicitly forbidden by NAE `Memo_03`), omitted mandatory speaker-at-a-time indexing $(i, t, E)$, and treated **route individuation** as solved when NAE flags it as an open problem.
5. **Symmetry-Breaking Conjecture Flaws (`B:105-111`):** Improperly mashes inference-time Bayesian martingales together with training-time Lewis-game co-adaptation; false on Eureka/"truth-wins" tasks for bounded transformers; clause (c) ("role-asymmetric falsification in $P$") acts as an unfalsifiable escape hatch. **Fix:** Split into two narrow, falsifiable hypotheses (H1: Ungrounded Debate Limit; H2: Grounding & Decorrelation Necessity).
6. **Experimental Power Crisis & Gate Loopholes (`C:46,61-62,70-72,108-111`):**
   - Task sample size $M$ is omitted ($K=5$ seeds cannot reach $p < 0.05$ under permutation; 5 pp effect needs $M \approx 500$–$800$ tasks; 40% reduction from 5% false-approval baseline needs $M \approx 1,500$–$1,800$ buggy artifacts).
   - Simultaneous matching of $(B_{\text{tok}}, B_{\$}, B_{\text{lat}})$ is impossible; Exp 2 `V4` vs `V0` confounds tool access ($B_{\text{tool}}$); M12 false-approval gate has **no false-rejection ceiling** (rejecting everything trivially passes!).

---

### C. Venture & Competitive Strategy Deal-Killers (`vc-skeptic`)
1. **Recommended Beachhead (PR/AppSec Code Review) Is a \$5B+ Capitalized Bloodbath Omitted from Deliverable D:**
   - Verified 2025–2026 competitors completely omitted from `D §1`: **CodeRabbit** (\$1.5B val), **Greptile** (\$750M val, Oct 2026), **Qodo** (\$120M raised), **Cursor Bugbot + Graphite**, **Anthropic Claude Code Review** (already a managed multi-agent GitHub PR reviewer!), **GitHub Copilot Code Review & Autofix**, **OpenAI Codex Review**, **Aikido Security** (\$1B val), **Socket** (\$1B val), **Endor Labs** (\$188M raised), **Semgrep**, and **Snyk**.
   - Pricing delusion: a 100-dev org pays ~\$12k–\$36k/yr for CodeRabbit/Aikido, NOT \$120k–\$250k/yr + BYOK API burn (\$360k–\$1.2M/yr at scale) + multi-minute CI drag.
2. **Strategic Trap:** PR diff review is a single-episode stateless DevSecOps QA check (3–8× ARR multiples). It *traps* the company outside the Persistent Artificial Organization / Collective Scaling Series B narrative (§§2, 25, 36).
3. **Uninvestable Solo-Academic Seed Setup & Fantasy Scope/Budget (`F` vs. `C` & `E`):**
   - Raising \$6M at \$24M–\$30M post as a solo first-time academic without a CTO cofounder, with unresolved university IP and an active second venture, is an immediate IC pass.
   - 2026 loaded AI comp (\$215k–\$275k) is understated by \$400k–\$700k; 18-month scope crams 3 Series A companies into \$4.45M spendable cash; `Months -3 to 0` prep realistically takes 9–12+ months.
   - **Data-Flywheel Contradiction (`E:37` vs `F:115`):** ZDR / VPC / air-gapped CISOs prohibit cross-customer telemetry training; structural graph metadata cannot DPO/GRPO-train 7B–32B language-model falsifiers.
   - **Missing Platform Competitors & Updated Tax Law:** `D` omitted **AWS Bedrock AgentCore**, **Databricks Agent Bricks**, **Cloudflare Agents**, **Temporal/Restate**, AI SOC players (**Dropzone AI, Prophet Security, Simbian, Charlotte AI, AgentiX**), and **ISO 42001 / AIUC-1**. `F:37` cited pre-July 2025 QSBS law (under OBBBA enacted July 4, 2025: \$15M cap, \$75M gross asset limit, tiered 3/4/5-year holding periods).
4. **Recommended Venture Pivots (for Founder Decision):**
   - **Wedge Option A — Regulated High-Stakes Agentic Decision Assurance:** Financial Services Model Risk Management (SR 11-7 "Three Lines of Defense" / AML / Underwriting) & Pharma/Clinical Regulatory Verification — legally mandated independent validation, \$250k–\$1M+ ACV, multi-document longitudinal workflows that directly build toward Persistent Artificial Organizations.
   - **Wedge Option B — Dual-Use High-Consequence Systems & Intelligence Analytical Verification:** Leverages founder's national-security background for \$1.5M–\$3M non-dilutive SBIR/STTR/OTA R&D capital (preserving software IP via SBIR data rights) without early equity dilution.
   - **Financing Fix:** Clear IP + sign CTO cofounder $\to$ **\$2M–\$2.5M Pre-Seed** (12 mo, 4 FTEs, focused Phase 0–1 proof + 2 paid design partners) $\to$ **\$8M–\$12M Seed** (with VPC-local adaptation + proprietary synthetic adversarial corpora instead of customer trace egress).

---

### D. Codebase Fact-Check & Architectural Security Failures (`systems-architect`)
1. **Three Critical False Claims About Omnicog `src/` (`omnicog-testbed-gap-analysis.md`):**
   - **Coding swarms CANNOT run heterogeneous models today:** `engine.ts:276,417,432,936,974` hard-rejects `assignmentModels`, `laneModels`, and per-task providers whenever `run.repository` is set.
   - **Instrumenting `providers.ts` misses ALL coding-swarm & A2A traffic:** Containerized coding routes through `serveCodingRelay()` (`src/daemon/coding-container.ts:153-222`), native `codex` calls OpenAI directly, and A2A workers return plain text (`a2a-worker.ts:64-68`).
   - **Single-verifier fail-stop breaks panels:** `engine.ts:1473,1535-1542` pauses the entire run and **aborts all sibling tasks** on any single verifier returning `passed: false`. Also `taskLimit = 8` (not 64), Anthropic hardcodes `max_tokens: 4096` while others are unbounded, `Store` is O(N²) mutable JSON overwrite (not append-only), and we missed existing Docker verification hooks (`coding.ts:289-309`) and key-isolation relay (`coding-container.ts:153-222`).
2. **Four Critical Deliverable E Architecture Flaws:**
   - **Centralized "Cryptographic Blind-Commit" Is Security Theater (`E:12,23,61`, `F:127`):** Hashing stateless API outputs inside a single centralized kernel adds zero causal isolation over a visibility barrier and proves nothing if the kernel itself is untrusted. Rename to *Deterministic Barrier-Synchronized Visibility Isolation + Hash-Chained Event Log*; reserve commit-reveal for remote untrusted A2A agents (and TEE/RFC 3161 TSA for external non-repudiation).
   - **Evidence-Receipt Gating Is Trivially Test-Gamed (`E:24,63`):** `exitCode === 0` does not entail semantic correctness (`assert True`, skipped tests, edited CI configs). Fix via structured JUnit/SARIF/coverage parsing, oracle-integrity diff escalation, and executable **reproducer/exploit receipts** from Adversarial Falsifiers.
   - **LLM Style Sanitization Inside Deterministic Layer 3 (`E:32,63`):** Destroys determinism, creates a single-point prompt-injection choke point, and re-correlates $\hat{\rho}_{ij}$ via the sanitizer model's own bias. **Fix:** Delete LLM prose rewriting from Layer 3; enforce **strict typed claim schemas** + deterministic author/order stripping.
   - **Missing Distributed & Deployment Realities:** Missing PR force-push TOCTOU (commit pinning), crash-safe transactional budget enforcement, realistic tiered SLAs/availability math, `logprobs` unavailability on Anthropic & reasoning APIs, host `docker.sock` CISO veto, and single-cloud VPC vs. 3-family contradictions.

---

### E. Brief Compliance & Cross-File Contradictions (`brief-compliance`)
1. **`research/brief.md:4` falsely says "preserved verbatim"** while §§13–36 are compressed summaries.
2. **Cross-file contradictions:** Experiment numbering mismatches across 4 files; $\text{EIR}_i$ differs between `B` and `theory/`; headcount, compute, SOC 2, and v1.0 schedules conflict across `C`, `E`, and `F`; `D:54` contains fabricated ROI numbers (`47%`/`68%`); `D:51` slips into mentalism (`"how multiple AI agents think"`); `E:12` claims `"cryptographic proof of ... n_eff"` (conflating $\Gamma_{\text{reg}}$ and $\Gamma_{\text{stat}}$); `G §1` marks unverified preprints and uncited market claims as `"Primary-Source Verified"`.
3. **Brief omissions to address in v2:** §30 org-structure evolution (3 research divisions), §15 viability kernels & non-terminating games, §11 macroeconomics & remaining disciplines triage, §19 18-item infrastructure checklist, §9 empirically demonstrated vs. hypothesized 42 failure modes, §24 distributed world models / continual learning, and removing/archiving the 3 superseded working notes (`literature/`, `theory/`, `strategy/`) for single-source-of-truth hygiene.

---

## 2. Remediation Plan & Decisions Needed From Founder

### Immediate Objective Fixes (Ready to Execute Immediately — Zero Ambiguity)
1. **Restore verbatim §§13–36** in `research/brief.md` (or replace line 4's false note) and **archive/remove the 3 stale pre-deliverable working notes** (`literature/`, `theory/`, `strategy/`) after porting any unique material.
2. **Fix Deliverable A + `references.bib`** with all verified authors, titles, arXiv IDs, peer-review venues, caveats (Kim 4.4× centralized amplification, Anthropic unmatched-budget caveat, FLP/PBFT separation), missing prior art, and Chicago Author–Date / BibTeX hygiene.
3. **Fix Deliverable B + C** mathematically and methodologically: log-odds 2D susceptibility profile replacing broken `EIR_i`; equivariance-corrected $\sigma^2_{\text{pert}}$; factor-structured Dawid–Skene / shrunk non-negative LDA replacing $\hat{\Sigma}^{-1}\mathbf{1}$; exact NAE fidelity (Matthews & Dresner, calibration vs. uniqueness, no $[\phi]$ reification, speaker-at-a-time indexing); split H1/H2 replacing the Symmetry-Breaking Conjecture; task-clustered power calculations ($M$), tool-matched baselines, and Neyman–Pearson false-rejection ceilings on M12 gates; plus §9, §11, §15, §19, §24 coverage.
4. **Fix `omnicog-testbed-gap-analysis.md` & Deliverable E** with exact `src/` facts (coding heterogeneity blocker, `serveCodingRelay` + A2A telemetry hooks, verifier fail-stop refactor), removing security theater (centralized commit-reveal, LLM Layer-3 sanitizer), adding typed claim schemas, oracle-integrity gating, commit-pinned TOCTOU protection, and realistic VPC/tiered SLA math.

### Strategic Founder Decisions Needed Before Rewriting Deliverables D & F
1. **Commercial Beachhead Direction:**
   - **Option A:** Pivot to **Regulated High-Stakes Agentic Decision Assurance** (FinServ Model Risk / SR 11-7 / AML / Underwriting & Pharma Regulatory Verification).
   - **Option B:** Pivot to **Dual-Use High-Consequence Systems & Intelligence Analytical Verification** (leveraging non-dilutive SBIR/STTR/OTA R&D + commercial high-assurance software).
   - **Option C:** Keep **both A and B** as co-equal Pre-Seed customer-discovery hypotheses (explicitly rejecting generic PR code review).
2. **Financing Path:**
   - **Path 1 (Recommended by Red Team):** Clear university IP + recruit CTO $\to$ **\$2M–\$2.5M Pre-Seed** (12 mo, 4 FTEs, ruthlessly scoped Phase 0–1 proof + 2 paid design partners) $\to$ **\$8M–\$12M Seed**.
   - **Path 2:** Keep the **\$6M Seed** target, but explicitly extend pre-close prep to 9–12 months (cofounder + IP clearance + clean-room empirical proof first) and cut 18-month scope & update 2026 comp to realistic levels.
