import type {
  DisclosedPeerView,
  DissentDossier,
  InternalClaimRecord,
  KnowledgeCrystal,
  LedgerEntry,
  ModelFamily,
  OrgState,
} from '../../kernel/index.js'
import type { OrgSnapshot } from '../../shared/org-protocol.js'

export type QuarantineStatus = {
  active: boolean
  phaseTitle: string
  visibility: string
  label: string
}

export type DecorrelationSummary = {
  distinctFamilies: ModelFamily[]
  effectiveIndependentVotes: number
  claimCount: number
  budgetUsedUsd: number
  budgetMaxUsd: number
  budgetPct: number
}

export type ClaimXRayPair = {
  claim: InternalClaimRecord
  disclosed?: DisclosedPeerView
}

export type CrystalVaultStats = {
  total: number
  valid: number
  amberCracked: number
  tombstoned: number
  totalReuses: number
  totalTokensSaved: number
}

export function computeEffectiveVotesClient(n: number, meanRho: number): number {
  if (n <= 0) return 0
  if (n === 1) return 1
  const rho = Math.max(-1 / (n - 1) + 1e-6, Math.min(1, meanRho))
  return Number(Math.max(1, Math.min(n, n / (1 + (n - 1) * rho))).toFixed(2))
}

const TERMINAL_STATUSES = new Set<OrgState['status']>([
  'verified',
  'rejected',
  'escalated_dissent',
  'aborted_toctou',
  'budget_exhausted',
  'canceled',
])

export function isTerminalRunStatus(status: OrgState['status']): boolean {
  return TERMINAL_STATUSES.has(status)
}

export function deriveQuarantineStatus(state: OrgState): QuarantineStatus {
  const activePhase = state.spec.phases[state.currentPhaseIndex]
  if (isTerminalRunStatus(state.status)) {
    const settledCleanly = state.status === 'verified' || state.status === 'rejected'
    return {
      active: false,
      phaseTitle: activePhase?.title ?? 'Completed',
      visibility: settledCleanly ? 'settled' : state.status,
      label: settledCleanly
        ? 'All phase barriers settled'
        : `Run terminated (${state.status.replace(/_/g, ' ')})`,
    }
  }
  if (state.status === 'queued' || !activePhase) {
    return {
      active: false,
      phaseTitle: activePhase?.title ?? 'Queued',
      visibility: activePhase?.visibility ?? 'queued',
      label: 'Awaiting run start — barriers armed',
    }
  }
  const roundKey = `${activePhase.id}:r${state.round}`
  const alreadyRevealed = roundKey in state.disclosedByPhase || activePhase.id in state.disclosedByPhase
  const blind = activePhase.visibility === 'self_only' && !alreadyRevealed
  return {
    active: blind,
    phaseTitle: activePhase.title,
    visibility: activePhase.visibility,
    label: blind
      ? state.status === 'awaiting_docket'
        ? 'Quarantine Curtain Active (Paused on Executive Docket) — peers strictly isolated'
        : 'Quarantine Curtain Active — peers strictly isolated (0 peer claims visible)'
      : `Barrier Revealed — ${activePhase.visibility.replace(/_/g, ' ')}`,
  }
}

export function deriveDecorrelationSummary(state: OrgState): DecorrelationSummary {
  const distinctFamilies = [...new Set(state.internalClaims.map(c => c.modelFamily))]
  const n = state.internalClaims.length
  const effectiveIndependentVotes = n === 0
    ? 0
    : (state.certificate?.effectiveIndependentVotes ??
      computeEffectiveVotesClient(n, distinctFamilies.length >= 3 ? 0.18 : distinctFamilies.length === 2 ? 0.35 : 0.72))
  const budgetMaxUsd = Math.max(1e-6, state.spec.budget.maxUsd)
  return {
    distinctFamilies,
    effectiveIndependentVotes,
    claimCount: n,
    budgetUsedUsd: state.usage.usd,
    budgetMaxUsd: state.spec.budget.maxUsd,
    budgetPct: Math.min(100, (state.usage.usd / budgetMaxUsd) * 100),
  }
}

export function pairClaimsWithDisclosedViews(state: OrgState): ClaimXRayPair[] {
  const phaseIndexCache = new Map<string, Map<string, DisclosedPeerView>>()
  const lookup = (phaseId: string, round: number, claimId: string): DisclosedPeerView | undefined => {
    const roundKey = `${phaseId}:r${round}`
    const resolvedKey = roundKey in state.disclosedByPhase ? roundKey : phaseId
    let byId = phaseIndexCache.get(resolvedKey)
    if (!byId) {
      byId = new Map()
      const views = state.disclosedByPhase[resolvedKey]
      if (views) {
        for (const v of views) byId.set(v.claimId, v)
      }
      phaseIndexCache.set(resolvedKey, byId)
    }
    return byId.get(claimId)
  }
  return state.internalClaims.map(claim => ({
    claim,
    disclosed: lookup(claim.phaseId, claim.round, claim.claimId),
  }))
}

export function getForkableEntries(entries: readonly LedgerEntry[]): LedgerEntry[] {
  const startEntry = entries.find(e => e.event.type === 'run_started')
  if (!startEntry) return []
  return entries.filter(e => e.seq >= startEntry.seq)
}

export function deriveCrystalVaultStats(crystals: readonly KnowledgeCrystal[]): CrystalVaultStats {
  let valid = 0
  let amberCracked = 0
  let tombstoned = 0
  let totalReuses = 0
  let totalTokensSaved = 0
  for (const c of crystals) {
    if (c.status === 'valid') valid += 1
    else if (c.status === 'amber_cracked') amberCracked += 1
    else tombstoned += 1
    totalReuses += c.reuseCount
    totalTokensSaved += c.tokensSaved
  }
  return { total: crystals.length, valid, amberCracked, tombstoned, totalReuses, totalTokensSaved }
}

export function activeMinorityLifelines(state: OrgState): DissentDossier[] {
  return state.dissentDossiers.filter(d => d.status === 'open' || d.status === 'resolved_minority_won')
}

export function formatForkPointLabel(entry: LedgerEntry): string {
  const ev = entry.event
  switch (ev.type) {
    case 'run_started': return `seq #${entry.seq} · run_started (${ev.artifactRef})`
    case 'phase_started': return `seq #${entry.seq} · phase_started (${ev.phaseId})`
    case 'barrier_revealed': return `seq #${entry.seq} · barrier_revealed (${ev.phaseId})`
    case 'claim_submitted': return `seq #${entry.seq} · claim (${ev.claim.authorAgentId}: ${ev.claim.stance})`
    case 'evidence_recorded': return `seq #${entry.seq} · evidence (${ev.receipt.kind}: ${ev.receipt.passed ? 'PASS' : 'FAIL'})`
    case 'minority_veto_triggered': return `seq #${entry.seq} · minority_veto`
    case 'docket_opened': return `seq #${entry.seq} · docket_opened (${ev.item.reason})`
    case 'docket_resolved': return `seq #${entry.seq} · docket_resolved (${ev.ruling})`
    case 'certificate_issued': return `seq #${entry.seq} · certificate (${ev.certificate.verdict})`
    default: return `seq #${entry.seq} · ${ev.type}`
  }
}

export const EMPTY_ORG_SNAPSHOT: OrgSnapshot = {
  orgs: [],
  runs: [],
  crystals: [],
  precedents: [],
  openDockets: [],
}
