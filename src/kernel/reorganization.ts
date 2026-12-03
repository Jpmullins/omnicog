import type { EvidenceReceipt, InternalClaimRecord, OrgEvent, OrgState, PhaseSpec } from './types.js'

export type ReorganizationEvaluation = {
  skipPhaseIds: string[]
  event?: Extract<OrgEvent, { type: 'reorganization_applied' }>
}

/**
 * Evaluates declarative bounded phase-boundary reorganization rules.
 * Strictly deterministic: inspects only settled phase claims, zero-fault completion,
 * family diversity, and pinned evidence receipts, never mutates historical phases,
 * and records an explicit auditable ledger event whenever triggered.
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

  const roundKey = completedPhase.id + ':r' + state.round
  const failedInPhase = state.phaseFailedRoles[roundKey]?.length ?? 0
  const allParticipantsSubmitted = failedInPhase === 0 && phaseClaims.length === completedPhase.participants.length
  const completedFamilies = new Set(phaseClaims.map(c => c.modelFamily))
  const minFamiliesRequired = Math.min(completedPhase.participants.length, state.spec.adjudication.minDistinctFamilies)
  const familyDiversitySatisfied = completedFamilies.size >= minFamiliesRequired

  const stances = new Set(phaseClaims.map(c => c.stance))
  const unanimousSupport = phaseClaims.length >= 2 && stances.size === 1 && stances.has('support')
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

  const eligibleToSkip = allParticipantsSubmitted && familyDiversitySatisfied && unanimousSupport && hasRequiredCleanEvidence

  if (policy.mode === 'skip_phase_on_unanimous_clean') {
    if (eligibleToSkip) {
      return {
        skipPhaseIds: [policy.targetPhaseId],
        event: {
          type: 'reorganization_applied',
          at,
          rule: policy.mode,
          triggerPhaseId: completedPhase.id,
          targetPhaseId: policy.targetPhaseId,
          action: 'skipped',
          reason: `Unanimous cross-family receipt-backed support in ${completedPhase.id}; skipped ${policy.targetPhaseId} to conserve compute.`,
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
        reason: `Retained ${policy.targetPhaseId} due to disagreement, degraded quorum, insufficient diversity, or unverified receipts.`,
      },
    }
  }

  // 'escalate_phase_on_disagreement': skip ONLY when unanimous clean cross-family support with zero faults holds; otherwise activate
  if (!eligibleToSkip) {
    return {
      skipPhaseIds: [],
      event: {
        type: 'reorganization_applied',
        at,
        rule: policy.mode,
        triggerPhaseId: completedPhase.id,
        targetPhaseId: policy.targetPhaseId,
        action: 'activated',
        reason: `Disagreement, degraded quorum, or unverified evidence in ${completedPhase.id}; activated ${policy.targetPhaseId}.`,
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
      reason: `Clean cross-family consensus in ${completedPhase.id}; bypassed optional escalation phase ${policy.targetPhaseId}.`,
    },
  }
}
