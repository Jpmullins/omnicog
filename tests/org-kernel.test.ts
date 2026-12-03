import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { hashJson } from '../src/kernel/canonical.js'
import type { EvidenceReceipt, OrgEvent } from '../src/kernel/events.js'
import { readJournalLines, replayJournal } from '../src/kernel/journal.js'
import { canReserve, nextViabilityPause, peerView, reduceOrg } from '../src/kernel/reducer.js'
import type { OrgState } from '../src/kernel/reducer.js'
import { defineOrg, zeroUsage } from '../src/kernel/spec.js'
import { createOrganizationFork, verifyOrganizationFork } from '../src/runtime/org-fork.js'
import { OrgLedger } from '../src/runtime/org-ledger.js'
import { projectOrganization } from '../src/runtime/org-observation.js'
import { readSwarmRecording, swarmRecording } from '../src/shared/recording.js'

const artifact = { ref: 'benchmark/item-01', sha256: 'a'.repeat(64) }
const spec = defineOrg({
  version: 1, id: 'technical-review', name: 'Technical review',
  roles: [
    { id: 'author-a', name: 'Author A', kind: 'author', family: 'a' },
    { id: 'author-b', name: 'Author B', kind: 'author', family: 'b' },
    { id: 'review-a', name: 'Reviewer A', kind: 'reviewer', family: 'a' },
    { id: 'review-b', name: 'Reviewer B', kind: 'reviewer', family: 'b' },
    { id: 'counter', name: 'Independent verifier', kind: 'falsifier', family: 'c' },
  ].map(role => ({ ...role, model: 'fixture-' + role.family, route: role.family, instruction: 'Evaluate the supplied artifact.' })),
  phases: [
    { id: 'draft', kind: 'draft', participants: ['author-a', 'author-b'], visibility: 'self-only' },
    { id: 'review', kind: 'review', participants: ['review-a', 'review-b'], visibility: 'anonymized-claims' },
    { id: 'verify', kind: 'falsify', participants: ['counter'], visibility: 'evidence-only' },
  ],
  budget: { ...zeroUsage, inferenceCalls: 5, inputTokens: 100, outputTokens: 50, costMicros: 1200 },
  adjudication: { minimumApprovals: 2, minimumFamilies: 2, requireSupportingEvidence: true },
})
const opened = { type: 'run.opened', spec, artifact, objective: 'Determine whether the result follows from the evidence.' } satisfies OrgEvent
const receipt = (id: string, finding: EvidenceReceipt['finding']): EvidenceReceipt => ({
  id, kind: 'computation', artifactHash: artifact.sha256, sourceHash: 'f'.repeat(64), finding, summary: 'Recomputed totals.',
})
const claim = (role: string, ...evidence: string[]): OrgEvent =>
  ({ type: 'role.submitted', role, submission: { kind: 'claim', text: role + ' first finding', evidence } })
const assess = (role: string, verdict: 'approve' | 'reject' | 'abstain', ...evidence: string[]): OrgEvent =>
  ({ type: 'role.submitted', role, submission: { kind: 'assessment', text: 'Verification finished.', verdict, evidence } })
const close = (phase: string): OrgEvent => ({ type: 'phase.closed', phase })
const start = (...events: OrgEvent[]) => events.reduce<OrgState>(reduceOrg, reduceOrg(undefined, opened))

test('The coordination specification rejects impossible and self-reviewing protocols', () => {
  const draft = spec.phases[0]
  assert.throws(() => defineOrg({ ...spec, phases: [{ ...draft, visibility: 'anonymized-claims' }, ...spec.phases.slice(1)] }), /blind draft/)
  const review = spec.phases[1]
  const phases = [draft, { ...review, participants: ['author-a', 'review-b'] }, spec.phases[2]]
  assert.throws(() => defineOrg({ ...spec, phases }), /corresponding kind/)
  assert.throws(() => defineOrg({
    ...spec, roles: spec.roles.map(role => ({ ...role, family: 'a' })),
  }), /eligible reviewer families/)
  assert.throws(() => defineOrg({ ...spec, roles: [...spec.roles, spec.roles[0]] }), /unique/)
})

test('Blind phases isolate current submissions and private receipts, and the next phase sees anonymized claims', () => {
  const draft = start(
    { type: 'evidence.recorded', receipt: receipt('public', 'supports') },
    { type: 'evidence.recorded', role: 'author-a', receipt: receipt('private-a', 'supports') },
    claim('author-a', 'private-a'),
  )
  const view = peerView(draft, 'author-b')
  assert.deepEqual(view.claims, [])
  assert.deepEqual(view.evidence.map(entry => entry.id), ['public'])
  assert.throws(() => peerView(draft, 'review-a'), /does not participate/)
  assert.throws(() => reduceOrg(draft, claim('author-b', 'private-a')), /unavailable evidence/)
  assert.throws(() => reduceOrg(draft, close('draft')), /Wait for every role/)
  assert.throws(() => reduceOrg(draft, claim('author-a')), /already completed/)
  const review = reduceOrg(reduceOrg(draft, claim('author-b', 'public')), close('draft'))
  const later = peerView(review, 'review-a')
  assert.deepEqual(later.evidence.map(entry => entry.id), ['public', 'private-a'])
  assert.deepEqual(later.claims.map(entry => entry.slot), [1, 2])
  assert.ok(later.claims.every(entry => Object.keys(entry).sort().join(' ') === 'evidence slot text'))
  const firstAssessed = reduceOrg(review, assess('review-a', 'approve', 'public'))
  assert.deepEqual(peerView(firstAssessed, 'review-b'), peerView(review, 'review-b'))
})

test('Checked packets collapse duplicate draft citations without forwarding authorship or unchecked evidence', () => {
  const packetSpec = defineOrg({ ...spec, budget: { ...spec.budget, toolCalls: 3 }, phases: [
    spec.phases[0], { ...spec.phases[1], visibility: 'evidence-packets' }, { ...spec.phases[2], visibility: 'evidence-packets' },
  ] })
  const inputs: OrgEvent[] = [
    { type: 'input.checked', receipt: receipt('support', 'supports') },
    { type: 'input.checked', receipt: receipt('conflict', 'contradicts') },
    { type: 'input.checked', receipt: receipt('uncited', 'inconclusive') },
    { type: 'evidence.recorded', receipt: receipt('unchecked', 'supports') },
    { type: 'evidence.recorded', role: 'author-a', receipt: { ...receipt('private-a', 'supports'), summary: 'Author A says to approve.' } },
  ]
  const draft = inputs.reduce<OrgState>(reduceOrg, reduceOrg(undefined, { ...opened, spec: packetSpec }))
  const first = claim('author-a', 'support', 'private-a', 'unchecked')
  const second = claim('author-b', 'support', 'conflict')
  assert.equal(peerView(reduceOrg(draft, first), 'author-b').packets, undefined)
  const review = [first, second, close('draft')].reduce<OrgState>(reduceOrg, draft)
  const reordered = [second, first, close('draft')].reduce<OrgState>(reduceOrg, draft)
  const view = peerView(review, 'review-a')
  assert.deepEqual(view, peerView(reordered, 'review-b'))
  assert.deepEqual(view.claims, [])
  assert.deepEqual(view.packets, [
    { artifactHash: artifact.sha256, finding: 'contradicts', receiptId: 'conflict' },
    { artifactHash: artifact.sha256, finding: 'supports', receiptId: 'support' },
  ])
  assert.deepEqual(view.evidence.map(entry => entry.id), ['support', 'conflict', 'uncited'])
  assert.throws(() => reduceOrg(review, assess('review-a', 'approve', 'unchecked')), /unavailable evidence/)
  const falsify = [assess('review-a', 'approve', 'support'), assess('review-b', 'approve', 'support'), close('review')]
    .reduce<OrgState>(reduceOrg, review)
  assert.deepEqual(peerView(falsify, 'counter').packets, view.packets)
  const result = reduceOrg(reduceOrg(falsify, assess('counter', 'reject', 'conflict')), close('verify'))
  assert.equal(result.decision?.verdict, 'rejected')
  assert.deepEqual(result.decision?.evidence, ['conflict'])
})

test('Directed draft sharing restricts claims, private receipts, and checked packets on the verified replay path', t => {
  const review = { ...spec.phases[1], draftSources: { 'review-a': ['author-b'], 'review-b': [] } }
  const verify = { ...spec.phases[2], visibility: 'evidence-packets', draftSources: { counter: ['author-a'] } }
  const directed = { ...spec, budget: { ...spec.budget, toolCalls: 2 }, phases: [spec.phases[0], review, verify] }
  const charter = defineOrg(directed)
  const withSources = (draftSources: Record<string, string[]>) => defineOrg({ ...directed, phases: [spec.phases[0], { ...review, draftSources }, verify] })
  assert.throws(() => withSources({ 'review-a': ['author-a'], counter: [] }), /every participant/)
  assert.throws(() => withSources({ 'review-a': ['author-a', 'author-a'], 'review-b': [] }), /distinct author IDs/)
  assert.throws(() => withSources({ 'review-a': ['review-b'], 'review-b': [] }), /blind draft phase/)
  assert.throws(() => defineOrg({ ...directed, phases: [spec.phases[0], { ...review, visibility: 'evidence-only' }, verify] }), /post-draft claim/)

  const ledger = new OrgLedger(':memory:')
  t.after(() => ledger.close())
  let head: string | null = null
  let command = 0
  const append = (event: OrgEvent) => {
    head = ledger.append({ run: 'directed', command: `event-${++command}`, expectedHead: head, at: command, event }).hash
  }
  append({ ...opened, spec: charter })
  append({ type: 'input.checked', receipt: receipt('check-a', 'supports') })
  append({ type: 'input.checked', receipt: receipt('check-b', 'supports') })
  append({ type: 'evidence.recorded', role: 'author-a', receipt: receipt('private-a', 'supports') })
  append({ type: 'evidence.recorded', role: 'author-b', receipt: receipt('private-b', 'supports') })
  append(claim('author-a', 'private-a', 'check-a'))
  append(claim('author-b', 'private-b', 'check-b'))
  append(close('draft'))
  const cutoff = head!

  const reviewing = ledger.load('directed')!.state
  assert.deepEqual(peerView(reviewing, 'review-a').claims, [{ slot: 1, text: 'author-b first finding', evidence: ['private-b', 'check-b'] }])
  assert.deepEqual(peerView(reviewing, 'review-a').evidence.map(entry => entry.id), ['check-a', 'check-b', 'private-b'])
  assert.deepEqual(peerView(reviewing, 'review-b').claims, [])
  assert.deepEqual(peerView(reviewing, 'review-b').evidence.map(entry => entry.id), ['check-a', 'check-b'])
  assert.throws(() => append(assess('review-a', 'approve', 'private-a')), /unavailable evidence/)
  assert.throws(() => append(assess('review-b', 'approve', 'private-b')), /unavailable evidence/)
  append(assess('review-a', 'approve', 'private-b'))
  append(assess('review-b', 'approve', 'check-a'))
  append(close('review'))

  const records = ledger.records('directed')
  const stage = replayJournal(records).state
  const view = peerView(stage, 'counter')
  assert.deepEqual(view.packets?.map(packet => packet.receiptId), ['check-a'])
  assert.deepEqual(view.evidence.map(entry => entry.id), ['check-a', 'check-b'])
  const recording = readSwarmRecording(JSON.stringify(swarmRecording(projectOrganization(records))))
  assert.deepEqual(recording.observation.institution?.phases[1].draftSources, review.draftSources)
  assert.deepEqual(recording.observation.institution?.phases[2].draftSources, verify.draftSources)

  const alternative = withSources({ 'review-a': ['author-a'], 'review-b': ['author-b'] })
  const fork = createOrganizationFork(records, { parentHead: cutoff, child: 'alternate', spec: alternative, rationale: 'Audit the alternative draft routes.' })
  const forked = verifyOrganizationFork(records, fork, fork.at(-1)!.hash).state
  assert.deepEqual(peerView(forked, 'review-a').claims.map(entry => entry.evidence), [['private-a', 'check-a']])
  assert.deepEqual(peerView(forked, 'review-b').claims.map(entry => entry.evidence), [['private-b', 'check-b']])
  assert.deepEqual(peerView(reviewing, 'review-b').claims, [])
})

test('Adjudication requires a supported quorum and retains a grounded minority veto', () => {
  const review = start(
    { type: 'evidence.recorded', receipt: receipt('public', 'supports') },
    claim('author-a'),
    claim('author-b'),
    close('draft'),
  )
  assert.throws(() => reduceOrg(review, assess('review-a', 'approve')), /requires a supporting/)
  assert.throws(() => reduceOrg(review, { type: 'evidence.recorded', role: 'review-b', receipt: {
    ...receipt('obsolete', 'supports'), artifactHash: 'b'.repeat(64),
  } }), /different artifact revision/)
  const veto = reduceOrg(reduceOrg(reduceOrg(review, assess('review-a', 'approve', 'public')),
    assess('review-b', 'approve', 'public')), close('review'))
  assert.deepEqual(peerView(veto, 'counter').claims, [])
  const approved = reduceOrg(reduceOrg(veto, assess('counter', 'abstain')), close('verify'))
  assert.deepEqual(approved.decision, { verdict: 'approved', reason: 'quorum', approvals: 2, families: 2, evidence: ['public'] })
  const withCounterexample = reduceOrg(veto, { type: 'evidence.recorded', role: 'counter', receipt: receipt('recomputed', 'contradicts') })
  const rejected = reduceOrg(reduceOrg(withCounterexample, assess('counter', 'reject', 'recomputed')), close('verify'))
  assert.deepEqual(rejected.decision, { verdict: 'rejected', reason: 'counterexample', approvals: 2, families: 2, evidence: ['recomputed'] })
  assert.throws(() => reduceOrg(veto, assess('counter', 'approve', 'public')), /falsifier cannot approve/)
})

test('A human docket preserves checked contradictions and permits dismissal of a model-only counterexample with independent support', () => {
  const escalated = reduceOrg(undefined, { ...opened, spec: defineOrg({ ...spec,
    budget: { ...spec.budget, toolCalls: 1 },
    adjudication: { ...spec.adjudication, humanReview: 'counterexample' },
  }) })
  const state = [
    { type: 'input.checked', receipt: receipt('supports', 'supports') } as const,
    claim('author-a'), claim('author-b'), close('draft'),
    assess('review-a', 'approve', 'supports'), assess('review-b', 'approve', 'supports'), close('review'),
    { type: 'evidence.recorded', role: 'counter', receipt: receipt('dissent', 'contradicts') } as const,
    assess('counter', 'reject', 'dissent'), close('verify'),
  ].reduce<OrgState>(reduceOrg, escalated)
  assert.equal(state.status, 'awaiting-adjudication')
  assert.equal(state.docket?.proposed.reason, 'counterexample')
  assert.equal(state.decision, undefined)
  const event = { type: 'docket.resolved', docket: state.docket!.id, operator: 'independent-operator',
    ruling: 'dismiss-counterexample', rationale: 'The claim of a contradiction did not reproduce.' } as const
  assert.throws(() => reduceOrg(state, { ...event, docket: 'd'.repeat(64) }), /no longer open/)
  const ruling = reduceOrg(state, event)
  assert.equal(ruling.decision?.verdict, 'approved')
  assert.equal(ruling.decision?.reason, 'human-adjudication')
  assert.deepEqual(ruling.decision?.evidence, ['supports'])
  assert.throws(() => reduceOrg(ruling, event), /no longer open/)
})

test('A failed assignment completes its role and leaves the remaining reviewers able to vote', () => {
  const partial = start({ type: 'role.failed', role: 'author-a', reason: 'Model unavailable.' }, claim('author-b'), close('draft'))
  const review = reduceOrg(partial, { type: 'role.failed', role: 'review-a', reason: 'Model unavailable.' })
  const withEvidence = reduceOrg(review, { type: 'evidence.recorded', role: 'review-b', receipt: receipt('local-check', 'supports') })
  const reviewed = reduceOrg(reduceOrg(withEvidence, assess('review-b', 'approve', 'local-check')), close('review'))
  const finished = reduceOrg(reduceOrg(reviewed, assess('counter', 'abstain')), close('verify'))
  assert.equal(finished.decision?.reason, 'insufficient-quorum')
  assert.equal(finished.decision?.approvals, 1)
})

test('Viability rules use settled results and pause once per signal without weakening adjudication', () => {
  const guarded = defineOrg({ ...spec, viability: { phaseFailureLimit: 1, phaseDissentLimit: 1, burn: { unit: 'inferenceCalls', basisPoints: 6000 } } })
  const limit = { ...zeroUsage, inferenceCalls: 1 }
  const first = reduceOrg(undefined, { ...opened, spec: guarded })
  const draft = [claim('author-a'), claim('author-b'), close('draft')].reduce<OrgState>(reduceOrg, first)
  const two = reduceOrg(reduceOrg(draft, { type: 'budget.reserved', id: 'a', role: 'review-a', limit, requestHash: '1'.repeat(64) }),
    { type: 'budget.reserved', id: 'b', role: 'review-b', limit })
  const response = { usage: limit, accounting: 'measured', type: 'inference.completed' } as const
  const receipt = (role: 'a' | 'b') => ({ provider: role, model: 'fixture-' + role, durationMs: 50, requestHash: '1'.repeat(64) })
  assert.throws(() => reduceOrg(two, { ...response, id: 'a', receipt: { ...receipt('a'), requestHash: '2'.repeat(64) },
    result: { kind: 'failure', reason: 'Invalid response.' } }), /does not match its reserved model and operation/)
  const failure = reduceOrg(two, { ...response, id: 'a', receipt: receipt('a'), result: { kind: 'failure', reason: 'Invalid response.' } })
  assert.equal(nextViabilityPause(failure), undefined)
  const settled = reduceOrg(failure, { ...response, id: 'b', receipt: receipt('b'), result: {
    kind: 'report', submission: { kind: 'assessment', verdict: 'reject', text: 'Unresolved concern.', evidence: [] },
  } })
  const pause = nextViabilityPause(settled)!
  assert.deepEqual(pause, { phase: 'review', signals: [
    { kind: 'phase-failures', count: 1, limit: 1 }, { kind: 'phase-dissent', count: 1, limit: 1 },
  ] })
  assert.equal(canReserve(settled, limit), false)
  assert.throws(() => reduceOrg(settled, close('review')), /required viability pause/)
  assert.throws(() => reduceOrg(settled, { type: 'viability.paused', ...pause, signals: pause.signals.slice(0, 1) }), /differs/)
  const paused = reduceOrg(settled, { type: 'viability.paused', ...pause })
  assert.equal(paused.status, 'paused')
  assert.deepEqual(paused.reserved, zeroUsage)
  const resumed = reduceOrg(paused, { type: 'run.resumed' })
  assert.equal(nextViabilityPause(resumed), undefined)
  assert.deepEqual(resumed.outcomes, settled.outcomes)
  const last = reduceOrg(resumed, close('review'))
  assert.equal(nextViabilityPause(last), undefined)
  assert.equal(reduceOrg(reduceOrg(last, assess('counter', 'abstain')), close('verify')).decision?.verdict, 'inconclusive')
})

test('Budget reservations bind completed and concurrent work and preserve measured overage', () => {
  const requested = { ...zeroUsage, inferenceCalls: 1, inputTokens: 60, outputTokens: 25, costMicros: 600 }
  const reserve = (id: string, role: string): OrgEvent => ({ type: 'budget.reserved', role, id, limit: requested })
  const state = start(reserve('first', 'author-a'))
  assert.throws(() => reduceOrg(state, reserve('second', 'author-b')), /exceed the remaining/)
  assert.throws(() => reduceOrg(state, claim('author-a')), /outstanding usage/)
  const measured = { ...requested, inputTokens: 30 }
  const settled = reduceOrg(state, { type: 'budget.settled', id: 'first', accounting: 'measured', usage: measured })
  const second = reduceOrg(settled, reserve('second', 'author-b'))
  assert.equal(second.spent.inputTokens, 30)
  assert.equal(second.reserved.inputTokens, 60)
  assert.throws(() => reduceOrg(second, { type: 'budget.settled', id: 'second', accounting: 'unstarted', usage: measured }),
    /reserved or unstarted/)
  const breach = reduceOrg(second, { type: 'budget.settled', id: 'second', accounting: 'measured', usage: {
    ...requested, inputTokens: 75,
  } })
  assert.equal(breach.status, 'budget-breached')
  assert.equal(breach.spent.inputTokens, 105)
  assert.deepEqual(breach.reserved, zeroUsage)
  assert.throws(() => reduceOrg(breach, reserve('third', 'author-a')), /not accepting/)
})

test('The SQLite ledger handles concurrent heads, command retries, and restart replay', t => {
  const directory = mkdtempSync(join(tmpdir(), 'omnicog-org-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'ledger.sqlite')
  const first = new OrgLedger(path)
  const second = new OrgLedger(path)
  const ready = first.append({ run: 'run', command: 'start', expectedHead: null, event: opened, at: 10 })
  second.load('run')
  const submitted = first.append({ run: 'run', command: 'report', expectedHead: ready.hash, event: claim('author-a'), at: 20 })
  assert.throws(() => second.append({ run: 'run', command: 'report-b', expectedHead: ready.hash, event: claim('author-b') }), /head changed/)
  assert.deepEqual(second.append({ run: 'run', command: 'report', expectedHead: ready.hash, event: claim('author-a') }), submitted)
  assert.throws(() => second.append({ run: 'run', command: 'report', expectedHead: ready.hash, event: claim('author-b') }), /different event/)
  assert.throws(() => second.append({ run: 'run', command: 'early-close', expectedHead: submitted.hash, event: close('draft') }), /Wait for every role/)
  const next = second.append({ run: 'run', command: 'report-b', expectedHead: submitted.hash, event: claim('author-b'), at: 15 })
  assert.equal(next.at, 20)
  assert.equal(next.sequence, 3)
  assert.equal(first.load('run')?.head.hash, next.hash)
  first.close()
  second.close()
  const reopened = new OrgLedger(path)
  try {
    const archived = reopened.export('run', next.hash)
    assert.equal(replayJournal(readJournalLines(archived)).head.hash, next.hash)
    assert.deepEqual(replayJournal(readJournalLines(archived)).state, reopened.load('run')?.state)
    assert.throws(() => replayJournal([...readJournalLines(archived)].slice(0, -1), next.hash), /expected record/)
  } finally {
    reopened.close()
  }
})

test('Journal verification rejects altered records and uses canonical spec digests', t => {
  const ledger = new OrgLedger(':memory:')
  t.after(() => ledger.close())
  const first = ledger.append({ run: 'run', command: 'start', expectedHead: null, event: opened, at: 1 })
  const next = ledger.append({ run: 'run', command: 'report', expectedHead: first.hash, event: claim('author-a'), at: 2 })
  assert.equal(ledger.load('run')?.state.specHash, hashJson(Object.fromEntries(Object.entries(spec).reverse())))
  assert.throws(() => replayJournal([first, { ...next, event: claim('author-b') }]), /hash does not match/)
  assert.throws(() => replayJournal([first, { ...next, id: first.id }]), /duplicate command/)
  assert.throws(() => replayJournal([next, first]), /chain contains/)
})

test('A stored record altered outside the ledger fails verification on reopening', t => {
  const directory = mkdtempSync(join(tmpdir(), 'omnicog-org-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'ledger.sqlite')
  const ledger = new OrgLedger(path)
  const first = ledger.append({ run: 'run', command: 'start', expectedHead: null, event: opened, at: 1 })
  ledger.close()
  const raw = new DatabaseSync(path)
  raw.prepare('UPDATE org_events SET record = ? WHERE run_id = ?').run(
    JSON.stringify({ ...first, event: { ...opened, objective: 'A different artifact objective.' } }), 'run',
  )
  raw.close()
  const reopened = new OrgLedger(path)
  t.after(() => reopened.close())
  assert.throws(() => reopened.load('run'), /hash does not match/)
  assert.throws(() => reopened.export('run'), /hash does not match/)
})

test('The coordination kernel has no dependencies on execution, storage, or UI modules', () => {
  const directory = new URL('../../src/kernel/', import.meta.url)
  const allowed = new Set(['node:crypto', 'zod', '@noble/hashes/sha256', '@noble/hashes/utils'])
  for (const name of readdirSync(directory).filter(name => name.endsWith('.ts'))) {
    const source = readFileSync(new URL(name, directory), 'utf8')
    const imports = [...source.matchAll(/from ['"]([^'"]+)['"]/g)].map(match => match[1])
    assert.ok(imports.every(path => path.startsWith('./') || allowed.has(path)), name)
  }
})
