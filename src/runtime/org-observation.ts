import { applyRecord, replayJournal } from '../kernel/journal.js'
import type { JournalRecord, JournalSnapshot } from '../kernel/journal.js'
import { usageKeys } from '../kernel/spec.js'
import type { Observation, ObservedAgent, ObservedMessage, ObservedState, StateEvent } from '../shared/observation.js'
import type { InstitutionObservation } from '../shared/institution-observation.js'

const coordinator = 'institution:coordinator'
const board = 'institution'
const evidenceBoard = 'evidence'

export function projectOrganization(records: JournalRecord[], expectedHead?: string): Observation {
  const { head, state } = replayJournal(records, expectedHead)
  const startedAt = records[0].at
  const agents = new Map<string, ObservedAgent>(state.spec.roles.map(role => [role.id, {
    id: role.id, name: role.name, group: role.kind, state: 'queued', model: role.model,
    role: role.kind, kind: role.kind === 'author' ? 'worker' : 'verifier', joinedAt: startedAt,
  }]))
  const states: StateEvent[] = [...agents.values()].map(agent => ({
    at: startedAt, agent: agent.id, state: agent.state, model: agent.model,
  }))
  const messages: ObservedMessage[] = []
  const reservations = new Map<string, string>()
  let frame: JournalSnapshot | undefined
  const governance: InstitutionObservation = {
    startedAt, journalHead: head.hash, specHash: state.specHash, artifact: state.artifact, approvalRule: state.spec.adjudication,
    forkedFrom: state.forkedFrom,
    budget: state.spec.budget, spending: [], evidence: [], dissent: [],
    phases: state.spec.phases.map((phase, index) => ({
      id: phase.id, kind: phase.kind, visibility: phase.visibility, participants: phase.participants.length,
      openedAt: index === 0 ? startedAt : undefined,
    })),
    memory: [...(state.memory ?? [])],
  }

  function update(role: string, next: ObservedState, at: number) {
    const agent = agents.get(role)!
    if (agent.state === next) return
    agent.state = next
    states.push({ at, agent: role, state: next, model: agent.model })
  }
  function post(record: JournalRecord, from: string, text: string, channel = board) {
    messages.push({ id: 'org-' + record.sequence, at: record.at,
      from, author: agents.get(from)?.name ?? 'Institution', channel, text })
  }
  function rememberDissent(record: JournalRecord, role: string, outcome: JournalSnapshot['state']['outcomes'][number]['outcome'] | undefined) {
    if (outcome?.kind !== 'assessment' || outcome.verdict === 'approve') return
    governance.dissent.push({ sequence: record.sequence, at: record.at, reviewer: agents.get(role)!.name,
      verdict: outcome.verdict, text: outcome.text, evidence: outcome.evidence })
  }
  for (const record of records) {
    const spending = frame?.state.spent
    const previousPhase = frame?.state.phase
    frame = applyRecord(frame, record)
    const spent = frame.state.spent
    if (!spending || usageKeys.some(unit => spending[unit] !== spent[unit])) {
      governance.spending.push({ at: record.at, total: spent })
    }
    const event = record.event
    switch (event.type) {
      case 'run.opened':
        post(record, coordinator, event.objective)
        break
      case 'budget.reserved':
        reservations.set(event.id, event.role)
        update(event.role, 'running', record.at)
        break
      case 'budget.settled': {
        const role = reservations.get(event.id)!
        reservations.delete(event.id)
        if (![...reservations.values()].includes(role)) update(role, 'queued', record.at)
        break
      }
      case 'input.checked':
      case 'evidence.recorded':
        governance.evidence.push({ id: event.receipt.id, kind: event.receipt.kind, at: record.at,
          finding: event.receipt.finding, summary: event.receipt.summary, sourceHash: event.receipt.sourceHash,
          independentCheck: event.type === 'input.checked' })
        post(record, (event.type === 'evidence.recorded' && event.role) || coordinator,
          event.receipt.id + ' · ' + event.receipt.finding + '\n' + event.receipt.summary, evidenceBoard)
        break
      case 'role.submitted':
      case 'role.failed':
        update(event.role, event.type === 'role.failed' ? 'blocked' : 'complete', record.at)
        if (event.type === 'role.submitted') rememberDissent(record, event.role, event.submission)
        post(record, event.role, event.type === 'role.failed' ? event.reason : event.submission.text)
        break
      case 'inference.completed': {
        const role = reservations.get(event.id)!
        reservations.delete(event.id)
        const phase = frame.state.phase
        const outcome = frame.state.outcomes.find(entry => entry.phase === phase && entry.role === role)?.outcome
        rememberDissent(record, role, outcome)
        update(role, outcome?.kind === 'failure' ? 'blocked' : outcome ? 'complete' : 'interrupted', record.at)
        if (outcome) post(record, role, outcome.kind === 'failure' ? outcome.reason : outcome.text)
        break
      }
      case 'phase.closed':
        governance.phases[previousPhase!].closedAt = record.at
        post(record, coordinator, 'Closed phase ' + event.phase + '.')
        if (frame.state.status === 'running') {
          governance.phases[frame.state.phase].openedAt = record.at
          for (const id of state.spec.phases[frame.state.phase].participants) update(id, 'queued', record.at)
        }
        if (frame.state.status === 'awaiting-adjudication' && frame.state.docket) {
          const { id, proposed } = frame.state.docket
          governance.docket = { id, openedAt: record.at, verdict: proposed.verdict === 'rejected' ? 'rejected' : 'inconclusive', evidence: proposed.evidence }
          post(record, coordinator, 'Opened a human adjudication docket.')
        }
        break
      case 'docket.resolved':
        if (governance.docket) governance.docket.resolution = {
          at: record.at, operator: event.operator, ruling: event.ruling, rationale: event.rationale,
        }
        post(record, coordinator, event.rationale)
        break
      case 'run.paused':
      case 'run.canceled':
        if (event.type === 'run.canceled' && governance.docket && !governance.docket.resolution) governance.docket.canceledAt = record.at
        post(record, coordinator, event.reason)
        break
      case 'run.resumed':
        post(record, coordinator, 'Resumed saved execution.')
        break
    }
  }
  const decision = state.decision
  if (decision) governance.decision = { ...decision, at: head.at }
  const decisionText = decision && [
    'Decision: ' + decision.verdict,
    'Basis: ' + decision.reason,
    'Approvals: ' + decision.approvals + ' across ' + decision.families + ' model families',
    'Evidence: ' + (decision.evidence.join(', ') || 'none cited'),
    'Artifact SHA-256: ' + state.artifact.sha256,
  ].join('\n')
  if (decisionText) {
    messages.push({ id: 'org-verdict', at: head.at, from: coordinator, author: 'Institution', channel: board, text: decisionText })
  }
  return {
    id: head.run, title: state.spec.name, source: 'recorded', live: false, updatedAt: head.at,
    agents: [...agents.values()], messages, states,
    institution: governance,
    channels: [{ id: board, name: 'Institution' }, { id: evidenceBoard, name: 'Evidence' }], currentChannel: board,
    deliverable: decision?.verdict === 'approved' && decisionText
      ? { taskId: coordinator, title: 'Institutional decision', text: decisionText, publishedAt: head.at } : undefined,
    stats: { queued: [...agents.values()].filter(agent => agent.state === 'queued').length, workers: agents.size,
      cost: state.spent.costMicros / 1_000_000, alerts: state.reason ? [state.reason] : [] },
  }
}
