# Continuing viability with a best-of-two shadow

This experiment adds Antigravity's best-of-N plus verifier baseline to the [continuing viability environments](../continuing-viability/README.md). The two environments have delayed feedback and unavoidable shocks under every policy. The single agent receives the full per-cycle allowance and must qualify the environment on the first and second calibration decisions separately. The holdout covers eight cycles across six seeds per eligible environment.

The best-of-two baseline and institution each run two independent analyses and a final decision using the same model, prompts for the analyses, temperature, observation format, and budget. Each receives information from its own trajectory and the same latent shocks. The baseline's last call selects an action proposed by a candidate. The institution's adjudicator can reject all proposed actions and decide from the recorded observations. A shadow verdict outside its eligible choices is counted as an invalid selection and falls back to the documented hedge.

Calibration and holdout seeds are disjoint. Preferred actions are balanced across the first two cycles of both environments in each split. The primary contrast is the mean cumulative loss of the institution minus the best-of-two baseline, paired by seed. The reference contrast against the extended single agent uses the same analysis. Resample independent episodes for uncertainty and report invalid selections, unavoidable disturbances, and recoveries. This is a local-model replication with a stronger control.

The [original registration](plan-original.json) used a 4,096-token per-call input allowance. That attempt hit the conservative prompt-size guard and exited before writing a report. The [amended plan](plan.json) doubles the input allowances for all arms. It retains the seeds, prompt text, decoding, output limits, and analysis. Publish the amended plan before rerunning. Use only the complete rerun as evidence.

```sh
node build/src/daemon/cli.js org viability \
  --input research/experiments/viability-shadow/plan.json \
  --report /tmp/omnicog-viability-shadow.json
```

## Local model results

Both environments qualified. The extended single agent chose to hedge in the first and second calibration decisions across all eight calibration trajectories. The same held on the first two decisions of every extended single-agent holdout episode. All 688 model calls were metered and consumed 330,708 input and 39,701 output tokens.

| Mean eight-cycle loss | Extended single agent | Best-of-two and verifier | Institution |
| :--- | ---: | ---: | ---: |
| Service capacity | 22.76 | 21.26 | 21.26 |
| Evidence continuity | 16.67 | 16.18 | 16.18 |

The institution and best-of-two selected identical actions across all 96 paired holdout cycles. Their observed paired differences in cumulative loss were zero. Against the extended single agent, the institution's paired differences were −1.50 with a percentile interval of [−4.50, 0.00] for service capacity and −0.48 with an interval of [−1.20, 0.00] for evidence continuity. The holdout experienced seven common disturbances in service capacity and three in evidence continuity. Six episodes per environment and one model family leave broader equivalence and any institutional advantage open.

The [archive](shadow-run.json.gz) records the two model analyses per decision, both final decisions, the common disturbances, and measured usage. The evidence verifier reconstructs the environment and recomputes the paired estimates.
