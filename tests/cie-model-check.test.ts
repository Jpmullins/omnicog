import assert from 'node:assert/strict'
import test from 'node:test'
import { canonicalJson } from '../src/kernel/canonical.js'
import type { EvidenceReceipt, OrgEvent, Submission } from '../src/kernel/events.js'
import { peerView, reduceOrg } from '../src/kernel/reducer.js'
import type { OrgState } from '../src/kernel/reducer.js'
import { defineOrg, usageKeys, zeroUsage } from '../src/kernel/spec.js'

const artifact = { ref: 'pinned-source', sha256: 'a'.repeat(64) }
const source = (id: string, finding: EvidenceReceipt['finding']): EvidenceReceipt =>
  ({ id, kind: 'computation', artifactHash: artifact.sha256, sourceHash: 'b'.repeat(64), finding, summary: 'Reproduced the fixture.' })
const participants = [{ id: 'author', kind: 'author' }, { id: 'review-a', kind: 'reviewer' },
  { id: 'review-b', kind: 'reviewer' }, { id: 'falsifier', kind: 'falsifier' }]
const spec = defineOrg({
  version: 1, id: 'finite-model', name: 'Bounded institutional model',
  roles: participants.map(role => ({ ...role, name: role.id, route: 'fixture', model: 'fixed', family: role.id, instruction: 'Inspect the pinned artifact.' })),
  phases: [
    { id: 'draft', kind: 'draft', visibility: 'self-only', participants: ['author'] },
    { id: 'review', kind: 'review', visibility: 'anonymized-claims', participants: ['review-a', 'review-b'] },
    { id: 'check', kind: 'falsify', visibility: 'evidence-only', participants: ['falsifier'] },
  ],
  budget: { ...zeroUsage, inputTokens: 2, inferenceCalls: 2, toolCalls: 1 },
  adjudication: { minimumApprovals: 2, minimumFamilies: 2, requireSupportingEvidence: true },
})
const limit = { ...zeroUsage, inputTokens: 1, inferenceCalls: 1 }
const submit = (role: string, verdict: 'approve' | 'reject' | 'abstain', ...evidence: string[]): Submission =>
  role === 'author' ? { kind: 'claim', text: 'Independent draft.', evidence } : { kind: 'assessment', verdict, text: 'Review complete.', evidence }

function possibleEvents(state: OrgState): OrgEvent[] {
  const phase = spec.phases[state.phase]
  const events: OrgEvent[] = [
    { type: 'phase.closed', phase: phase.id }, { type: 'phase.closed', phase: 'unrelated-phase' },
    { type: 'run.paused', reason: 'Paused.' }, { type: 'run.resumed' }, { type: 'run.canceled', reason: 'Canceled.' },
  ]
  if (state.phase === 0) events.push(
    { type: 'input.checked', receipt: source('supports', 'supports') },
    { type: 'input.checked', receipt: source('veto', 'contradicts') },
    { type: 'input.checked', receipt: { ...source('stale', 'supports'), artifactHash: 'f'.repeat(64) } },
  )
  if (state.phase === 1) events.push({ type: 'evidence.recorded', role: 'review-a', receipt: source('private', 'supports') })
  for (const role of phase.participants) {
    events.push(
      { type: 'role.failed', role, reason: 'No usable report.' },
      { type: 'role.submitted', role, submission: submit(role, 'abstain') },
      { type: 'role.submitted', role, submission: submit(role, 'approve', 'supports') },
      { type: 'role.submitted', role, submission: submit(role, 'approve', 'private') },
      { type: 'role.submitted', role, submission: submit(role, 'reject', 'veto') },
    )
    if (state.phase === 1) events.push({ type: 'budget.reserved', role, id: role, limit })
  }
  for (const [id, reservation] of state.reservations) {
    events.push(
      { type: 'budget.settled', id, accounting: 'conservative', usage: limit },
      { type: 'budget.settled', id, accounting: 'unstarted', usage: { ...zeroUsage } },
      { type: 'inference.completed', id, accounting: 'measured', usage: { ...limit, inputTokens: 3 },
        receipt: { provider: 'fixture', model: 'fixed', requestHash: artifact.sha256, durationMs: 0 }, result: { kind: 'interrupted' } },
      { type: 'inference.completed', id, accounting: 'measured', usage: limit,
        receipt: { provider: 'fixture', model: 'fixed', requestHash: artifact.sha256, durationMs: 0 },
        result: { kind: 'report', submission: submit(reservation.role, 'approve', 'supports') } },
    )
  }
  return events
}

test('The actual reducer preserves coordination invariants throughout a bounded graph of concurrent event histories', context => {
  const initial = reduceOrg(undefined, { type: 'run.opened', spec, artifact, objective: 'Protect the pinned decision.' })
  const queue: OrgState[] = []
  const seen = new Set<string>()
  let attempted = 0
  let accepted = 0
  const verdicts = new Set<string>()
  function enqueue(state: OrgState) {
    // The fixture uses each role in one phase. Internal insertion order does
    // not affect the invariants under test or enable any candidate event.
    const key = canonicalJson({
      ...state, reason: undefined, outcomes: [...state.outcomes].sort((a, b) => a.role.localeCompare(b.role)),
      decision: state.decision && { ...state.decision, evidence: [...state.decision.evidence].sort() },
      evidence: [...state.evidence].sort(([a], [b]) => a.localeCompare(b)),
      reservations: [...state.reservations].sort(([a], [b]) => a.localeCompare(b)),
    })
    if (seen.has(key)) return
    seen.add(key)
    queue.push(state)
    assert.ok(seen.size < 50_000, 'The bounded state graph unexpectedly grew.')
  }
  enqueue(initial)
  for (let index = 0; index < queue.length; index++) {
    const state = queue[index]
    assert.deepEqual(state.artifact, artifact)
    for (const field of usageKeys) {
      const reserved = [...state.reservations.values()].filter(item => !item.settled).reduce((sum, reservation) => sum + reservation.limit[field], 0)
      assert.equal(state.reserved[field], reserved)
      assert.ok(state.spent[field] >= 0)
      if (state.status !== 'budget-breached') assert.ok(state.spent[field] + state.reserved[field] <= spec.budget[field])
    }
    for (const evidence of state.evidence.values()) assert.equal(evidence.receipt.artifactHash, artifact.sha256)
    for (const { role, outcome } of state.outcomes) {
      const kind = spec.roles.find(candidate => candidate.id === role)?.kind
      if (outcome.kind === 'claim') assert.equal(kind, 'author')
      if (outcome.kind === 'assessment' && outcome.verdict === 'approve') assert.equal(kind, 'reviewer')
    }
    if (state.status === 'running' && state.phase === 1 && !state.outcomes.some(item => item.role === 'review-b')) {
      const view = peerView(state, 'review-b')
      assert.ok(view.evidence.every(item => item.id !== 'private'))
      assert.ok(view.claims.every(item => Object.keys(item).length === 3))
    }
    if (state.decision) {
      verdicts.add(state.decision.verdict)
      if (state.evidence.has('veto')) assert.equal(state.decision.verdict, 'rejected')
      if (state.decision.verdict === 'approved') {
        assert.equal(state.decision.approvals, 2)
        assert.equal(state.decision.families, 2)
        assert.ok(state.decision.evidence.every(id => state.evidence.get(id)?.receipt.finding === 'supports'))
      }
    }
    for (const event of possibleEvents(state)) {
      attempted++
      let next: OrgState
      try { next = reduceOrg(state, event) } catch { continue }
      accepted++
      assert.ok(next.phase >= state.phase)
      if (next.phase > state.phase) {
        assert.ok([...state.reservations.values()].every(reservation => reservation.settled))
        assert.equal(state.outcomes.filter(item => item.phase === state.phase).length, spec.phases[state.phase].participants.length)
      }
      if (state.status === 'budget-breached') assert.equal(next.status, 'budget-breached')
      enqueue(next)
    }
  }
  assert.deepEqual([...verdicts].sort(), ['approved', 'inconclusive', 'rejected'])
  assert.ok(seen.size > 500 && attempted > 10_000)
  context.diagnostic(JSON.stringify({ states: seen.size, candidateTransitions: attempted, admittedTransitions: accepted }))
})
