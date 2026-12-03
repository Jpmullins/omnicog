import { sha256Hex } from './spec.js'
import type {
  AdjudicationDocketItem,
  EvidenceReceipt,
  HumanPrecedent,
  InternalClaimRecord,
  KnowledgeCrystal,
  ModelFamily,
  ReliabilityEntry,
  RoleKind,
} from './types.js'

/**
 * Mints a verification-gated Knowledge Crystal.
 * Enforces the core memory write-gate: raw unverified LLM prose without at least one EvidenceReceipt is rejected.
 */
export function mintCrystal(params: {
  orgId: string
  sourceRunId: string
  scopeRef: string
  claimPredicate: string
  pinnedArtifactHashes: Record<string, string>
  evidenceReceiptIds: string[]
  at: number
}): KnowledgeCrystal {
  if (params.evidenceReceiptIds.length === 0) {
    throw new Error('Memory write-gate violation: KnowledgeCrystal requires at least one verified EvidenceReceipt.')
  }
  const id = 'crystal-' + sha256Hex(params.orgId + '|' + params.scopeRef + '|' + params.claimPredicate + '|' + params.at).slice(0, 12)
  return {
    id,
    orgId: params.orgId,
    scopeRef: params.scopeRef,
    claimPredicate: params.claimPredicate.trim(),
    status: 'valid',
    pinnedArtifactHashes: { ...params.pinnedArtifactHashes },
    evidenceReceiptIds: [...new Set(params.evidenceReceiptIds)],
    sourceRunId: params.sourceRunId,
    contradictedByIds: [],
    reuseCount: 0,
    tokensSaved: 0,
    createdAt: params.at,
    updatedAt: params.at,
  }
}

/**
 * Dual Invalidation Path 1 (Bit-Level Mutation):
 * Amber-cracks any valid Crystal whose pinned artifact hash (e.g., Git file SHA or document digest) has mutated.
 */
export function evaluateArtifactMutations(
  crystals: readonly KnowledgeCrystal[],
  currentHashes: Record<string, string>,
  at: number,
): { crystals: KnowledgeCrystal[]; crackedIds: string[] } {
  const crackedIds: string[] = []
  const next = crystals.map(crystal => {
    if (crystal.status !== 'valid') return crystal
    const mutatedKeys: string[] = []
    for (const [artifact, pinnedHash] of Object.entries(crystal.pinnedArtifactHashes)) {
      if (Object.hasOwn(currentHashes, artifact) && currentHashes[artifact] !== pinnedHash) {
        mutatedKeys.push(artifact)
      }
    }
    if (mutatedKeys.length === 0) return crystal
    crackedIds.push(crystal.id)
    return {
      ...crystal,
      status: 'amber_cracked' as const,
      invalidationReason: 'Source Mutated: ' + mutatedKeys.join(', '),
      updatedAt: at,
    }
  })
  return { crystals: next, crackedIds }
}

/**
 * Dual Invalidation Path 2 (Epistemic Contradiction / Supersession):
 * Non-code documents (papers, 10-Ks, clinical studies) do not mutate their file hash when retracted or contradicted.
 * Amber-cracks any valid Crystal on an overlapping scopeRef when a new receipt-backed refuting claim arrives.
 */
export function evaluateEpistemicContradictions(
  crystals: readonly KnowledgeCrystal[],
  newClaim: InternalClaimRecord,
  newReceipts: readonly EvidenceReceipt[],
  at: number,
): { crystals: KnowledgeCrystal[]; crackedIds: string[] } {
  if (newClaim.stance !== 'refute' || newReceipts.length === 0) {
    return { crystals: [...crystals], crackedIds: [] }
  }
  const receiptIds = newReceipts.map(r => r.id)
  const targetScope = newClaim.scopeRef.toLowerCase()
  const crackedIds: string[] = []

  const next = crystals.map(crystal => {
    if (crystal.status !== 'valid') return crystal
    const crystalScope = crystal.scopeRef.toLowerCase()
    const scopeOverlaps =
      crystalScope === targetScope ||
      crystalScope.startsWith(targetScope + '/') ||
      targetScope.startsWith(crystalScope + '/') ||
      (newClaim.targetClaimId !== undefined && crystal.id === newClaim.targetClaimId)
    if (!scopeOverlaps) return crystal
    crackedIds.push(crystal.id)
    return {
      ...crystal,
      status: 'amber_cracked' as const,
      contradictedByIds: [...new Set([...crystal.contradictedByIds, ...receiptIds])],
      invalidationReason: 'Epistemic Contradiction by ' + receiptIds.join(', ') + ': ' + newClaim.neutralPremise.slice(0, 140),
      updatedAt: at,
    }
  })
  return { crystals: next, crackedIds }
}

export function tombstoneCrystal(
  crystals: readonly KnowledgeCrystal[],
  crystalId: string,
  reason: string,
  at: number,
): KnowledgeCrystal[] {
  return crystals.map(crystal =>
    crystal.id === crystalId
      ? { ...crystal, status: 'tombstoned', invalidationReason: reason, updatedAt: at }
      : crystal,
  )
}

export function recordCrystalReuse(
  crystals: readonly KnowledgeCrystal[],
  crystalId: string,
  tokensSaved: number,
  at: number,
): KnowledgeCrystal[] {
  return crystals.map(crystal =>
    crystal.id === crystalId
      ? {
          ...crystal,
          reuseCount: crystal.reuseCount + 1,
          tokensSaved: crystal.tokensSaved + Math.max(0, Math.trunc(tokensSaved)),
          updatedAt: at,
        }
      : crystal,
  )
}

export function createPrecedentFromDocket(
  orgId: string,
  docket: AdjudicationDocketItem,
  scopeRef: string,
  ruling: NonNullable<AdjudicationDocketItem['ruling']>,
  rationale: string,
  at: number,
): HumanPrecedent {
  return {
    id: 'prec-' + sha256Hex(orgId + '|' + docket.id + '|' + at).slice(0, 10),
    orgId,
    docketId: docket.id,
    scopeRef,
    ruling,
    rationale: rationale.trim() || 'Executive adjudication ruling.',
    createdAt: at,
  }
}

export function updateReliabilityMatrix(
  matrix: readonly ReliabilityEntry[],
  family: ModelFamily,
  role: RoleKind,
  taskClass: string,
  correct: boolean,
): ReliabilityEntry[] {
  const index = matrix.findIndex(e => e.family === family && e.role === role && e.taskClass === taskClass)
  if (index === -1) {
    const nextCorrect = correct ? 1 : 0
    return [
      ...matrix,
      {
        family,
        role,
        taskClass,
        correct: nextCorrect,
        total: 1,
        empiricalAccuracy: (nextCorrect + 0.5) / 2, // Jeffreys-smoothed empirical accuracy
      },
    ]
  }
  const existing = matrix[index]
  const nextCorrect = existing.correct + (correct ? 1 : 0)
  const nextTotal = existing.total + 1
  const updated: ReliabilityEntry = {
    ...existing,
    correct: nextCorrect,
    total: nextTotal,
    empiricalAccuracy: (nextCorrect + 0.5) / (nextTotal + 1),
  }
  return [...matrix.slice(0, index), updated, ...matrix.slice(index + 1)]
}
