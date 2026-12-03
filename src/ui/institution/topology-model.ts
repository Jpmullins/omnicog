import type {
  DisclosedPeerView,
  EvidenceReceipt,
  InternalClaimRecord,
  LedgerEntry,
  ModelFamily,
  OrganizationCertificate,
  OrgState,
  ShadowComparison,
} from '../../kernel/index.js'
import type { OrgRunDetail } from '../../shared/org-protocol.js'

export type FamilyPalette = {
  label: string
  accent: string
  inkLight: string
  glow: string
  bg: string
  border: string
  badge: string
}

export const MODEL_FAMILY_PALETTE: Record<ModelFamily, FamilyPalette> = {
  anthropic: { label: 'Anthropic', accent: '#c4623d', inkLight: '#8c3b1e', glow: 'rgba(196, 98, 61, 0.16)', bg: '#fdf2ed', border: '#efc8b7', badge: 'ANT' },
  openai: { label: 'OpenAI', accent: '#1d7a59', inkLight: '#13543d', glow: 'rgba(29, 122, 89, 0.16)', bg: '#ecf7f2', border: '#b7dfd0', badge: 'OAI' },
  google: { label: 'Google', accent: '#2f60b5', inkLight: '#1e4285', glow: 'rgba(47, 96, 181, 0.16)', bg: '#eef3fc', border: '#c0d2f3', badge: 'GGL' },
  'open-weight': { label: 'Open-Weight', accent: '#6d4ca8', inkLight: '#4e3180', glow: 'rgba(109, 76, 168, 0.16)', bg: '#f4f0fb', border: '#d5c6ee', badge: 'OPN' },
  custom: { label: 'Custom', accent: '#5a6b62', inkLight: '#36443d', glow: 'rgba(90, 107, 98, 0.14)', bg: '#f0f3ef', border: '#d2dad3', badge: 'CUS' },
}

export type TopologyAgentNode = {
  id: string
  roleId: string
  phaseId: string
  phaseIndex: number
  name: string
  kind: string
  family: ModelFamily
  model: string
  status: 'standby' | 'running' | 'submitted' | 'refuted' | 'failed' | 'skipped'
  stance?: InternalClaimRecord['stance']
  costUsd: number
  totalTokens: number
  latencyMs: number
  receiptIds: string[]
  claim?: InternalClaimRecord
  disclosed?: DisclosedPeerView
  error?: string
  x: number
  y: number
  w: number
  h: number
}

export type TopologyPhaseChamber = {
  phaseId: string
  phaseIndex: number
  title: string
  mode: string
  visibility: string
  status: 'pending' | 'active' | 'settled' | 'skipped'
  quarantineActive: boolean
  barrierRevealed: boolean
  reorgAction?: 'skipped' | 'activated'
  x: number
  y: number
  w: number
  h: number
  agents: TopologyAgentNode[]
}

export type TopologyReceiptNode = {
  receipt: EvidenceReceipt
  x: number
  y: number
  w: number
  h: number
}

export type TopologyConduit = {
  id: string
  kind: 'evidence_pass' | 'evidence_fail' | 'evidence_tamper' | 'barrier_locked' | 'barrier_open' | 'minority_lifeline' | 'certificate_seal'
  d: string
  animated: boolean
  label?: string
}

export type TimelineTick = {
  seq: number
  at: number
  type: LedgerEntry['event']['type']
  shortLabel: string
  tone: 'neutral' | 'barrier' | 'claim' | 'evidence' | 'veto' | 'reorg' | 'cert'
}

export type TopologySnapshot = {
  width: number
  height: number
  activeSeq: number
  maxSeq: number
  isReplaying: boolean
  projectedStatus: OrgState['status']
  chambers: TopologyPhaseChamber[]
  receipts: TopologyReceiptNode[]
  conduits: TopologyConduit[]
  lifelines: { id: string; summary: string; status: string; minorityClaimId: string; receiptIds: string[] }[]
  certificate?: OrganizationCertificate
  shadowComparison?: ShadowComparison
  reorgNotes: { triggerPhaseId: string; targetPhaseId: string; action: 'skipped' | 'activated'; reason: string }[]
  ticks: TimelineTick[]
  sealNode: { x: number; y: number; w: number; h: number }
  docketNode?: { x: number; y: number; w: number; h: number; openCount: number; summary: string }
}

function tickTone(ev: LedgerEntry['event']): TimelineTick['tone'] {
  switch (ev.type) {
    case 'barrier_revealed':
    case 'phase_started':
      return 'barrier'
    case 'claim_submitted':
      return ev.claim.stance === 'refute' ? 'veto' : 'claim'
    case 'evidence_recorded':
      return ev.receipt.oracleIntegrityFlag || !ev.receipt.passed ? 'veto' : 'evidence'
    case 'minority_veto_triggered':
    case 'docket_opened':
    case 'artifact_mutated':
    case 'role_failed':
      return 'veto'
    case 'reorganization_applied':
      return 'reorg'
    case 'certificate_issued':
    case 'docket_resolved':
      return 'cert'
    default:
      return 'neutral'
  }
}

function tickShortLabel(ev: LedgerEntry['event']): string {
  switch (ev.type) {
    case 'run_started': return 'Run started'
    case 'phase_started': return `Phase: ${ev.phaseId}`
    case 'barrier_revealed': return `Barrier revealed (${ev.disclosedCount})`
    case 'claim_submitted': return `${ev.claim.authorAgentId} → ${ev.claim.stance}`
    case 'evidence_recorded': return `Receipt ${ev.receipt.id} (${ev.receipt.passed ? 'PASS' : 'FAIL'})`
    case 'minority_veto_triggered': return 'Minority-Truth Veto'
    case 'docket_opened': return `Docket: ${ev.item.reason}`
    case 'docket_resolved': return `Ruling: ${ev.ruling}`
    case 'reorganization_applied': return `Reorg: ${ev.action} ${ev.targetPhaseId}`
    case 'certificate_issued': return `Cert: ${ev.certificate.verdict}`
    case 'shadow_completed': return `Shadow: ${ev.comparison.verdict}`
    case 'role_failed': return `Fault: ${ev.roleId}`
    case 'run_canceled': return 'Run canceled'
    default: return ev.type
  }
}

function cubicPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(42, Math.abs(x2 - x1) * 0.48)
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
}

function overheadSkipPath(x1: number, y1: number, x2: number, y2: number, ceilingY: number): string {
  return `M ${x1} ${y1} C ${x1 + 36} ${ceilingY}, ${x2 - 36} ${ceilingY}, ${x2} ${y2}`
}

/**
 * Pure deterministic layout and point-in-time replay projector for the Institutional Topology Stage.
 * Renders crisp architectural swimlanes (Phase Chambers), Agent Instrument Cards, Scrubbing Barriers,
 * Evidence Receipt Rails, Minority-Truth Lifeline arcs, and Ed25519 Certificate Seals at any ledger seq.
 */
export function buildTopologySnapshot(detail: OrgRunDetail, replaySeq: number | null): TopologySnapshot {
  const { state } = detail
  const sortedEntries = [...detail.entries].sort((a, b) => a.seq - b.seq)
  const maxSeq = sortedEntries.at(-1)?.seq ?? 0
  const isReplaying = replaySeq !== null && replaySeq < maxSeq
  const activeSeq = isReplaying ? Math.max(0, replaySeq) : maxSeq

  const ticks: TimelineTick[] = sortedEntries.map(e => ({
    seq: e.seq,
    at: e.at,
    type: e.event.type,
    shortLabel: tickShortLabel(e.event),
    tone: tickTone(e.event),
  }))

  const visibleEntries = sortedEntries.filter(e => e.seq <= activeSeq)
  const startedPhases = new Set<string>()
  const revealedPhaseRounds = new Set<string>()
  const skippedPhases = new Set<string>()
  const reorgByTarget = new Map<string, 'skipped' | 'activated'>()
  const reorgNotes: TopologySnapshot['reorgNotes'] = []
  const claimsByPhaseRole = new Map<string, InternalClaimRecord>()
  const failedByPhaseRole = new Map<string, string>()
  const receiptsMap = new Map<string, EvidenceReceipt>()
  const lifelines: TopologySnapshot['lifelines'] = []
  let certificate: OrganizationCertificate | undefined
  let shadowComparison: ShadowComparison | undefined
  let openDockets = 0
  let latestDocketSummary = ''
  let canceled = false
  let abortedToctou = false

  // Branch on `sortedEntries.length > 0` (NOT visibleEntries.length) so replaySeq === 0 cleanly shows pre-event state!
  if (sortedEntries.length > 0) {
    const openDocketIds = new Set<string>()
    for (const entry of visibleEntries) {
      const ev = entry.event
      switch (ev.type) {
        case 'phase_started':
          startedPhases.add(ev.phaseId)
          break
        case 'barrier_revealed':
          revealedPhaseRounds.add(`${ev.phaseId}:r${ev.round}`)
          break
        case 'reorganization_applied':
          reorgByTarget.set(ev.targetPhaseId, ev.action)
          if (ev.action === 'skipped') skippedPhases.add(ev.targetPhaseId)
          reorgNotes.push({
            triggerPhaseId: ev.triggerPhaseId,
            targetPhaseId: ev.targetPhaseId,
            action: ev.action,
            reason: ev.reason,
          })
          break
        case 'claim_submitted':
          startedPhases.add(ev.claim.phaseId)
          claimsByPhaseRole.set(`${ev.claim.phaseId}:${ev.claim.authorAgentId}`, ev.claim)
          break
        case 'role_failed':
          startedPhases.add(ev.phaseId)
          failedByPhaseRole.set(`${ev.phaseId}:${ev.roleId}`, ev.error)
          break
        case 'evidence_recorded':
          receiptsMap.set(ev.receipt.id, ev.receipt)
          break
        case 'artifact_mutated':
          abortedToctou = true
          break
        case 'minority_veto_triggered':
          lifelines.push({
            id: ev.dossier.id,
            summary: ev.dossier.summary,
            status: ev.dossier.status,
            minorityClaimId: ev.dossier.minorityClaimId,
            receiptIds: ev.dossier.counterexampleReceiptIds,
          })
          break
        case 'docket_opened':
          openDocketIds.add(ev.item.id)
          latestDocketSummary = ev.item.summary
          break
        case 'docket_resolved':
          openDocketIds.delete(ev.docketId)
          if (ev.ruling === 'uphold_minority' || ev.ruling === 'reject_artifact') {
            for (const l of lifelines) {
              if (l.status === 'open') l.status = 'resolved_minority_won'
            }
          }
          break
        case 'shadow_completed':
          shadowComparison = ev.comparison
          break
        case 'certificate_issued':
          certificate = ev.certificate
          break
        case 'run_canceled':
          canceled = true
          break
        default:
          break
      }
    }
    openDockets = openDocketIds.size
  } else {
    // Fallback ONLY when ledger entries array is empty (e.g. direct OrgState SSR fixtures)
    if (state.status !== 'queued') {
      for (let i = 0; i <= state.currentPhaseIndex && i < state.spec.phases.length; i++) {
        startedPhases.add(state.spec.phases[i].id)
      }
    }
    for (const key of Object.keys(state.disclosedByPhase)) {
      revealedPhaseRounds.add(key.includes(':r') ? key : `${key}:r${state.round}`)
    }
    for (const r of state.reorganizationHistory) {
      reorgByTarget.set(r.targetPhaseId, r.action)
      if (r.action === 'skipped') skippedPhases.add(r.targetPhaseId)
      reorgNotes.push({
        triggerPhaseId: r.triggerPhaseId,
        targetPhaseId: r.targetPhaseId,
        action: r.action,
        reason: r.reason,
      })
    }
    for (const claim of state.internalClaims) {
      claimsByPhaseRole.set(`${claim.phaseId}:${claim.authorAgentId}`, claim)
    }
    for (const [k, list] of Object.entries(state.phaseFailedRoles)) {
      const pid = k.split(':')[0]
      for (const f of list) failedByPhaseRole.set(`${pid}:${f.roleId}`, f.error)
    }
    for (const rec of Object.values(state.evidenceReceipts)) {
      receiptsMap.set(rec.id, rec)
    }
    for (const d of state.dissentDossiers) {
      lifelines.push({
        id: d.id,
        summary: d.summary,
        status: d.status,
        minorityClaimId: d.minorityClaimId,
        receiptIds: d.counterexampleReceiptIds,
      })
    }
    certificate = state.certificate
    shadowComparison = state.shadowComparison
    const open = state.dockets.filter(d => d.status === 'open')
    openDockets = open.length
    latestDocketSummary = open[0]?.summary ?? ''
    canceled = state.status === 'canceled'
    abortedToctou = state.status === 'aborted_toctou'
  }

  const projectedStatus: OrgState['status'] = sortedEntries.length === 0
    ? state.status
    : certificate
      ? certificate.verdict
      : canceled
        ? 'canceled'
        : abortedToctou
          ? 'aborted_toctou'
          : openDockets > 0
            ? 'awaiting_docket'
            : startedPhases.size > 0
              ? 'running'
              : 'queued'

  const runIsEnded = Boolean(certificate) || canceled || abortedToctou

  // Index disclosed peer views from state ONLY if that phase+round barrier has revealed at activeSeq
  const disclosedByClaimId = new Map<string, DisclosedPeerView>()
  for (const views of Object.values(state.disclosedByPhase)) {
    for (const v of views) {
      if (revealedPhaseRounds.has(`${v.phaseId}:r${v.round}`)) {
        disclosedByClaimId.set(v.claimId, v)
      }
    }
  }

  // Geometric layout calculation (guaranteed non-overlapping docketNode + sealNode for any chamber height!)
  const phaseCount = Math.max(1, state.spec.phases.length)
  const chamberW = 246
  const chamberGap = 62
  const padX = 28
  const padTop = 38
  const agentW = 214
  const agentH = 92
  const agentGapY = 18
  const chamberHeaderH = 56

  const maxAgentsInPhase = Math.max(
    1,
    ...state.spec.phases.map(p => p.participants.length),
  )
  const chamberH = chamberHeaderH + maxAgentsInPhase * agentH + Math.max(0, maxAgentsInPhase - 1) * agentGapY + 24

  const hasDocket = openDockets > 0 || lifelines.length > 0
  const docketH = 62
  const docketSealGap = 16
  const sealW = 196
  const sealH = 128
  const rightColH = hasDocket ? docketH + docketSealGap + sealH : sealH
  const rowH = Math.max(chamberH, rightColH)

  const sealX = padX + phaseCount * chamberW + phaseCount * chamberGap
  const rightColTop = padTop + Math.max(0, Math.floor((rowH - rightColH) / 2))
  const docketY = rightColTop
  const sealY = hasDocket ? docketY + docketH + docketSealGap : rightColTop

  const receiptsList = [...receiptsMap.values()]
  const receiptRailY = padTop + rowH + 46
  const receiptW = 204
  const receiptH = 58
  const receiptGap = 14
  const receiptRowWidth = receiptsList.length > 0
    ? padX * 2 + receiptsList.length * receiptW + (receiptsList.length - 1) * receiptGap
    : 0

  const totalWidth = Math.max(980, sealX + sealW + padX, receiptRowWidth)
  const totalHeight = receiptsList.length > 0 ? receiptRailY + receiptH + 30 : padTop + rowH + 42

  const chambers: TopologyPhaseChamber[] = []
  const agentNodeByClaimId = new Map<string, TopologyAgentNode>()
  const allAgentNodes: TopologyAgentNode[] = []

  for (let pIdx = 0; pIdx < state.spec.phases.length; pIdx++) {
    const phase = state.spec.phases[pIdx]
    const cx = padX + pIdx * (chamberW + chamberGap)
    const cy = padTop
    const skipped = skippedPhases.has(phase.id)
    const revealed = [...revealedPhaseRounds].some(k => k.startsWith(phase.id + ':r'))
    const started = startedPhases.has(phase.id)
    const status: TopologyPhaseChamber['status'] = skipped
      ? 'skipped'
      : revealed
        ? 'settled'
        : started && !runIsEnded
          ? 'active'
          : 'pending'
    const quarantineActive = phase.visibility === 'self_only' && started && !revealed && !runIsEnded

    const agents: TopologyAgentNode[] = phase.participants.map((roleId, rIdx) => {
      const role = state.spec.roles.find(r => r.id === roleId)
      const claim = claimsByPhaseRole.get(`${phase.id}:${roleId}`)
      const err = failedByPhaseRole.get(`${phase.id}:${roleId}`)
      const inf = claim ? state.inferenceReceipts[claim.inferenceReceiptId] : undefined
      const ax = cx + Math.floor((chamberW - agentW) / 2)
      const ay = cy + chamberHeaderH + rIdx * (agentH + agentGapY)
      const nodeStatus: TopologyAgentNode['status'] = skipped
        ? 'skipped'
        : err
          ? 'failed'
          : claim
            ? (claim.stance === 'refute' ? 'refuted' : 'submitted')
            : started && !runIsEnded
              ? 'running'
              : 'standby'

      const node: TopologyAgentNode = {
        id: `${phase.id}::${roleId}`,
        roleId,
        phaseId: phase.id,
        phaseIndex: pIdx,
        name: role?.name ?? roleId,
        kind: role?.kind ?? 'worker',
        family: role?.family ?? 'custom',
        model: role?.model ?? 'unknown',
        status: nodeStatus,
        stance: claim?.stance,
        costUsd: inf?.costUsd ?? 0,
        totalTokens: inf ? inf.inputTokens + inf.outputTokens + inf.reasoningTokens : 0,
        latencyMs: inf?.latencyMs ?? 0,
        receiptIds: claim ? [...new Set([...(claim.reproducerReceiptId ? [claim.reproducerReceiptId] : []), ...claim.evidenceReceiptIds])] : [],
        claim,
        disclosed: claim ? disclosedByClaimId.get(claim.claimId) : undefined,
        error: err,
        x: ax,
        y: ay,
        w: agentW,
        h: agentH,
      }
      if (claim) agentNodeByClaimId.set(claim.claimId, node)
      allAgentNodes.push(node)
      return node
    })

    chambers.push({
      phaseId: phase.id,
      phaseIndex: pIdx,
      title: phase.title,
      mode: phase.mode,
      visibility: phase.visibility,
      status,
      quarantineActive,
      barrierRevealed: revealed,
      reorgAction: reorgByTarget.get(phase.id),
      x: cx,
      y: cy,
      w: chamberW,
      h: chamberH,
      agents,
    })
  }

  // Receipt nodes along bottom provenance rail
  const receiptNodes: TopologyReceiptNode[] = receiptsList.map((receipt, idx) => ({
    receipt,
    x: padX + idx * (receiptW + receiptGap),
    y: receiptRailY,
    w: receiptW,
    h: receiptH,
  }))
  const receiptNodeById = new Map(receiptNodes.map(rn => [rn.receipt.id, rn]))

  // Build cubic Bézier provenance & barrier conduits
  const conduits: TopologyConduit[] = []
  const overheadCeilingY = 6

  // 1. Inter-chamber phase barrier conduits
  for (let i = 0; i < chambers.length - 1; i++) {
    const src = chambers[i]
    if (src.status === 'skipped') continue
    let targetIdx = i + 1
    while (targetIdx < chambers.length && chambers[targetIdx].status === 'skipped') {
      targetIdx += 1
    }
    if (targetIdx < chambers.length) {
      const dst = chambers[targetIdx]
      const jumped = targetIdx > i + 1
      const d = jumped
        ? overheadSkipPath(src.x + src.w - 10, src.y, dst.x + 10, dst.y, overheadCeilingY)
        : cubicPath(src.x + src.w, src.y + src.h / 2, dst.x, dst.y + dst.h / 2)
      conduits.push({
        id: `barrier-${src.phaseId}-${dst.phaseId}`,
        kind: src.barrierRevealed ? 'barrier_open' : 'barrier_locked',
        d,
        animated: src.barrierRevealed && dst.status === 'active',
        label: jumped ? 'Reorg Skip' : src.barrierRevealed ? 'Scrubbed' : 'Locked',
      })
    }
  }

  // 2. Last active/non-skipped chamber -> Certificate Seal node (overhead arc when final phase(s) were skipped!)
  const lastNonSkipped = [...chambers].reverse().find(c => c.status !== 'skipped') ?? chambers[chambers.length - 1]
  if (lastNonSkipped) {
    const skippedTrailing = lastNonSkipped.phaseIndex < chambers.length - 1
    const d = skippedTrailing
      ? overheadSkipPath(lastNonSkipped.x + lastNonSkipped.w - 10, lastNonSkipped.y, sealX + 16, sealY, overheadCeilingY)
      : cubicPath(
          lastNonSkipped.x + lastNonSkipped.w,
          lastNonSkipped.y + lastNonSkipped.h / 2,
          sealX,
          sealY + sealH / 2,
        )
    conduits.push({
      id: 'seal-conduit',
      kind: certificate ? 'certificate_seal' : 'barrier_locked',
      d,
      animated: Boolean(certificate),
      label: skippedTrailing ? 'Reorg Skip → Seal' : undefined,
    })
  }

  // 3. Evidence Receipt -> Agent links
  for (const agent of allAgentNodes) {
    for (const recId of agent.receiptIds) {
      const rn = receiptNodeById.get(recId)
      if (!rn) continue
      const rx = rn.x + rn.w / 2
      const ry = rn.y
      const ax = agent.x + agent.w / 2
      const ay = agent.y + agent.h
      const midY = (ry + ay) / 2
      conduits.push({
        id: `ev-${recId}-${agent.id}`,
        kind: rn.receipt.oracleIntegrityFlag
          ? 'evidence_tamper'
          : rn.receipt.passed
            ? 'evidence_pass'
            : 'evidence_fail',
        d: `M ${rx} ${ry} C ${rx} ${midY}, ${ax} ${midY}, ${ax} ${ay}`,
        animated: !rn.receipt.passed || Boolean(rn.receipt.oracleIntegrityFlag),
      })
    }
  }

  // 4. Executive Docket node (non-overlapping above seal) + Minority-Truth Lifeline bypass arc
  let docketNode: TopologySnapshot['docketNode']
  if (hasDocket) {
    docketNode = {
      x: sealX,
      y: docketY,
      w: sealW,
      h: docketH,
      openCount: openDockets,
      summary: latestDocketSummary || lifelines[0]?.summary || 'Minority-Truth Escalation',
    }
    for (const ll of lifelines) {
      const refAgent = agentNodeByClaimId.get(ll.minorityClaimId)
      if (refAgent) {
        const sx = refAgent.x + refAgent.w
        const sy = refAgent.y + 18
        const tx = docketNode.x
        const ty = docketNode.y + docketNode.h / 2
        conduits.push({
          id: `lifeline-${ll.id}`,
          kind: 'minority_lifeline',
          d: `M ${sx} ${sy} C ${sx + 80} ${Math.max(8, sy - 65)}, ${tx - 80} ${Math.max(8, ty - 45)}, ${tx} ${ty}`,
          animated: true,
          label: 'Minority-Truth Lifeline',
        })
      }
    }
  }

  return {
    width: totalWidth,
    height: totalHeight,
    activeSeq,
    maxSeq,
    isReplaying,
    projectedStatus,
    chambers,
    receipts: receiptNodes,
    conduits,
    lifelines,
    certificate,
    shadowComparison,
    reorgNotes,
    ticks,
    sealNode: { x: sealX, y: sealY, w: sealW, h: sealH },
    docketNode,
  }
}
