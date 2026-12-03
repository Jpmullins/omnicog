import type { EvidenceReceipt, InternalClaimRecord, OrgEvent, OrgState, PhaseSpec } from './types.js'

export type ReorganizationEvaluation = {
  skipPhaseIds: string[]
  event?: Extract<OrgEvent, { type: 'reorganization_applied' }>
}

/**
 * Evaluates declarative bounded phase-boundary reorganization rules.
 * Strictly deterministic: inspects only settled phase claims and pinned evidence receipts,
 * never mutates historical phases, and records an explicit auditable ledger event whenever triggered.
 */
export function evaluatePhaseReorganization(
  state: OrgState,
  completedPhase: PhaseSpec,
  phaseClaims: readonly InternalClaimRecord[],
  at: number,
): ReorganizationEvaluation {
  const policy = state.spec.reorganizationPolicy
  if (!policy || policy.triggerPhaseId !== completedPhase.id) {
    return { skipPhaseIds: [] }
  }

  const targetIndex = state.spec.phases.findIndex(p => p.id === policy.targetPhaseId)
  if (targetIndex <= state.currentPhaseIndex) {
    return { skipPhaseIds: [] }
  }

  const stances = new Set(phaseClaims.map(c => c.stance))
  const hasRefutationOrDisagreement = stances.has('refute') || stances.has('abstain') || stances.size > 1
  const receipts: EvidenceReceipt[] = Object.values(state.evidenceReceipts)
  const anyFailedOrTamperedReceipt = receipts.some(r => !r.passed || Boolean(r.oracleIntegrityFlag))
  const allClaimsHavePassingReceipt = phaseClaims.length > 0 && phaseClaims.every(claim =>
    claim.evidenceReceiptIds.some(id => {
      const rec = state.evidenceReceipts[id]
      return Boolean(rec && rec.passed && !rec.oracleIntegrityFlag)
    }),
  )
  const hasRequiredCleanEvidence = policy.requireAllReceiptsPassed !== false
    ? allClaimsHavePassingReceipt && !anyFailedOrTamperedReceipt
    : !anyFailedOrTamperedReceipt

  if (policy.mode === 'skip_phase_on_unanimous_clean') {
    const unanimousSupport = phaseClaims.length >= 2 && stances.size === 1 && stances.has('support')
    if (unanimousSupport && !hasRefutationOrDisagreement && hasRequiredCleanEvidence) {
      return {
        skipPhaseIds: [policy.targetPhaseId],
        event: {
          type: 'reorganization_applied',
          at,
          rule: policy.mode,
          triggerPhaseId: completedPhase.id,
          targetPhaseId: policy.targetPhaseId,
          action: 'skipped',
          reason: `Unanimous receipt-backed support in ${completedPhase.id}; skipped ${policy.targetPhaseId} to conserve compute.`,
        },
      }
    }
    return {
      skipPhaseIds: [],
      event: {
        type: 'reorganization_applied',
        at,
        rule: policy.mode,
        triggerPhaseId: completedPhase.id,
        targetPhaseId: policy.targetPhaseId,
        action: 'activated',
        reason: `Retained ${policy.targetPhaseId} due to disagreement, incomplete receipts, or failing check.`,
      },
    }
  }

  // 'escalate_phase_on_disagreement': activate targetPhaseId ONLY when disagreement or failing evidence occurs
  if (hasRefutationOrDisagreement || anyFailedOrTamperedReceipt || !hasRequiredCleanEvidence) {
    return {
      skipPhaseIds: [],
      event: {
        type: 'reorganization_applied',
        at,
        rule: policy.mode,
        triggerPhaseId: completedPhase.id,
        targetPhaseId: policy.targetPhaseId,
        action: 'activated',
        reason: `Disagreement or unverified evidence detected in ${completedPhase.id}; activated ${policy.targetPhaseId}.`,
      },
    }
  }

  return {
    skipPhaseIds: [policy.targetPhaseId],
    event: {
      type: 'reorganization_applied',
      at,
      rule: policy.mode,
      triggerPhaseId: completedPhase.id,
      targetPhaseId: policy.targetPhaseId,
      action: 'skipped',
      reason: `Clean consensus in ${completedPhase.id}; bypassed optional escalation phase ${policy.targetPhaseId}.`,
    },
  }
}
