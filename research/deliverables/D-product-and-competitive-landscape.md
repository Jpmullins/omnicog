# Deliverable D — Product and competitive landscape

The Collective Intelligence Suite should let a research or engineering team reproduce a claim from pinned evidence, see which review changed the decision, and reopen the claim when the evidence changes. Start with a workflow that has an observable outcome and a credible alternative. Measure review quality, time, and cost before expanding the product claim.

## Closest comparisons

| System | Published capability | What to compare |
| :--- | :--- | :--- |
| [Edison Scientific Kosmos](https://arxiv.org/abs/2511.02824) | Combines literature search and data analysis through a shared world model. Reports cite code or primary literature. | Time to reproduce a material result, evidence traceability, quality of disagreement resolution, and when an existing result is reopened. |
| [Relic](https://arxiv.org/abs/2609.32965) | Research system that learns executable organization-owned protocols and measures their transfer to fresh agents. | Benefits of persistent evidence over the same organization with ordinary retrieval, including version changes and model rotation. |
| [GitHub Copilot code review](https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/code-review) | Reviews pull requests with project context and proposes actionable changes. | Technical engineering evidence across artifact versions and decisions spanning multiple repositories or datasets. |
| [LangGraph](https://docs.langchain.com/oss/python/langgraph/overview) | Durable agent execution with persistence and human intervention. | Time to implement the same enforceable review rules and verify that they hold across interruption and recovery. |
| [Amazon Bedrock AgentCore](https://aws.amazon.com/bedrock/agentcore/) | Managed agent runtime, memory, tool gateway, policy, observability, and evaluation infrastructure. | Deployment effort and cost for equivalent evidence-backed workflows, including use of customer-controlled model routes. |

Classical electronic institutions are direct prior art for executable rules. Agent orchestration and evaluation platforms supply durable execution, observability, and model access. The suite's product claim depends on matched evidence that the combined workflow makes decisions more reliable or useful at an acceptable cost.

## Product

The **Living Research Institute** is the first product hypothesis, with technical reproducibility as its initial workflow. The customer supplies a claim and the versions of the paper, dataset, and code that bear on it. The institution records independent first judgments, verifies available evidence, and presents the decision and unresolved disagreement. The longer-running version keeps verified findings linked to the evidence behind them and schedules re-verification when that evidence changes.

The architecture supports four capabilities in sequence.

1. **Organization specification and compilation.** Version roles, review rules, model routes, tool policies, and resource limits. Test organization choices under common budgets.
2. **Evidence-linked memory.** Persist supported claims, their source and decision records, and the reasons they were invalidated or superseded.
3. **Coordination and inspection.** Inspect phase boundaries, evidence, decisions, and costs. Replay a run from its recorded events.
4. **Specialist models and communication.** Evaluate smaller role-specific models and alternative message representations against fixed checkpoints and held-out tasks.

## Discovery and launch

| Workload hypothesis | Initial workflow | Candidate buyer | Evidence needed |
| :--- | :--- | :--- | :--- |
| Technical research | Reproduce a claim from pinned papers, code, and data. Track which evidence changed the conclusion. | Computational research lead or technical diligence team | Time spent reproducing results, reproducibility failures, access to scored cases, and paid pilot interest. |
| Complex systems engineering | Recheck a system invariant across versions and surface the exact test receipt behind a change in verdict. | Engineering or platform lead | Review delay, false approvals, recovery effort, and fit with existing CI and approval controls. |
| Continuous risk and assurance | Keep an evidence record for a governance decision and reopen it when a premise changes. | Model-risk or assurance lead | Recurring review cost, decision ownership, trace requirements, and deployment prerequisites. |

Interview ten teams in each candidate workload during early discovery. Before running Phase 1, nominate one flagship workload and preregister its comparison, primary outcome, and budget. Ask for the last completed workflow, baseline effort, costly errors, and procurement owner. Use Phase 1 results and signed pilot evidence to decide where to launch. Treat prices and conversion targets in [Deliverable F](F-founding-and-commercial-execution-plan.md) as assumptions until tested.
