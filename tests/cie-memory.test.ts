import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { contentHash, hashJson } from '../src/kernel/canonical.js'
import type { OrgEvent } from '../src/kernel/events.js'
import { defineOrg, zeroUsage } from '../src/kernel/spec.js'
import { EvidenceMemory } from '../src/runtime/evidence-memory.js'
import { issueOrganizationCertificate, verifyOrganizationCertificate } from '../src/runtime/org-certificate.js'
import { checkInput } from '../src/runtime/org-checks.js'
import { compileOrganization, orgCompilationSchema } from '../src/runtime/org-compiler.js'
import { OrgLedger } from '../src/runtime/org-ledger.js'
import { charterPolicyTrainingSchema, fitCharterPolicy } from '../src/runtime/org-policy.js'

const scope = { organization: 'institute', subject: 'reported-total' }
const spec = defineOrg({
  version: 1, id: scope.organization, name: 'Institute',
  roles: [
    { id: 'author', kind: 'author' },
    { id: 'reviewer', kind: 'reviewer' },
  ].map(role => ({ ...role, name: role.id, family: 'fixture', model: 'fixture', route: 'fixture', instruction: 'Evaluate the total.' })),
  phases: [
    { id: 'draft', kind: 'draft', visibility: 'self-only', participants: ['author'] },
    { id: 'review', kind: 'review', visibility: 'evidence-only', participants: ['reviewer'] },
  ],
  budget: { ...zeroUsage, toolCalls: 1 },
  adjudication: { minimumApprovals: 1, minimumFamilies: 1, requireSupportingEvidence: true },
})

function journal(run: string, ref: string, value: number, expected: number) {
  const artifactText = 'sample,value\na,' + value + '\n'
  const artifact = { ref, sha256: contentHash(artifactText) }
  const check = { id: 'check', kind: 'csv-integer-total' as const, column: 'value', expected: String(expected) }
  const [receipt] = checkInput(artifact, artifactText, [check])
  const ledger = new OrgLedger(':memory:')
  try {
    const events: OrgEvent[] = [
      { type: 'run.opened', spec, artifact, objective: 'Verify the total.' },
      { type: 'input.checked', receipt },
      { type: 'role.submitted', role: 'author', submission: { kind: 'claim', text: 'Recorded the details.', evidence: ['check'] } },
      { type: 'phase.closed', phase: 'draft' },
      { type: 'role.submitted', role: 'reviewer', submission: { kind: 'assessment', text: 'Verified the result.',
        evidence: ['check'], verdict: value === expected ? 'approve' : 'reject' } },
      { type: 'phase.closed', phase: 'review' },
    ]
    let previous: string | null = null
    for (const [index, event] of events.entries()) {
      previous = ledger.append({ run, command: 'event-' + index, event, expectedHead: previous, at: index + 1 }).hash
    }
    const expectedHead = previous!
    return { artifact, records: ledger.records(run, expectedHead), expectedHead, artifactText, check }
  } finally {
    ledger.close()
  }
}

test('Signed decisions pin the trusted issuer, journal, artifact and validity window', () => {
  const archive = journal('approved', 'report-a', 42, 42)
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const certificate = issueOrganizationCertificate(archive.records, { key: privateKey, expectedHead: archive.expectedHead, issuedAt: 20, expiresAt: 100 })
  const verified = verifyOrganizationCertificate(certificate, { key: publicKey, now: 50,
    artifactHash: archive.artifact.sha256, expectedHead: archive.expectedHead })
  assert.equal(verified.decision.verdict, 'approved')
  assert.equal(verified.evidence[0].id, 'check')
  assert.throws(() => verifyOrganizationCertificate(certificate, { key: publicKey, now: 100 }), /validity period/)
  assert.throws(() => verifyOrganizationCertificate(certificate, { key: publicKey, now: 50, artifactHash: 'f'.repeat(64) }), /different artifact/)
  assert.throws(() => verifyOrganizationCertificate(certificate, { key: generateKeyPairSync('ed25519').publicKey, now: 50 }), /issuer/)
  const tampered = structuredClone(certificate)
  tampered.payload.decision.verdict = 'rejected'
  assert.throws(() => verifyOrganizationCertificate(tampered, { key: publicKey, now: 50 }), /signature/)
  assert.throws(() => issueOrganizationCertificate(archive.records.slice(0, -1), {
    key: privateKey, expectedHead: archive.records.at(-2)!.hash, issuedAt: 20, expiresAt: 100,
  }), /Complete adjudication/)
})

test('Memory verifies source bytes, survives restart and invalidates outdated versions atomically', t => {
  const dir = mkdtempSync(join(tmpdir(), 'omnicog-cie-memory-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const path = join(dir, 'memory.sqlite')
  const original = journal('first', 'report-a', 42, 42)
  const revised = journal('new', 'report-a', 43, 43)
  const memory = new EvidenceMemory(path)
  const first = memory.remember(scope, original, { now: 20 })
  assert.equal(memory.remember(scope, original, { now: 22 }).id, first.id)
  assert.throws(() => memory.remember(scope, { ...original, artifactText: 'tampered' }, { now: 21 }), /pinned artifact/)
  memory.close()
  const restarted = new EvidenceMemory(path)
  t.after(() => restarted.close())
  assert.equal(restarted.current(scope, 24)[0].value, '42')
  assert.throws(() => restarted.remember(scope, revised, { now: 25 }), /Reconcile the source/)
  assert.equal(restarted.reviseSource(scope.organization, revised.artifact, original.artifact.sha256, 25), 1)
  assert.deepEqual(restarted.current(scope, 26), [])
  assert.throws(() => restarted.remember(scope, original, { now: 26 }), /Reconcile the source/)
  const active = restarted.remember(scope, revised, { now: 26, expiresAt: 40 })
  assert.deepEqual(restarted.current(scope, 30).map(fact => fact.id), [active.id])
  assert.deepEqual(restarted.current(scope, 40), [])
  assert.deepEqual(restarted.current({ ...scope, organization: 'other' }, 30), [])
  const history = restarted.history(scope.organization)
  assert.deepEqual(history.map(event => event.event), ['claim.remembered', 'source.revised', 'claim.remembered'])
  assert.throws(() => restarted.history(scope.organization, history[0].hash), /audit head/)
})

test('Independent contradictory findings stay contested until an explicit adjudication', t => {
  const memory = new EvidenceMemory(':memory:')
  t.after(() => memory.close())
  const first = memory.remember(scope, journal('first', 'sheet-a', 42, 42), { now: 20 })
  const rival = memory.remember(scope, journal('rival', 'sheet-b', 43, 43), { now: 21 })
  assert.deepEqual(memory.current(scope, 22), [])
  memory.resolve(scope, rival.id, 'The second sheet is authoritative for this reporting period.', 23)
  assert.deepEqual(memory.current(scope, 24).map(fact => fact.id), [rival.id])
  assert.throws(() => memory.resolve(scope, first.id, 'Reopen.', 25), /contested claim/)
  const challenge = journal('challenge', 'sheet-c', 44, 43)
  assert.equal(memory.challenge(scope, challenge, 26), 1)
  assert.deepEqual(memory.current(scope, 27), [])
  const later = memory.remember(scope, journal('repeat', 'sheet-d', 43, 43), { now: 28 })
  assert.deepEqual(memory.current(scope, 29), [])
  memory.resolve(scope, later.id, 'Records cover the updated period.', 30)
  assert.deepEqual(memory.current(scope, 31).map(fact => fact.id), [later.id])
  assert.deepEqual(memory.history(scope.organization).map(event => event.event),
    ['claim.remembered', 'claim.remembered', 'claim.adjudicated', 'claim.challenged', 'claim.remembered', 'claim.adjudicated'])
})

test('The compiler chooses the lowest-cost qualified configuration and withholds uncalibrated ones', () => {
  const workload = 'technical-reproduction'
  const evidenceProfile = contentHash('tool parity v1')
  const other = defineOrg({ ...spec, id: 'other' })
  const foreign = defineOrg({ ...spec, id: 'foreign', roles: spec.roles.map(role => ({ ...role, route: 'unavailable' })) })
  const record = (configured: typeof spec, meanCostMicros: number, count = 200) => ({
    spec: configured,
    calibration: {
      specHash: hashJson(configured), workload, evidenceProfile, datasetHash: contentHash('calibration'),
      clean: { count, errors: 0 }, flawed: { count, errors: 0 }, p95LatencyMs: 200, meanCostMicros,
    },
  })
  const plan = orgCompilationSchema.parse({
    version: 1, workload, evidenceProfile, availableRoutes: ['fixture'], budget: spec.budget,
    maxP95LatencyMs: 800, maxFalseApproval: 0.05, maxFalseRejection: 0.05,
    candidates: [record(spec, 10), record(other, 5), record(foreign, 1), { spec: defineOrg({ ...spec, id: 'uncalibrated' }) }],
  })
  const selected = compileOrganization(plan)
  assert.equal(selected.selection?.spec.id, 'other')
  assert.deepEqual(selected.assessed.map(candidate => candidate.reasons), [[], [], ['unavailable-route'], ['calibration']])
  assert.equal(compileOrganization({ ...plan, workload: 'new-domain' }).result, 'no-qualified-candidate')
  const underpowered = compileOrganization({ ...plan, candidates: [record(spec, 1, 4)] })
  assert.equal(underpowered.result, 'no-qualified-candidate')
  assert.deepEqual(underpowered.assessed[0].reasons, ['false-approval', 'false-rejection'])
})

test('A pinned learned policy ranks only affordable, calibrated, available charters in an unseen workload', () => {
  const featureProfile = contentHash('phase-observations')
  const evidenceProfile = contentHash('pinned-csvs')
  const expanded = defineOrg({ ...spec, id: 'expanded', budget: { ...spec.budget, toolCalls: 2 } })
  const cheap = hashJson(spec)
  const expensive = hashJson(expanded)
  const training = charterPolicyTrainingSchema.parse({
    version: 1, featureProfile, candidates: [cheap, expensive], minimumEpisodes: 3, shrinkage: 1,
    episodes: [1, 2, 3, 4].map(index => ({ id: hashJson(index), workload: 'training', contexts: [
      { context: 'contested', losses: [{ specHash: cheap, lossMilli: 30 }, { specHash: expensive, lossMilli: 5 }] },
      { context: 'agreed', losses: [{ specHash: cheap, lossMilli: 2 }, { specHash: expensive, lossMilli: 6 }] },
      ...(index === 1 ? [{ context: 'sparse', losses: [{ specHash: cheap, lossMilli: 30 }, { specHash: expensive, lossMilli: 1 }] }] : []),
    ] })),
  })
  assert.throws(() => fitCharterPolicy({ ...training, episodes: Array(4).fill(training.episodes[0]) }), /distinct training episodes/)
  const incomplete = structuredClone(training)
  incomplete.episodes[0].contexts[0].losses[0].specHash = expensive
  assert.throws(() => fitCharterPolicy(incomplete), /all candidates exactly once/)
  const policy = fitCharterPolicy(training)
  assert.deepEqual(policy.profiles.map(profile => profile.context), ['agreed', 'contested'])
  const record = (configured: typeof spec, cost: number) => ({ spec: configured, calibration: {
    specHash: hashJson(configured), workload: 'holdout', evidenceProfile, datasetHash: contentHash('held-out results'),
    clean: { count: 200, errors: 0 }, flawed: { count: 200, errors: 0 }, p95LatencyMs: 100, meanCostMicros: cost,
  } })
  const plan = orgCompilationSchema.parse({
    version: 1, workload: 'holdout', evidenceProfile, availableRoutes: ['fixture'], budget: expanded.budget,
    maxP95LatencyMs: 100, maxFalseApproval: 0.05, maxFalseRejection: 0.05, candidates: [record(spec, 1), record(expanded, 2)],
    routing: { featureProfile, context: 'contested', policy, policyHash: hashJson(policy) },
  })
  const selected = compileOrganization(plan)
  assert.equal(selected.selection?.specHash, expensive)
  assert.equal(selected.routing?.learned, true)
  assert.equal(selected.calibrationAlpha, 0.0125)
  const borderline = { ...plan, candidates: plan.candidates.map(candidate => ({ ...candidate, calibration: {
    ...candidate.calibration!, clean: { count: 65, errors: 0 }, flawed: { count: 65, errors: 0 },
  } })) }
  assert.equal(compileOrganization({ ...borderline, routing: undefined }).result, 'selected')
  assert.equal(compileOrganization(borderline).result, 'no-qualified-candidate')
  assert.throws(() => compileOrganization({ ...plan, candidates: [plan.candidates[0], plan.candidates[0]] }), /single calibration/)
  assert.equal(compileOrganization({ ...plan, budget: spec.budget }).selection?.specHash, cheap)
  assert.equal(compileOrganization({ ...plan, availableRoutes: ['different'] }).result, 'no-qualified-candidate')
  assert.equal(compileOrganization({ ...plan, candidates: [plan.candidates[0], { spec: expanded }] }).selection?.specHash, cheap)
  const sparse = compileOrganization({ ...plan, routing: { ...plan.routing!, context: 'sparse' } })
  assert.equal(sparse.selection?.specHash, cheap)
  assert.equal(sparse.routing?.learned, false)
  assert.throws(() => compileOrganization({ ...plan, workload: 'training' }), /outside the learned policy training/)
  assert.throws(() => compileOrganization({ ...plan, routing: { ...plan.routing!, policyHash: evidenceProfile } }), /pinned digest/)
})

test('One hundred evolving source revisions never return a superseded verification', t => {
  const memory = new EvidenceMemory(':memory:')
  t.after(() => memory.close())
  let previous: string | undefined
  for (let episode = 0; episode < 100; episode++) {
    const next = journal('episode-' + episode, 'changing-measurements', 100 + episode, 100 + episode)
    const observedAt = 1000 + episode * 10
    if (previous) {
      assert.equal(memory.reviseSource(scope.organization, next.artifact, previous, observedAt), 1)
      assert.deepEqual(memory.current(scope, observedAt), [])
    }
    memory.remember(scope, next, { now: observedAt + 1 })
    assert.deepEqual(memory.current(scope, observedAt + 2).map(fact => fact.value), [String(100 + episode)])
    previous = next.artifact.sha256
  }
  assert.equal(memory.history(scope.organization).length, 199)
})
