---------------------------- MODULE Institution ----------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS TokenBudget, CallBudget
ASSUME /\ TokenBudget \in Nat
       /\ CallBudget \in Nat

Authors == {"author-a", "author-b"}
Reviewers == {"reviewer-a", "reviewer-b", "reviewer-c"}
Falsifiers == {"falsifier"}
Roles == Authors \cup Reviewers \cup Falsifiers
Participants(p) == CASE p = 1 -> Authors [] p = 2 -> Reviewers [] OTHER -> Falsifiers
Reports == {"none", "claim", "approve", "reject", "abstain", "failed", "outage"}
Terminal == {"complete", "canceled", "budget-breached"}
Statuses == Terminal \cup {"running", "paused"}
Verdicts == {"undecided", "approved", "degraded", "rejected", "inconclusive"}

VARIABLES phase, status, reports, checked, busy, issued, tokens, calls, verdict
vars == <<phase, status, reports, checked, busy, issued, tokens, calls, verdict>>

Init ==
    /\ phase = 1
    /\ status = "running"
    /\ reports = [role \in Roles |-> "none"]
    /\ checked = "none"
    /\ busy = {}
    /\ issued = {}
    /\ tokens = 0
    /\ calls = 0
    /\ verdict = "undecided"

CheckedSource(finding) ==
    /\ status = "running" /\ phase = 1 /\ checked = "none"
    /\ \A author \in Authors : reports[author] = "none"
    /\ checked' = finding
    /\ UNCHANGED <<phase, status, reports, busy, issued, tokens, calls, verdict>>

CanReport(who, value) ==
    CASE who \in Authors -> value \in {"claim", "failed"}
      [] who \in Reviewers -> value \in {"reject", "abstain", "failed"}
                             \/ (value = "approve" /\ checked = "supports")
      [] OTHER -> value \in {"reject", "abstain", "failed"}

Submit(who, value) ==
    /\ status = "running" /\ who \in Participants(phase)
    /\ reports[who] = "none" /\ who \notin busy
    /\ CanReport(who, value)
    /\ reports' = [reports EXCEPT ![who] = value]
    /\ UNCHANGED <<phase, status, checked, busy, issued, tokens, calls, verdict>>

Reserve(who) ==
    /\ status = "running" /\ phase = 2 /\ reports[who] = "none"
    /\ who \notin issued
    /\ tokens + Cardinality(busy) + 1 <= TokenBudget
    /\ calls + Cardinality(busy) + 1 <= CallBudget
    /\ busy' = busy \cup {who} /\ issued' = issued \cup {who}
    /\ UNCHANGED <<phase, status, reports, checked, tokens, calls, verdict>>

Settle(who, used, value) ==
    /\ who \in busy
    /\ IF used = 1 /\ status = "running"
       THEN value = "outage" \/ CanReport(who, value)
       ELSE value = "none"
    /\ tokens' = tokens + used
    /\ calls' = calls + (IF used = 0 THEN 0 ELSE 1)
    /\ busy' = busy \ {who}
    /\ status' = IF used > 1 THEN "budget-breached" ELSE status
    /\ reports' = IF value = "none" THEN reports ELSE [reports EXCEPT ![who] = value]
    /\ UNCHANGED <<phase, checked, issued, verdict>>

HasClaim == \E who \in Authors : reports[who] = "claim"
Approvals == {who \in Reviewers : reports[who] = "approve"}
Unavailable == {who \in Reviewers : reports[who] = "outage"}
Rejections == {who \in Reviewers \cup Falsifiers : reports[who] = "reject"}
Normal == Cardinality(Approvals) = 3
Fallback == /\ Cardinality(Approvals) >= 2
            /\ Approvals \cup Unavailable = Reviewers
            /\ Rejections = {}

Adjudicate == CASE checked = "contradicts" -> "rejected"
                [] ~HasClaim -> "inconclusive"
                [] Normal -> "approved"
                [] Fallback -> "degraded"
                [] OTHER -> "inconclusive"

FinishedPhase == /\ busy = {}
                 /\ \A who \in Participants(phase) : reports[who] # "none"

ClosePhase ==
    /\ status = "running" /\ FinishedPhase
    /\ IF phase = 3 \/ (phase = 1 /\ ~HasClaim)
       THEN /\ phase' = phase /\ status' = "complete" /\ verdict' = Adjudicate
       ELSE /\ phase' = phase + 1 /\ UNCHANGED <<status, verdict>>
    /\ UNCHANGED <<reports, checked, busy, issued, tokens, calls>>

SetStatus(from, to) ==
    /\ status = from /\ status' = to
    /\ UNCHANGED <<phase, reports, checked, busy, issued, tokens, calls, verdict>>

Next ==
    \/ \E finding \in {"supports", "contradicts"} : CheckedSource(finding)
    \/ \E who \in Roles, value \in Reports : Submit(who, value)
    \/ \E who \in Reviewers : Reserve(who)
    \/ \E who \in Reviewers, used \in 0..2, value \in Reports : Settle(who, used, value)
    \/ ClosePhase
    \/ SetStatus("running", "paused")
    \/ SetStatus("paused", "running")
    \/ SetStatus("running", "canceled")
    \/ SetStatus("paused", "canceled")

Spec == Init /\ [][Next]_vars

TypeOK == /\ phase \in 1..3 /\ status \in Statuses
          /\ reports \in [Roles -> Reports] /\ verdict \in Verdicts
          /\ checked \in {"none", "supports", "contradicts"}
          /\ issued \subseteq Reviewers /\ busy \subseteq issued
          /\ tokens \in Nat /\ calls \in Nat

BudgetSafety == /\ calls + Cardinality(busy) <= CallBudget
                /\ (status # "budget-breached" => tokens + Cardinality(busy) <= TokenBudget)

RoleAuthority == \A who \in Roles :
    /\ (reports[who] = "approve" => who \in Reviewers /\ checked = "supports")
    /\ (reports[who] = "claim" => who \in Authors)
    /\ (reports[who] = "outage" => who \in issued /\ who \notin busy)

ApprovalSafety ==
    /\ (verdict \in {"approved", "degraded"} => status = "complete" /\ HasClaim /\ checked = "supports")
    /\ (verdict = "approved" => Cardinality(Approvals) = 3)
    /\ (verdict = "degraded" => Cardinality(Approvals) = 2 /\ Cardinality(Unavailable) = 1 /\ Rejections = {})
    /\ (status = "complete" /\ checked = "contradicts" => verdict = "rejected")

CompleteNeedsReports == status = "complete" => (FinishedPhase /\ (phase = 3 \/ (phase = 1 /\ ~HasClaim)))
NoDegradedDecision == verdict # "degraded"

PhaseProgress == phase' >= phase
SettledBeforeAdvance == (phase' > phase) => FinishedPhase
PreserveTerminal == (status \in Terminal) => (status' \in Terminal)
PhaseNeverReopens == [][PhaseProgress]_vars
SettledPhaseBarrier == [][SettledBeforeAdvance]_vars
TerminalNeverResumes == [][PreserveTerminal]_vars

=============================================================================
