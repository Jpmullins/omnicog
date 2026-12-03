import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { canonicalJson, contentHash, hashJson } from '../src/kernel/canonical.js'
import type { OrgEvent } from '../src/kernel/events.js'
import { defineOrg, zeroUsage } from '../src/kernel/spec.js'
import { EvidenceMemory } from '../src/runtime/evidence-memory.js'
import { issueOrganizationCertificate, verifyOrganizationCertificate } from '../src/runtime/org-certificate.js'
import { checkInput } from '../src/runtime/org-checks.js'
import type { OrganizationCheck } from '../src/runtime/org-checks.js'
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
  const check = { id: 'check', kind: 'csv-integer-total' as const, column: 'value', expected: String(expected) }
  return checkedJournal(run, ref, artifactText, check)
}

function checkedJournal<Check extends OrganizationCheck>(run: string, ref: string, artifactText: string, check: Check) {
  const artifact = { ref, sha256: contentHash(artifactText) }
  const [receipt] = checkInput(artifact, artifactText, [check])
  const ledger = new OrgLedger(':memory:')
  try {
    const events: OrgEvent[] = [
      { type: 'run.opened', spec, artifact, objective: 'Verify the total.' },
      { type: 'input.checked', receipt },
      { type: 'role.submitted', role: 'author', submission: { kind: 'claim', text: 'Recorded the details.', evidence: [check.id] } },
      { type: 'phase.closed', phase: 'draft' },
      { type: 'role.submitted', role: 'reviewer', submission: { kind: 'assessment', text: 'Verified the result.',
        evidence: [check.id], verdict: receipt.finding === 'supports' ? 'approve' : receipt.finding === 'contradicts' ? 'reject' : 'abstain' } },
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

test('Report memory retains measured counts and applies challenges only to the matching policy', t => {
  const memory = new EvidenceMemory(':memory:')
  t.after(() => memory.close())
  const junit = { kind: 'junit-tests', id: 'tests', minimumExecuted: 1, maximumFailed: 0 } as const
  const sarif = { kind: 'sarif-findings', id: 'analysis', maximumErrors: 0, maximumWarnings: 1 } as const
  const approved = checkedJournal('original-junit', 'tests-a.xml', '<testsuite><testcase/></testsuite>', junit)
  const larger = checkedJournal('larger-junit', 'tests-b.xml', '<testsuite><testcase/><testcase/><testcase><skipped/></testcase></testsuite>', junit)
  const alternative = checkedJournal('strict-junit', 'tests-b.xml', larger.artifactText, { ...junit, minimumExecuted: 2 })
  const report = checkedJournal('approved-sarif', 'findings-a.sarif', '{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"fixture"}},"results":[{"level":"warning"}]}]}', sarif)
  const first = memory.remember(scope, approved, { now: 20 })
  const second = memory.remember(scope, larger, { now: 21 })
  const stricter = memory.remember(scope, alternative, { now: 22 })
  const analysis = memory.remember(scope, report, { now: 23 })
  assert.ok(second.predicate === 'junit-tests' && analysis.predicate === 'sarif-findings')
  assert.deepEqual(second.counts, { executed: 2, failed: 0, skipped: 1 })
  assert.deepEqual(analysis.counts, { runs: 1, errors: 0, warnings: 1 })
  assert.equal(memory.current(scope, 24).length, 4)
  assert.throws(() => memory.remember(scope, { ...approved, check: { ...junit, maximumFailed: 1 } }, { now: 24 }), /independently reproduced/)
  const failed = checkedJournal('failed-junit', 'tests-c.xml', '<testsuite><testcase><failure/></testcase></testsuite>', junit)
  assert.throws(() => memory.remember(scope, failed, { now: 24 }), /required verification receipt/)
  assert.equal(memory.challenge(scope, failed, 24), 2)
  assert.deepEqual(memory.current(scope, 25).map(fact => fact.id).sort(), [analysis.id, stricter.id].sort())
  memory.resolve(scope, second.id, 'Use the complete test report for this release.', 26)
  assert.equal(memory.current(scope, 27).some(fact => fact.id === first.id), false)
  const revised = { ...larger.artifact, sha256: contentHash('updated report') }
  assert.equal(memory.reviseSource(scope.organization, revised, larger.artifact.sha256, 28), 2)
  assert.deepEqual(memory.snapshot(scope, revised, 29).map(fact => fact.id), [analysis.id])
  assert.throws(() => memory.remember(scope, larger, { now: 30 }), /Reconcile the source/)
})

test('Report imports extend an existing CSV memory database without changing its claims or audit', t => {
  const dir = mkdtempSync(join(tmpdir(), 'omnicog-report-memory-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const database = join(dir, 'memory.sqlite')
  const first = new EvidenceMemory(database)
  const csv = first.remember(scope, journal('legacy', 'totals.csv', 42, 42), { now: 20 })
  const audit = first.history(scope.organization)
  first.close()
  const legacy = new DatabaseSync(database)
  try {
    legacy.exec('DROP INDEX org_memory_policy; ALTER TABLE org_memory_claims DROP COLUMN predicate;'
      + 'CREATE INDEX org_memory_subject ON org_memory_claims (organization, subject, column_name, status)')
  } finally { legacy.close() }

  const junit = { kind: 'junit-tests', id: 'tests', minimumExecuted: 1, maximumFailed: 0 } as const
  const report = checkedJournal('recorded-junit', 'results.xml', '<testsuite><testcase/></testsuite>', junit)
  const paths = { artifact: join(dir, 'results.xml'), archive: join(dir, 'report.jsonl'), check: join(dir, 'check.json') }
  writeFileSync(paths.artifact, report.artifactText)
  writeFileSync(paths.archive, report.records.map(record => JSON.stringify(record)).join('\n') + '\n')
  writeFileSync(paths.check, JSON.stringify(junit))
  const imported = JSON.parse(execFileSync(process.execPath, [new URL('../src/daemon/cli.js', import.meta.url).pathname,
    'org', 'memory', 'remember', '--database', database, '--organization', scope.organization, '--subject', scope.subject,
    '--archive', paths.archive, '--head', report.expectedHead, '--artifact', paths.artifact, '--check-file', paths.check,
  ], { encoding: 'utf8' }))
  const restarted = new EvidenceMemory(database)
  t.after(() => restarted.close())
  assert.equal(imported.predicate, 'junit-tests')
  assert.equal(canonicalJson(restarted.current(scope).find(fact => fact.id === csv.id)), canonicalJson(csv))
  assert.deepEqual(restarted.current(scope).find(fact => fact.id === imported.id), imported)
  assert.deepEqual(restarted.history(scope.organization).slice(0, 1), audit)
})

test('Checked npm ranges remain release-specific and source revisions invalidate obsolete evidence', t => {
  const memory = new EvidenceMemory(':memory:')
  t.after(() => memory.close())
  const makeProof = (run: string, ref: string, packageVersion: string, actualRange: string, expectedRange = actualRange) => {
    const packageName = '@fixture/example'
    const text = JSON.stringify({ name: packageName, version: packageVersion, engines: { node: actualRange } })
    const check = { id: 'node', kind: 'npm-node-engine-range', packageName, packageVersion, expectedRange } as const
    return checkedJournal(run, ref, text, check)
  }
  const previous = makeProof('v1', 'release-manifest', '1.0.0', '>=18')
  const fact = memory.remember(scope, previous, { now: 20 })
  assert.ok(fact.predicate === 'npm-node-engine-range')
  assert.equal(fact.packageVersion, '1.0.0')
  assert.equal(fact.nodeRange, '>=18')
  const next = makeProof('v2', 'release-manifest', '2.0.0', '>=20')
  assert.throws(() => memory.remember(scope, next, { now: 21 }), /Reconcile the source version/)
  const differentRelease = makeProof('different-release', 'new-copy', '2.0.0', '>=20', '>=18')
  assert.equal(memory.challenge(scope, differentRelease, 21), 0)
  assert.equal(canonicalJson(memory.current(scope, 21)), canonicalJson([fact]))
  const sameRelease = makeProof('same-release', 'new-copy', '1.0.0', '>=20', '>=18')
  assert.equal(memory.challenge(scope, sameRelease, 22), 1)
  assert.deepEqual(memory.current(scope, 22), [])
  assert.equal(memory.reviseSource(scope.organization, next.artifact, previous.artifact.sha256, 23), 1)
  const current = memory.remember(scope, next, { now: 24 })
  assert.equal(canonicalJson(memory.current(scope, 24)), canonicalJson([current]))
  assert.throws(() => memory.remember(scope, previous, { now: 25 }), /Reconcile the source version/)
})

test('Browser handoff memory separates executions and requires an in-scope count to contest a fact', t => {
  const memory = new EvidenceMemory(':memory:')
  t.after(() => memory.close())
  const source = { path: '/css/css-grid/layout.html', browser: 'chrome', run: '1000000001', revision: 'a'.repeat(40) } as const
  const alternate = { ...source, run: '1000000002' }
  const check = { ...source, id: 'citation', kind: 'wpt-handoff-citation' } as const
  const result = (scope: typeof source | typeof alternate, passed: number, id = 'result') => ({ ...scope, id, result: { s: 'P', c: [passed, 3] } })
  const packet = (records: unknown[], reference = 'result') => JSON.stringify({ claim: { reference, nonpassing: 0 }, records })
  const current = checkedJournal('browser-current', 'current.json', packet([result(source, 3)]), check)
  const accepted = memory.remember(scope, current, { now: 20 })
  assert.ok(accepted.predicate === 'wpt-handoff-citation')
  assert.deepEqual(accepted.scope, source)
  assert.equal(accepted.nonpassing, 0)
  const other = checkedJournal('browser-other', 'other.json', packet([result(alternate, 3)]), { ...check, ...alternate })
  const separate = memory.remember(scope, other, { now: 21 })
  const misplaced = checkedJournal('browser-misplaced', 'misplaced.json', packet([result(alternate, 3), result(source, 3, 'current')]), check)
  assert.throws(() => memory.remember(scope, misplaced, { now: 22 }), /required verification receipt/)
  assert.equal(memory.challenge(scope, misplaced, 22), 0)
  assert.equal(memory.current(scope, 22).length, 2)
  const corrected = checkedJournal('browser-corrected', 'corrected.json', packet([result(source, 2)]), check)
  assert.equal(memory.challenge(scope, corrected, 23), 1)
  assert.equal(canonicalJson(memory.current(scope, 23)), canonicalJson([separate]))

  const absent = packet([result(source, 3)], 'missing')
  assert.equal(checkInput({ ref: 'packet.json', sha256: contentHash(absent) }, absent, [check])[0].finding, 'inconclusive')
  const duplicate = packet([result(source, 3), result(source, 2, 'conflict')])
  assert.throws(() => checkInput({ ref: 'packet.json', sha256: contentHash(duplicate) }, duplicate, [check]), /distinct record IDs and source scopes/)
  assert.throws(() => checkInput(current.artifact, absent, [check]), /pinned artifact digest/)
})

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
  const [stored] = restarted.current(scope, 24)
  assert.ok(stored?.predicate === 'csv-integer-total')
  assert.equal(stored.value, '42')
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
    const [fact] = memory.current(scope, observedAt + 2)
    assert.ok(fact?.predicate === 'csv-integer-total')
    assert.equal(fact.value, String(100 + episode))
    previous = next.artifact.sha256
  }
  assert.equal(memory.history(scope.organization).length, 199)
})
