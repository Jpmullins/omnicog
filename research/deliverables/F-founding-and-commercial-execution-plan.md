# Deliverable F: Founding and Commercial Execution Plan (v2 — Post-Audit Revised)

This plan provides step-by-step operational guidance for a **first-time venture founder transitioning from university-affiliated research** (§31) to build a **Capability-First Collective Intelligence Suite & Persistent Artificial Organization company** (Deliverables D & E), calibrated to verified 2026 venture market realities.

---

## 1. Step 0 (Pre-Incorporation): University IP, Dual-Venture Exit & Clean-Room Protocol

**Execute BEFORE incorporating, taking outside money, or writing commercial code.** Allow **6–12 months** (not 90 days) for university TTO review, cofounder recruitment, and clean-room prep if still employed at a university.

1. **Audit Employment, Sponsored Research & Grant Obligations:** Pull written copies of your university's *Patent & Copyright Policy*, *Outside Employment Policy*, *COI Policy*, and *all active grant contracts* (especially DoD/NSF/Bayh-Dole clauses).
2. **Retain Startup Counsel + TTO Fallback Tree:** Engage venture startup counsel (e.g., Wilson Sonsini, Cooley, Gunderson, Fenwick, or Orrick — deferred-fee seed incorporation packages) to review your IP position before formation.
   - *Clean-Room Path (Preferred):* Obtain written university confirmation that new company IP built strictly off-hours / post-departure on personal hardware is unencumbered.
   - *TTO Licensing Fallback (Only if university asserts background IP):* Negotiate a standard exclusive option/license (typically 1%–3% non-dilutive-to-early-cap equity or modest milestone royalties) *before* investor diligence—never try to hide university overlap.
3. **Strict Clean-Room Operational Boundary & PIIA Hygiene:**
   - Zero use of university laptops, GPUs, cloud credits, email, or paid time.
   - Verify clean ownership/license status of Omnicog and `~/code/artificial_epistemology` with counsel before importing any code or unpublished assets; published papers remain usable public scientific prior art.
   - Require every early collaborator, advisor, and contractor to sign a Proprietary Information and Inventions Agreement (PIIA) before touching company repos.
4. **Formal Separation From the Confidential-Computing Venture (§31):**
   - Simply "keeping entities separate" is insufficient for institutional VCs (fiduciary / corporate-opportunity conflict). Before raising institutional capital, step down from all operational and board roles in the second venture (retaining at most passive equity, zero weekly hours, fully disclosed in writing to investors).
5. **Full-Time Commitment:** Institutional lead VCs require full-time commitment (resignation or formal unpaid leave of absence) at closing.

---

## 2. Cofounder Strategy, Equity, Governance & Updated 2026 Tax Rules

### Founding Team Architecture (2–3 Cofounders)
- **Founder Role Decision (`UQ-04`):** Decide candidly before recruiting whether you will be **Founder & CEO** (committing 65%–70% of your week to fundraising, enterprise customers, recruiting, and cash governance, paired with a powerhouse Systems/ML CTO) OR **Founder & Chief Scientist** paired with a seasoned commercial CEO/President and Systems CTO. Both work in deep-tech AI when decision rights are unambiguous.
- **Essential Cofounder — CTO / Head of Collective Systems Engineering:** Staff/Principal distributed-systems + ML-infra leader (e.g., ex-Databricks, Stripe, Anthropic/OpenAI/Google, Palantir, or prior Series B+ infra startup) capable of shipping transactional event-sourced runtimes, VPC/K8s enterprise deployments, and high-throughput experimental harnesses.

### Equity, Vesting, 409A & Post-July 2025 QSBS (Section 1202)
- **Entity:** Delaware C-Corp.
- **Founder Splits (Illustrative):** 2 cofounders: ~55%–60% / 40%–45% (avoid deadlocked 50/50 without explicit board/tie-break governance); 3 cofounders: ~45% / 30% / 25%.
- **Vesting & Tax Hygiene:** All founders take **4-year vesting with a 1-year cliff** (double-trigger acceleration on acquisition). File an **IRS Section 83(b) election within 30 calendar days** of restricted stock issuance (strict statutory deadline). Obtain a formal **409A valuation** before issuing any employee stock options.
- **Updated QSBS / Section 1202 Law (OBBBA, enacted July 4, 2025):** Stock issued after July 4, 2025 in a qualifying Delaware C-Corp qualifies for updated QSBS rules: **$15M federal capital-gains exclusion cap** (inflation-indexed after 2026, up from $10M), **$75M aggregate gross assets limit** (up from $50M), and **tiered holding periods** (50% exclusion at 3 years, 75% at 4 years, 100% at 5+ years; note a 28% statutory rate applies to the non-excluded portion on partial 3–4 year exits—confirm details with qualified tax counsel).
- **Board Governance:** At Pre-Seed (SAFE), retain founder board control; at Seed (priced equity), target a balanced 3-seat board (2 founders + 1 lead VC).

---

## 3. Realistic Capitalization Paths & 2026 Compensation Budgets

**Audit Correction:** v1 understated 2026 US AI engineering/research loaded compensation by $400k–$700k and crammed three Series A workstreams into a single 18-month Seed. Below are **two capital-realistic paths** with verified 2026 US deep-tech compensation (22%–25% employer burden).

### Path 1 (Recommended): Staged Pre-Seed ($2.25M, 12 Mo) $\to$ Seed ($10M, 18–24 Mo)
Solves the solo-academic valuation discount and eliminates the circularity of needing Seed-funded empirical proof before closing Seed.

#### Stage A — Pre-Seed ($2.25M SAFE at $12M–$15M Post-Money; 12 Months, 4 FTEs)
*(Optionally augmented by $500k–$1.5M non-dilutive SBIR/STTR/OTA R&D strictly for core software IP, never custom consulting.)*

| Line Item | Pre-Seed (12 Mo) | Notes (2026 Market-Calibrated) |
| :--- | :---: | :--- |
| Founder (You) | \$215k | ~\$175k base + 23% burden |
| Cofounder CTO (Distributed Systems) | \$225k | ~\$185k base + 22% burden (equity-heavy) |
| Founding Research Scientist (Stats / Epistemology / MARL) | \$330k | ~\$270k base + 22% burden |
| Founding ML / Systems Engineer | \$295k | ~\$240k base + 23% burden |
| **Personnel Subtotal (4 FTEs)** | **\$1.065M** | Realistic Tier-1 2026 founding comp |
| **Compute & Multi-Provider API Sweeps (Phase 0 + Phase 1)** | **\$240k** | Fractional-factorial API sweeps + local/cloud vLLM GPUs (note: cloud GPU credits do *not* cover OpenAI/Anthropic API spend) |
| **Legal, Clean-Room IP, Formation, MSA/DPA** | **\$60k** | Defer speculative utility patents until post-PMF |
| **Ops, Cloud Infra, Travel, Conferences (30 Discovery Calls)** | **\$185k** | Lean remote/hybrid ops |
| **Runway Buffer (~31%)** | **\$700k** | ~4–5 months extra runway to raise Seed from strength |
| **TOTAL PRE-SEED** | **\$2.25M** | **Scope ruthlessly locked to:** Phase 0–1 (`Exp 0–3`), 1–2 papers, 30 discovery interviews, Suite v0.5 MVP with 2 paid design partners. *Zero SOC 2 Type II, zero 70B post-training, zero `ORG-COMP` in Pre-Seed.* |

#### Stage B — Seed ($8M–$12M Priced Round at $35M–$50M Post-Money; Months 12–30)
Triggered upon passing the **Month 12 Hard Gate** (verified $\Delta_{\text{org}}(B) > 0$ surviving generational upgrades + 2 paid design partners on the flagship workload):
- **Team:** Scale from 4 $\to$ 12 FTEs at realistic 2026 loaded comp (ML/Post-Training Scientists \$320k–\$400k loaded; Senior Distributed Systems \$290k–\$350k loaded; Enterprise Founding GTM Lead \$310k–\$380k OTE loaded).
- **Compute:** \$900k–\$1.5M dedicated to `Exp 4` ($M_{\text{inst}}$), `ORG-COMP`, and `Exp 5` synthetic-simulator RLVR post-training (7B–32B specialists).
- **Enterprise Readiness:** SOC 2 Type I (M14) $\to$ Type II observation window (M15–20) + ISO 42001 / AIUC-1 alignment.
- **Series A Trigger (Month 28–30, $25M–$45M+ round):** \$2M–\$4M+ recurring enterprise ARR across 8–15 deployments of Persistent Artificial Organizations + OOD Pareto dominance of `ORG-COMP` and specialist models.

### Path 2 (Alternative): Direct $6M Seed (Only If Pre-Close Proof Exists First)
If you insist on raising $6M directly without a Pre-Seed:
- **Mandatory Pre-Close Bar (9–12 Months Bootstrapped):** Signed CTO cofounder, written university IP clearance, formal exit from second venture, working clean-room benchmark proof of $\Delta_{\text{org}}(B) > 0$, and 2–3 customer LOIs.
- **Realistic Cap on Scope & Team:** On $6M ($4.5M spendable + $1.5M buffer) at realistic 2026 comp (avg ~\$300k/FTE loaded), cap team at **7–8 FTEs** (not 10–12), cap compute at \$550k–\$700k, ship Suite v0.5–v1.0 + `Exp 0–4`, and **defer 32B specialist post-training (`Exp 5`) and SOC 2 Type II to Series A**.

---

## 4. Investor Positioning, Discovery & Commercial Model

### Target Investor Profile
- **Pre-Seed / Seed Targets:** Deep-tech and AI-infrastructure specialist funds comfortable backing rigorous researcher-founders building category-defining systems (e.g., Amplify, Radical Ventures, Lux Capital, Felicis, AIX Ventures, Conviction, Foundation Capital, DCVC, Greylock/Benchmark/Sequoia infra partners once CTO + proof are locked).
- **Pitch Narrative (Capability-First, Evidence-Backed):**
  1. *The Scaling Wall:* Single models hit context/horizon ceilings; naive multi-agent frameworks burn 15× tokens and amplify errors 4.4×–17.2× (Kim et al. 2026; Choi et al. 2025; Cemri et al. 2025).
  2. *The Breakthrough:* Mechanically regimented institutional physics + empirical error-decorrelation + persistent verified memory convert multi-agent scaling from destructive amplification into compounding Pareto advantage ($\Delta_{\text{org}}(B) > 0$).
  3. *The Product & Moat:* A ground-up **Collective Intelligence Suite** launching on one validated high-value persistent workload (R&D synthesis, complex systems engineering, or continuous strategic/risk intelligence), compounding via VPC-local organizational memory lock-in and proprietary synthetic-simulator specialist models.

### Customer Discovery Protocol (30 Interviews — 10 Per Flagship Workload)
Before freezing Suite v1.0 specs, conduct 30 non-pitching discovery interviews across Workloads 1–3 (Deliverable D §4):
1. *"What multi-week cognitive, engineering, or analytical project today completely breaks single frontier agents—forcing large human teams to coordinate manually?"*
2. *"Walk through the last multi-agent prototype your team tried and killed. Was the blocker tool security, runaway token cost, hallucination cascades, or inability to retain verified project state over weeks?"*
3. *"If an artificial organization could execute that workflow persistently inside your VPC with auditable dissent handling and bounded compute spend, what measurable business outcome unlocks a \$150k–\$500k annual budget?"*
4. *"What deployment and compliance gates (VPC, air-gap, ZDR, SOC 2, ISO 42001) are non-negotiable for procurement?"*

### Pricing, Unit Economics & ZDR-Clean Data Flywheel
- **Design Partnerships (Months 6–12):** Scoped 90-day paid pilots (**\$40k–\$75k**) tied to explicit capability/throughput KPIs, converting to **\$150k–\$500k/yr** enterprise platform subscriptions.
- **Commercial Pricing:** Annual platform license (Persistent Org Control Plane, Coordination Kernel, VPC-local `M_inst` & calibration, Command Observatory, Enterprise governance) + transparent organizational compute/workload tier (BYO-Key / customer Bedrock-Vertex-Azure-vLLM endpoints so inference bills stay on the customer's cloud commit).
- **Realistic Gross Margins:** **60%–70%** in Year 1–2 (accounting for VPC deployment and Forward-Deployed Engineer onboarding support), scaling to **75%–85%** as deployment packaging standardizes.
- **ZDR-Clean Moat (No Customer Trace Egress):** Customer-specific error-correlation calibration ($\hat{\rho}_{ij}$), persistent institutional memory ($M_{\text{inst}}$), and lightweight routing/LoRA adapters run and stay **100% inside the customer's VPC** (building massive switching-cost lock-in). Base Specialist Falsifier/Adjudicator models and `ORG-COMP` priors are trained on **proprietary synthetic adversarial multi-agent simulators and public scientific/code/regulatory corpora**.

---

## 5. Organizational Evolution Roadmap (§30)

| Stage | Headcount | Structure | Anti-Schism Governance (Research $\leftrightarrow$ Product) |
| :--- | :---: | :--- | :--- |
| **Pre-Seed (M1–12)** | 4 FTEs | Single integrated team (Founder, CTO, Research Scientist, ML/Systems Eng). | Every research milestone ships inside the same clean-room experimental CLI that feeds Suite v0.5. |
| **Seed (M12–24)** | 10–14 FTEs | Two tightly coupled pods: **Core Research & Compilation** (4–5) + **Suite Engineering & Enterprise Delivery** (6–9). | Shared quarterly Pareto benchmark gate; zero standalone "paper-only" forks detached from the core runtime. |
| **Series A+ (M24–36+)** | 25–40+ FTEs | Evolves into the three divisions of brief §30: **(1) Mathematical & Scientific Foundations** (epistemology, metrology, correlation/viability theory), **(2) Collective Systems Engineering** (Coordination Kernel, distributed runtime, `ORG-COMP`, persistent memory), and **(3) Learning & Model Architectures** (specialist post-training, auditable latent communication, distributed world models)—all feeding **Applied Engineering & Commercial Product**. | Unified technical architecture review board; mandatory 6-month graduation path from Research Division $\to$ Production Suite or explicit sunset. |

---

## 6. Intellectual Property & Top Existential Risks

- **IP Allocation:** Open-source the `Exp 0` behavioral metrology benchmark and JSONL/OTel event schema for scientific credibility and ecosystem gravity; retain `ORG-COMP`, synthetic adversarial training environments, specialist model weights, and VPC-local correlation/memory engines as proprietary trade secrets; file targeted utility patents *post-PMF* on concrete non-obvious compilation/latent-integrity mechanisms (avoiding premature §101/§103 filings on textbook commit-reveal or covariance math).
- **Top Existential Risks:**
  1. *Scientific falsification at M12* ($\Delta_{\text{org}}(B) \le 0$ across generations) $\implies$ Pre-Seed limits capital burned before proof; hard M12 gate prevents raising Seed on unvalidated claims.
  2. *University IP / second-venture contamination* $\implies$ Enforce Step 0 clean-room sign-off prior to formation.
  3. *Premature scope explosion* $\implies$ Pre-Seed ruthlessly restricted to 4 FTEs, `Exp 0–3`, and 1 discovery-selected flagship workload.
  4. *Frontier-lab horizontal absorption* $\implies$ Defend via vendor-neutral cross-family error decorrelation, persistent VPC-local institutional memory, and post-trained institutional role models.
  5. *Services / GovCon drift* $\implies$ Keep any dual-use SBIR/OTA revenue strictly under 25% of total revenue and product-aligned.
