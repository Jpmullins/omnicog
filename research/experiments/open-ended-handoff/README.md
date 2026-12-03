# Generated evidence handoffs

This Experiment 5 follow-up tests whether a model can write a compact packet that preserves the evidence needed for a decision. The [choice-head pilot](../institutional-specialists/README.md) supplied four finished packets. A deterministic rule picked the right one on all 96 held-out cases because the needed fields were labeled in the prompt. Here the writer has to recover current facts from a shuffled dossier. It sees no candidate packets, ground truth, or reviewer judgments.

## Registered design

- The corpus uses 12 warehouse dossiers for calibration and 48 independent holdout dossiers, split evenly between venue and publishing decisions. Venue measurements require subtracting a rehearsal allocation, while publishing requirements can only be reconstructed from both the original rule and its amendment. Each family has the same number of approvals, rejections, and abstentions. The dossiers include out-of-date records and recommendations attributed to a lead. In the abstention cases one current measurement is unavailable. Ground truth comes from the simulator's generated values, scope, and provenance.
- The same pinned Qwen revision reviews each dossier in three conditions. The raw arm reads the original records. The checked arm gets a packet produced through the actual kernel's `evidence-packets` view, with the experiment supplying the configured check results. In the complete check condition every established criterion has a checked receipt. In the partial condition one established criterion is deliberately excluded from the check coverage. The learned arm gets a packet from a separate model call using the raw dossier. The two packet reviewers see the same schema, with the packet as their sole evidence input. In deployment the checked view also exposes the artifact reference and checked receipts under its configured policy.
- A correct claim must preserve the criterion, scope, effective limit, current observation, and exact set of necessary references. Count omissions, altered claims, inventions, and duplicates separately. An altered value or reference also leaves the original exact claim omitted. A deterministic decision from each packet records whether the evidence suffices under the registered rules. Separately, record each model reviewer's decision and any false approvals. Flag verbatim sender strings even in invalid outputs. The typed schema rejects a sender field. The anonymity score counts explicit sender strings.
- The primary comparison is the learned-minus-checked difference in reviewer accuracy on holdout dossiers with partial check coverage. Bootstrap paired dossiers with a two-sided 95% interval. An interval entirely above zero and no observed increase in false approvals against the checked arm would support a pilot advantage. The complete-coverage and raw comparisons are descriptive. Report actual reviewer prompt tokens and the full cost of the extraction call. Training a new head and qualifying the roadmap's cost target are separate milestones. Dossier families are synthetic.

The [plan](plan.json) fixes the cases, endpoint, and cap of 240 model calls before inference. The application uses schema-constrained packet generation and constrained downstream verdicts. To run from a compiled checkout, copy the plan and manifest to a fresh directory and run the benchmark there.

```sh
study_dir=$(mktemp -d)
cp research/experiments/open-ended-handoff/{plan,manifest}.json "$study_dir/"
node build/src/daemon/cli.js bench --manifest "$study_dir/manifest.json" --report "$study_dir/summary.json"
```

The archive verifier reads the dossier text independently of the annotations. It reconstructed all 160 available claims, all 20 missing readings, and all 60 expected decisions before the registered inference. This control uses the simulator's fixed text templates and establishes a deterministic ceiling for this corpus. [Corpus verifier](../../../scripts/verify-cie-evidence.mjs)
