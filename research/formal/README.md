# Coordination kernel model check

The TLA+ model specifies admission and settlement for concurrent reservations, role authority, the closed-phase barrier, and normal and degraded adjudication. Two authors draft, three distinct reviewer families vote, and an independent falsifier can reject. A single pinned check supplies supporting or contradicting evidence. Two token units and two call slots bound the registered configuration. An external completion can use zero, one, or two tokens against a one-token reservation. The breach state records provider overshoot and ends admissions.

TLC checked 207,660 distinct reachable states and explored 405,852 generated states to depth 17. At every reachable state the model checked budget conservation, admissible reports, supported approvals, and the contradiction veto. It also checked that phases advance only through a settled boundary and that terminal runs never resume. The harness additionally demonstrates that degraded approval is reachable and that removing either phase settlement or outage qualification produces a counterexample.

The abstraction uses one reservation per reviewer, one checked source, and one role per reviewer family. It allows the environment to leave work pending indefinitely. The production reducer tests separately cover actual typed receipts, replay, evidence visibility, and concurrent admission. [Bounded implementation test](../../tests/cie-model-check.test.ts)

Run the model and its three counterexample checks from the repository root with the pinned release jar and Java on `PATH`. The runner checks the jar's SHA-256 before executing it. [TLA+ Tools v1.7.4](https://github.com/tlaplus/tlaplus/releases/tag/v1.7.4)

```sh
node research/formal/check.mjs /path/to/tla2tools.jar
```
