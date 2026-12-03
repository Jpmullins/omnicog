import { applyRecord, replayJournal } from '../kernel/journal.js'
import type { JournalRecord, JournalSnapshot } from '../kernel/journal.js'
import type { Observation, ObservedAgent, ObservedMessage, ObservedState, StateEvent } from '../shared/observation.js'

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
  for (const record of records) {
    frame = applyRecord(frame, record)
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
        post(record, (event.type === 'evidence.recorded' && event.role) || coordinator,
          event.receipt.id + ' · ' + event.receipt.finding + '\n' + event.receipt.summary, evidenceBoard)
        break
      case 'role.submitted':
      case 'role.failed':
        update(event.role, event.type === 'role.failed' ? 'blocked' : 'complete', record.at)
        post(record, event.role, event.type === 'role.failed' ? event.reason : event.submission.text)
        break
      case 'inference.completed': {
        const role = reservations.get(event.id)!
        reservations.delete(event.id)
        const phase = frame.state.phase
        const outcome = frame.state.outcomes.find(entry => entry.phase === phase && entry.role === role)?.outcome
        update(role, outcome?.kind === 'failure' ? 'blocked' : outcome ? 'complete' : 'interrupted', record.at)
        if (outcome) post(record, role, outcome.kind === 'failure' ? outcome.reason : outcome.text)
        break
      }
      case 'phase.closed':
        post(record, coordinator, 'Closed phase ' + event.phase + '.')
        if (frame.state.status === 'running') {
          for (const id of state.spec.phases[frame.state.phase].participants) update(id, 'queued', record.at)
        }
        break
      case 'run.paused':
      case 'run.canceled':
        post(record, coordinator, event.reason)
        break
      case 'run.resumed':
        post(record, coordinator, 'Resumed saved execution.')
        break
    }
  }
  const decision = state.decision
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
    channels: [{ id: board, name: 'Institution' }, { id: evidenceBoard, name: 'Evidence' }], currentChannel: board,
    deliverable: decision?.verdict === 'approved' && decisionText
      ? { taskId: coordinator, title: 'Institutional decision', text: decisionText, publishedAt: head.at } : undefined,
    stats: { queued: [...agents.values()].filter(agent => agent.state === 'queued').length, workers: agents.size,
      cost: state.spent.costMicros / 1_000_000, alerts: state.reason ? [state.reason] : [] },
  }
}
