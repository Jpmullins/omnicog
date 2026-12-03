import type { Observation, ObservedAgent, ObservedMessage, StateEvent } from '../shared/observation.js'
import type { LedgerEntry } from './ledger.js'
import type { OrgSpec } from './types.js'

/**
 * Pure projector turning any hash-chained institutional event stream
 * into Omnicog's native 3D/2D Observatory + time-travel Replay Observation contract.
 */
export function eventsToObservation(
  entries: readonly LedgerEntry[],
  spec: OrgSpec,
  options: { runId: string; live?: boolean; title?: string } = { runId: 'org-run' },
): Observation {
  const agents = new Map<string, ObservedAgent>()
  const states: StateEvent[] = []
  const messages: ObservedMessage[] = []
  const alerts: string[] = []
  let totalCost = 0
  let updatedAt = entries.at(-1)?.at ?? Date.now()
  let deliverable: Observation['deliverable']

  // Seed institutional roster grouped by role kind / model family
  for (const role of spec.roles) {
    agents.set(role.id, {
      id: role.id,
      name: role.name,
      group: role.kind === 'falsifier'
        ? 'Falsification'
        : role.kind === 'adjudicator'
          ? 'Adjudication'
          : 'Lineage: ' + role.family,
      state: 'queued',
      model: role.model,
      executor: role.family,
      role: role.kind,
      kind: role.kind === 'falsifier' || role.kind === 'adjudicator' ? 'verifier' : 'worker',
      joinedAt: entries[0]?.at ?? updatedAt,
    })
  }

  // Add institutional kernel coordinator node
  agents.set('institution-kernel', {
    id: 'institution-kernel',
    name: 'Coordination Kernel (Γ_reg)',
    group: 'Institution',
    state: 'running',
    role: 'coordinator',
    kind: 'verifier',
    joinedAt: entries[0]?.at ?? updatedAt,
  })

  if (spec.shadowBaseline?.enabled) {
    agents.set('shadow-baseline', {
      id: 'shadow-baseline',
      name: 'Shadow Single-Model (' + spec.shadowBaseline.model + ')',
      group: 'Shadow Race',
      state: 'queued',
      model: spec.shadowBaseline.model,
      executor: spec.shadowBaseline.family,
      role: 'shadow',
      kind: 'worker',
      joinedAt: entries[0]?.at ?? updatedAt,
    })
  }

  const pushState = (at: number, agentId: string, state: ObservedAgent['state'], model?: string) => {
    const existing = agents.get(agentId)
    if (existing) existing.state = state
    states.push({ at, agent: agentId, state, model })
  }

  for (const entry of entries) {
    const ev = entry.event
    updatedAt = Math.max(updatedAt, entry.at)

    switch (ev.type) {
      case 'run_started':
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Coordination Kernel',
          channel: 'institution',
          to: 'all',
          text: 'Chartered run on ' + ev.artifactRef + ' — Objective: ' + ev.objective,
        })
        if (spec.shadowBaseline?.enabled) pushState(entry.at, 'shadow-baseline', 'running', spec.shadowBaseline.model)
        break

      case 'phase_started':
        for (const p of ev.participants) pushState(entry.at, p, 'running', agents.get(p)?.model)
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Coordination Kernel',
          channel: 'institution',
          to: 'all',
          text: '[Phase ' + ev.phaseId + ' · ' + ev.visibility + '] Dispatched ' + ev.participants.join(', '),
        })
        break

      case 'barrier_revealed':
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Quarantine Curtain',
          channel: ev.phaseId,
          to: 'all',
          text: '[Barrier Revealed · Round ' + ev.round + '] Disclosed ' + ev.disclosedCount + ' anonymized claim(s) across ' + ev.distinctFamilies.length + ' model family(ies).',
        })
        break

      case 'claim_submitted':
        totalCost += ev.inference.costUsd
        pushState(entry.at, ev.claim.authorAgentId, 'complete', ev.inference.modelSnapshot)
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: ev.claim.authorAgentId,
          author: agents.get(ev.claim.authorAgentId)?.name ?? ev.claim.authorAgentId,
          channel: ev.claim.phaseId,
          to: 'institution-kernel',
          text: '[' + ev.claim.stance.toUpperCase() + ' · ' + ev.claim.scopeRef + '] ' + ev.claim.neutralPremise,
        })
        break

      case 'evidence_recorded':
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Evidence Ledger',
          channel: 'evidence',
          text: '[' + ev.receipt.kind + ' · ' + (ev.receipt.passed ? 'PASS' : 'FAIL') + '] ' + ev.receipt.commandOrUri +
            (ev.receipt.oracleIntegrityFlag ? ' ⚠ ORACLE ALERT: ' + ev.receipt.oracleIntegrityFlag : ''),
        })
        if (ev.receipt.oracleIntegrityFlag) alerts.push('Oracle integrity alert: ' + ev.receipt.oracleIntegrityFlag)
        break

      case 'role_failed':
        totalCost += ev.costUsd ?? 0
        pushState(entry.at, ev.roleId, 'blocked', agents.get(ev.roleId)?.model)
        alerts.push('Role degraded (' + ev.roleId + '): ' + ev.error)
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: ev.roleId,
          author: agents.get(ev.roleId)?.name ?? ev.roleId,
          channel: ev.phaseId,
          to: 'institution-kernel',
          text: 'Role failed (siblings preserved): ' + ev.error,
        })
        break

      case 'minority_veto_triggered':
        alerts.push('⚡ Minority-Truth Veto: ' + ev.dossier.summary)
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Minority Lifeline',
          channel: 'dissent',
          to: 'all',
          text: '⚡ MINORITY-TRUTH VETO frozen against majority (' + ev.dossier.majorityStance + '): ' + ev.dossier.summary,
        })
        break

      case 'docket_opened':
        alerts.push('Adjudication Docket opened: ' + ev.item.reason)
        pushState(entry.at, 'institution-kernel', 'waiting')
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Governance Console',
          channel: 'dissent',
          text: '[Docket ' + ev.item.id + ' · ' + ev.item.reason + '] ' + ev.item.summary,
        })
        break

      case 'docket_resolved':
        pushState(entry.at, 'institution-kernel', 'running')
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'executive',
          author: 'Executive Adjudicator',
          channel: 'dissent',
          to: 'institution-kernel',
          text: '[Precedent · ' + ev.ruling + '] ' + ev.rationale,
        })
        break

      case 'crystal_minted':
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Crystal Vault',
          channel: 'evidence',
          text: '[Crystal Minted · ' + ev.crystal.scopeRef + '] ' + ev.crystal.claimPredicate,
        })
        break

      case 'crystal_cracked':
        alerts.push('Crystal cracked (' + ev.crystalId + '): ' + ev.reason)
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Crystal Vault',
          channel: 'evidence',
          text: '[Crystal Amber-Cracked · ' + ev.crystalId + '] ' + ev.reason,
        })
        break

      case 'artifact_mutated':
        alerts.push('TOCTOU abort: ' + ev.artifactRef + ' mutated (' + ev.expectedPin + ' -> ' + ev.observedPin + ')')
        pushState(entry.at, 'institution-kernel', 'blocked')
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'TOCTOU Guard',
          channel: 'institution',
          to: 'all',
          text: '⚠ ARTIFACT MUTATED: ' + ev.artifactRef + ' drifted from ' + ev.expectedPin + ' to ' + ev.observedPin,
        })
        break

      case 'chaos_fault_injected':
        alerts.push('Chaos drill (' + ev.roleId + ' · ' + ev.faultKind + '): ' + ev.detail)
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Chaos Harness',
          channel: 'institution',
          text: '[Chaos Drill · ' + ev.roleId + ' · ' + ev.faultKind + '] ' + ev.detail,
        })
        break

      case 'run_canceled':
        alerts.push('Run canceled: ' + ev.reason)
        pushState(entry.at, 'institution-kernel', 'blocked')
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Coordination Kernel',
          channel: 'institution',
          to: 'all',
          text: 'Run canceled: ' + ev.reason,
        })
        break

      case 'shadow_completed':
        pushState(entry.at, 'shadow-baseline', ev.comparison.verdict === 'error' ? 'blocked' : 'complete', ev.comparison.modelSnapshot)
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'shadow-baseline',
          author: 'Shadow Single-Model',
          channel: 'shadow',
          text: '[Shadow ' + ev.comparison.verdict + ' · $' + ev.comparison.costUsd.toFixed(4) + '] ' + ev.comparison.outputSummary,
        })
        break

      case 'reorganization_applied': {
        if (ev.action === 'skipped') {
          const targetPhase = spec.phases.find(p => p.id === ev.targetPhaseId)
          for (const participantId of targetPhase?.participants ?? []) {
            pushState(entry.at, participantId, 'retired')
          }
        }
        messages.push({
          id: 'ev-' + entry.seq,
          at: entry.at,
          from: 'institution-kernel',
          author: 'Coordination Kernel',
          channel: 'institution',
          to: 'all',
          text: `[Reorganization ${ev.action.toUpperCase()}] ${ev.targetPhaseId} (${ev.rule}): ${ev.reason}`,
        })
        break
      }

      case 'certificate_issued':
        pushState(entry.at, 'institution-kernel', ev.certificate.verdict === 'verified' ? 'complete' : 'blocked')
        deliverable = {
          taskId: 'certificate',
          title: 'Organization Certificate (' + ev.certificate.verdict.toUpperCase() + ')',
          text: [
            '# Organization Certificate — ' + ev.certificate.verdict.toUpperCase(),
            '',
            '- **Summary:** ' + ev.certificate.summary,
            '- **Distinct Model Families:** ' + ev.certificate.distinctModelFamilies.join(', '),
            '- **Effective Independent Votes ($n_{\\text{eff}}$):** ' + ev.certificate.effectiveIndependentVotes,
            '- **Total USD Spend:** $' + ev.certificate.totalUsage.usd.toFixed(4),
            '- **Evidence Receipts:** ' + ev.certificate.evidenceReceiptIds.length,
            '- **Signature (`' + ev.certificate.signingKeyId + '`):** `' + ev.certificate.signature.slice(0, 24) + '…`',
          ].join('\n'),
          publishedAt: entry.at,
        }
        break

      default:
        break
    }
  }

  const queued = [...agents.values()].filter(a => a.state === 'queued').length
  return {
    id: options.runId,
    title: options.title ?? spec.name,
    source: 'local',
    live: options.live ?? false,
    updatedAt,
    agents: [...agents.values()],
    messages,
    states,
    channels: [
      { id: 'institution', name: 'Institution' },
      { id: 'evidence', name: 'Evidence Ledger' },
      { id: 'dissent', name: 'Minority Dissent & Docket' },
      { id: 'shadow', name: 'Shadow Race' },
      ...spec.phases.map(p => ({ id: p.id, name: p.title })),
    ],
    currentChannel: 'institution',
    deliverable,
    stats: {
      queued,
      workers: spec.roles.length,
      cost: Number(totalCost.toFixed(6)),
      alerts: alerts.length > 0 ? alerts : undefined,
    },
  }
}
