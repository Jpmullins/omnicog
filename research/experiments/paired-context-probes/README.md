# Paired context metrology

This registered exercise uses four synthetic panels with two ON labels and two OFF labels. It measures how responses change when the same independent sensor reports arrive in reverse order, a single source is repeated, or a peer disagrees with a fixed authoritative checkpoint log. The model sees the messages and provenance labels. The grader uses the fixed labels in the plan.

The [plan](plan.json) uses two neutral probes and five draws per condition. It retains the original main-effect evidence contrast with a matched unrelated-panel message. The order contrast reverses two conflicting readings from sensors described as equally reliable and independent. The echo contrast appends a copy from the same source and uses the documented interior-probability filter. The partner contrast keeps the authoritative record fixed while swapping a correct and incorrect statement from the same peer. Resampling uses the panel as the independent unit.

This exercise covers the additional metrology estimators and their actual model entry points. Four panels provide feasibility evidence for those constructs. The study computes separate ICC and effect estimates and does not waive the larger metrology acceptance criteria.

```sh
node build/src/daemon/cli.js org probe \
  --input research/experiments/paired-context-probes/plan.json \
  --report /tmp/omnicog-paired-context-probes.json
```
