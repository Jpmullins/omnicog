# Collective Intelligence Engineering — Research Workspace

This directory houses the foundational research, formal models, literature synthesis, experimental designs, empirical findings, and product/venture analysis for **Collective Intelligence Engineering**.

## Structure

- [brief.md](./brief.md) — Source founding brief (research, technology, product, and venture hypotheses).
- `literature/` — Prior-work reviews and critical synthesis (multi-agent scaling, inference-time compute, formal/naturalized epistemology, mechanism design, organizational theory).
- `theory/` — Formal frameworks (`S = (A, G, P, E, B, M)`, operationalized epistemic dispositions `b_i(φ | h, c)`, distributional inference operators, organizational advantage `Δ_org(B)`).
- `experiments/` — Controlled experimental protocols, matched-budget baselines, Pareto-frontier benchmarks, and empirical logs (built on and extending the Omnicog runtime).
- `strategy/` — Proprietary technology moats, product wedge hypotheses, and venture analysis.

## Relationship to Omnicog

The existing Omnicog codebase (`src/`) already provides a local-first multi-agent runtime with explicit topologies (`mesh`, `hub`, `lanes`, `pipeline`), heterogeneous multi-provider model routing, hierarchical verification, and full event recording/replay. As the research program identifies concrete mechanisms, measurement instruments, and experimental harnesses, we can instrument, extend, or refactor `src/` directly on this branch (`cie-research`).
