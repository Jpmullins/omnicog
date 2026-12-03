import { isSubstantiatingRefutationReceipt } from './adjudicator.js'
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

export function normalizeScopeRef(scope: string): string {
  return scope
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '')
    .toLowerCase()
}

export function scopesOverlap(a: string, b: string): boolean {
  const na = normalizeScopeRef(a)
  const nb = normalizeScopeRef(b)
  if (!na || !nb) return false
  if (na === nb) return true
  const isPrefixBoundary = (prefix: string, full: string) =>
    full.startsWith(prefix + '/') || full.startsWith(prefix + ':') || full.startsWith(prefix + '#')
  return isPrefixBoundary(na, nb) || isPrefixBoundary(nb, na)
}

/**
 * Mints a verification-gated Knowledge Crystal with deterministic cross-run ID deduplication
 * keyed by (orgId, normalizedScopeRef, normalizedPredicate).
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
  const trimmedPredicate = params.claimPredicate.trim()
  const normScope = normalizeScopeRef(params.scopeRef)
  const id = 'crystal-' + sha256Hex(params.orgId + '|' + normScope + '|' + trimmedPredicate.toLowerCase()).slice(0, 12)
  return {
    id,
    orgId: params.orgId,
    scopeRef: params.scopeRef.trim(),
    claimPredicate: trimmedPredicate,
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
 * Amber-cracks any valid Crystal whose pinned artifact hash has mutated (or was deleted when fullSnapshot=true).
 */
export function evaluateArtifactMutations(
  crystals: readonly KnowledgeCrystal[],
  currentHashes: Record<string, string>,
  at: number,
  options: { fullSnapshot?: boolean } = {},
): { crystals: KnowledgeCrystal[]; crackedIds: string[] } {
  const crackedIds: string[] = []
  const next = crystals.map(crystal => {
    if (crystal.status !== 'valid') return crystal
    const mutatedKeys: string[] = []
    for (const [artifact, pinnedHash] of Object.entries(crystal.pinnedArtifactHashes)) {
      if (Object.hasOwn(currentHashes, artifact)) {
        if (currentHashes[artifact] !== pinnedHash) mutatedKeys.push(artifact)
      } else if (options.fullSnapshot) {
        mutatedKeys.push(artifact + ' (deleted)')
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
 * Amber-cracks valid Crystals on an overlapping scopeRef when a new refuting claim backed by a
 * substantiating non-flagged receipt arrives.
 */
export function evaluateEpistemicContradictions(
  crystals: readonly KnowledgeCrystal[],
  newClaim: InternalClaimRecord,
  newReceipts: readonly EvidenceReceipt[],
  at: number,
): { crystals: KnowledgeCrystal[]; crackedIds: string[] } {
  const validRefutingReceipts = newReceipts.filter(isSubstantiatingRefutationReceipt)
  if (newClaim.stance !== 'refute' || validRefutingReceipts.length === 0) {
    return { crystals: [...crystals], crackedIds: [] }
  }
  const receiptIds = validRefutingReceipts.map(r => r.id)
  const crackedIds: string[] = []

  const next = crystals.map(crystal => {
    if (crystal.status !== 'valid') return crystal
    const overlap =
      scopesOverlap(crystal.scopeRef, newClaim.scopeRef) ||
      (newClaim.targetClaimId !== undefined && crystal.id === newClaim.targetClaimId)
    if (!overlap) return crystal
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
        empiricalAccuracy: (nextCorrect + 0.5) / 2,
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
