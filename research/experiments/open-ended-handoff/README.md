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

## Results

The pinned local Qwen route completed and metered all 240 calls. The 48 holdout dossiers produced the following reviewer decisions. [Archived responses and scores](run.json.gz) · [Digests and provenance](summary.json)

| Check coverage | Raw records | Kernel checked packets | Generated packets |
| :--- | ---: | ---: | ---: |
| Partial | 13/29 | 8/29 | 19/29 |
| Complete | 5/19 | 15/19 | 11/19 |
| All holdout cases | 18/48 | 23/48 | 30/48 |

On the preregistered partial-coverage comparison, generated packets improved reviewer accuracy by 37.9 percentage points over checked packets, with a 95% paired interval of 10.3 to 62.1 points. Both packet arms had zero reviewer false approvals on the 17 cases in that subset where approval was wrong, meeting the pilot's observed-error condition. With zero errors in 17 cases, the one-sided 95% upper bound is 16.2%. On complete coverage, the descriptive generated-minus-checked difference was −21.1 points, with a 95% interval of −42.1 to −5.3 points.

The generated packets preserved 123 of 128 required claims exactly and supplied 5 altered claims and 9 inventions. Checked packets retained 99 exact claims. All 29 checked omissions came from partial coverage by design. Across holdout cases, the model reviewers made 27 false approvals with raw records, zero with checked packets, and one with generated packets. The generated false approval used a turnaround measurement in a venue dossier whose current turnaround record was unavailable. In a separate score, directly applying the decision rules to the generated packets yielded eight false approvals. In this pilot, generated packets carry candidates for verification. The kernel's configured checks still determine which receipts can be used for checked handoffs.

The generated-packet reviewer used 14,304 prompt tokens across the holdout, compared with 37,951 for the raw-record reviewer. Including extraction and both stages' completions, the generated route used 65,242 tokens versus 38,051 for the raw route, an increase of 71.5%. The experiment jointly changes evidence selection, format, and sender visibility. Its result applies to these synthetic families and this pinned model. [Metered report](run.json.gz)
