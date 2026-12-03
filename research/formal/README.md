# Coordination Kernel Formal Model (TLA+)

The TLA+ specification (`Institution.tla`, integrated from `codex/cie-suite`) models admission and settlement for concurrent reservations, role authority, closed-phase barriers, contradiction veto preservation, and normal vs. degraded quorum adjudication.

- **Invariants checked:** `TypeOK`, `BudgetSafety`, `RoleAuthority`, `ApprovalSafety`, `CompleteNeedsReports`.
- **Temporal properties checked:** `PhaseNeverReopens`, `SettledPhaseBarrier`, `TerminalNeverResumes`.
- **Counterexample checks (`check.mjs`):** Verifies degraded-quorum reachability and confirms TLC catches violations when either phase settlement guards or outage-fallback qualifications are removed.
- **Executable production kernel model check:** Complemented in Node tests by [`tests/kernel-model-check.test.ts`](../../tests/kernel-model-check.test.ts), which exhaustively BFS-explores the production `reduceOrg()` kernel state machine directly.

To run TLC with Java on `PATH` and the pinned [TLA+ Tools v1.7.4](https://github.com/tlaplus/tlaplus/releases/tag/v1.7.4) jar (SHA-256 verified by `check.mjs`):

```sh
node research/formal/check.mjs /path/to/tla2tools.jar
```
