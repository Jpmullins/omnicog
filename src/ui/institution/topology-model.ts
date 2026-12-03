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
  glow: string
  bg: string
  badge: string
}

export const MODEL_FAMILY_PALETTE: Record<ModelFamily, FamilyPalette> = {
  anthropic: { label: 'Anthropic', accent: '#f59e0b', glow: 'rgba(245, 158, 11, 0.28)', bg: 'rgba(245, 158, 11, 0.12)', badge: 'ANT' },
  openai: { label: 'OpenAI', accent: '#10b981', glow: 'rgba(16, 185, 129, 0.28)', bg: 'rgba(16, 185, 129, 0.12)', badge: 'OAI' },
  google: { label: 'Google', accent: '#38bdf8', glow: 'rgba(56, 189, 248, 0.28)', bg: 'rgba(56, 189, 248, 0.12)', badge: 'GGL' },
  'open-weight': { label: 'Open-Weight', accent: '#a78bfa', glow: 'rgba(167, 139, 250, 0.28)', bg: 'rgba(167, 139, 250, 0.12)', badge: 'OPN' },
  custom: { label: 'Custom', accent: '#94a3b8', glow: 'rgba(148, 163, 184, 0.28)', bg: 'rgba(148, 163, 184, 0.12)', badge: 'CUS' },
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

/**
 * Pure deterministic layout and point-in-time replay projector for the Institutional Topology Stage.
 * Renders crisp architectural swimlanes (Phase Chambers), Agent Instrument Cards, Scrubbing Barriers,
 * Evidence Receipt Rails, Minority-Truth Lifeline arcs, and Ed25519 Certificate Seals at any ledger seq.
 */
export function buildTopologySnapshot(detail: OrgRunDetail, replaySeq: number | null): TopologySnapshot {
  const { state, entries } = detail
  const maxSeq = entries.at(-1)?.seq ?? 0
  const isReplaying = replaySeq !== null && replaySeq < maxSeq
  const activeSeq = isReplaying ? Math.max(0, replaySeq) : maxSeq

  const ticks: TimelineTick[] = entries.map(e => ({
    seq: e.seq,
    at: e.at,
    type: e.event.type,
    shortLabel: tickShortLabel(e.event),
    tone: tickTone(e.event),
  }))

  // Project point-in-time state up to activeSeq (or directly from OrgState when entries is empty)
  const visibleEntries = entries.filter(e => e.seq <= activeSeq)
  const startedPhases = new Set<string>()
  const revealedPhases = new Set<string>()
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

  if (visibleEntries.length > 0) {
    const openDocketIds = new Set<string>()
    for (const entry of visibleEntries) {
      const ev = entry.event
      switch (ev.type) {
        case 'phase_started':
          startedPhases.add(ev.phaseId)
          break
        case 'barrier_revealed':
          revealedPhases.add(ev.phaseId)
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
        default:
          break
      }
    }
    openDockets = openDocketIds.size
  } else {
    // Fallback when rendering directly from OrgState without ledger entries (e.g. unit SSR tests)
    for (let i = 0; i <= state.currentPhaseIndex && i < state.spec.phases.length; i++) {
      startedPhases.add(state.spec.phases[i].id)
    }
    for (const key of Object.keys(state.disclosedByPhase)) {
      revealedPhases.add(key.split(':')[0])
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
  }

  // Index disclosed peer views from state (only shown if phase barrier has revealed at activeSeq!)
  const disclosedByClaimId = new Map<string, DisclosedPeerView>()
  for (const views of Object.values(state.disclosedByPhase)) {
    for (const v of views) {
      if (revealedPhases.has(v.phaseId)) disclosedByClaimId.set(v.claimId, v)
    }
  }

  // Geometric layout calculation
  const phaseCount = Math.max(1, state.spec.phases.length)
  const chamberW = 246
  const chamberGap = 62
  const padX = 28
  const padTop = 26
  const agentW = 214
  const agentH = 92
  const agentGapY = 18
  const chamberHeaderH = 56

  const maxAgentsInPhase = Math.max(
    1,
    ...state.spec.phases.map(p => p.participants.length),
  )
  const chamberH = chamberHeaderH + maxAgentsInPhase * agentH + Math.max(0, maxAgentsInPhase - 1) * agentGapY + 24

  const sealW = 196
  const sealH = 128
  const sealX = padX + phaseCount * chamberW + phaseCount * chamberGap
  const sealY = padTop + Math.max(12, Math.floor((chamberH - sealH) / 2))

  const receiptsList = [...receiptsMap.values()]
  const receiptRailY = padTop + chamberH + 46
  const receiptW = 204
  const receiptH = 58
  const receiptGap = 14
  const receiptRowWidth = receiptsList.length > 0
    ? padX * 2 + receiptsList.length * receiptW + (receiptsList.length - 1) * receiptGap
    : 0

  const totalWidth = Math.max(980, sealX + sealW + padX, receiptRowWidth)
  const totalHeight = receiptsList.length > 0 ? receiptRailY + receiptH + 30 : padTop + chamberH + 42

  const chambers: TopologyPhaseChamber[] = []
  const agentNodeByClaimId = new Map<string, TopologyAgentNode>()
  const allAgentNodes: TopologyAgentNode[] = []

  for (let pIdx = 0; pIdx < state.spec.phases.length; pIdx++) {
    const phase = state.spec.phases[pIdx]
    const cx = padX + pIdx * (chamberW + chamberGap)
    const cy = padTop
    const skipped = skippedPhases.has(phase.id)
    const revealed = revealedPhases.has(phase.id)
    const started = startedPhases.has(phase.id)
    const status: TopologyPhaseChamber['status'] = skipped
      ? 'skipped'
      : revealed
        ? 'settled'
        : started
          ? 'active'
          : 'pending'
    const quarantineActive = phase.visibility === 'self_only' && started && !revealed && !certificate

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
            : started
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

  // 1. Inter-chamber phase barrier conduits
  for (let i = 0; i < chambers.length - 1; i++) {
    const src = chambers[i]
    let dst = chambers[i + 1]
    // If next chamber was skipped by bounded reorganization, route around it to the first non-skipped chamber!
    let targetIdx = i + 1
    while (targetIdx < chambers.length && chambers[targetIdx].status === 'skipped') {
      targetIdx += 1
    }
    if (src.status === 'skipped') continue
    if (targetIdx < chambers.length) {
      dst = chambers[targetIdx]
      const x1 = src.x + src.w
      const y1 = src.y + src.h / 2
      const x2 = dst.x
      const y2 = dst.y + dst.h / 2
      const jumped = targetIdx > i + 1
      const d = jumped
        ? `M ${x1} ${src.y + 18} Q ${(x1 + x2) / 2} ${Math.max(4, src.y - 24)} ${x2} ${dst.y + 18}`
        : cubicPath(x1, y1, x2, y2)
      conduits.push({
        id: `barrier-${src.phaseId}-${dst.phaseId}`,
        kind: src.barrierRevealed ? 'barrier_open' : 'barrier_locked',
        d,
        animated: src.barrierRevealed && dst.status === 'active',
        label: jumped ? 'Reorg Skip' : src.barrierRevealed ? 'Scrubbed' : 'Locked',
      })
    }
  }

  // 2. Last active/non-skipped chamber -> Certificate Seal node
  const lastNonSkipped = [...chambers].reverse().find(c => c.status !== 'skipped') ?? chambers[chambers.length - 1]
  if (lastNonSkipped) {
    conduits.push({
      id: 'seal-conduit',
      kind: certificate ? 'certificate_seal' : 'barrier_locked',
      d: cubicPath(
        lastNonSkipped.x + lastNonSkipped.w,
        lastNonSkipped.y + lastNonSkipped.h / 2,
        sealX,
        sealY + sealH / 2,
      ),
      animated: Boolean(certificate),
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

  // 4. Executive Docket node (positioned above seal if open or resolved dockets exist) + Minority-Truth Lifeline bypass arc!
  let docketNode: TopologySnapshot['docketNode']
  if (openDockets > 0 || lifelines.length > 0) {
    docketNode = {
      x: sealX,
      y: Math.max(padTop, sealY - 76),
      w: sealW,
      h: 62,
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
