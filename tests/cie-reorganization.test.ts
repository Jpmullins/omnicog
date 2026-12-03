import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { contentHash, hashJson } from '../src/kernel/canonical.js'
import type { EvidenceReceipt, OrgEvent, ReorganizationPlan, Submission } from '../src/kernel/events.js'
import { makeRecord, readJournalLines, replayJournal } from '../src/kernel/journal.js'
import { reduceOrg } from '../src/kernel/reducer.js'
import { defineOrg, zeroUsage } from '../src/kernel/spec.js'
import { controlRoutesSchema, startOrganizationControl } from '../src/runtime/org-control.js'
import { createOrganizationFork, verifyOrganizationFork } from '../src/runtime/org-fork.js'
import { OrgLedger } from '../src/runtime/org-ledger.js'
import { projectOrganization } from '../src/runtime/org-observation.js'
import { compileReorganization, reorganizationEvidenceProfile, reorganizationInputSchema, reorganizationRegistrySchema } from '../src/runtime/org-reorganization.js'
import { runOrganization } from '../src/runtime/org-runner.js'
import type { ModelRouter } from '../src/runtime/org-runner.js'
import { institutionAt } from '../src/shared/institution-observation.js'
import { swarmRecording } from '../src/shared/recording.js'

const artifactText = 'measure,volume\nsource-a,42\n'
const artifact = { ref: 'measurements.csv', sha256: contentHash(artifactText) }
const objective = 'Independently verify the reported volume.'
const checked: EvidenceReceipt = {
  id: 'volume', kind: 'computation', artifactHash: artifact.sha256,
  sourceHash: contentHash('fixture-check'), finding: 'supports', summary: 'The computed total is 42.',
}
const author = { id: 'draft', name: 'Author', kind: 'author', model: 'first', route: 'local', family: 'source', instruction: objective }
const review = (id: string) => ({ ...author, id, name: id, kind: 'reviewer', family: id })
const falsifier = { ...author, id: 'old-check', name: 'Old check', kind: 'falsifier' }
const draft = { id: 'draft', kind: 'draft', visibility: 'self-only', participants: ['draft'] }
const screening = { id: 'screen', kind: 'review', visibility: 'anonymized-claims', participants: ['first-review', 'second-review'] }
const base = defineOrg({
  version: 1, id: 'lab', name: 'Calibration lab', roles: [author, review('first-review'), review('second-review'), falsifier],
  phases: [draft, screening, { id: 'old-final', kind: 'falsify', visibility: 'evidence-only', participants: ['old-check'] }],
  budget: { ...zeroUsage, inputTokens: 100, outputTokens: 40, inferenceCalls: 7, toolCalls: 1 },
  adjudication: { minimumApprovals: 2, minimumFamilies: 2, requireSupportingEvidence: true, humanReview: 'nonapproval' },
})
const target = defineOrg({ ...base, roles: [...base.roles.slice(0, 3), review('tie-review'), { ...falsifier, id: 'new-check', name: 'New check' }],
  phases: [draft, screening, { id: 'tie-break', kind: 'review', visibility: 'evidence-only', participants: ['tie-review'] },
    { id: 'new-final', kind: 'falsify', visibility: 'evidence-only', participants: ['new-check'] }],
  budget: { ...base.budget, inferenceCalls: 5 },
})
const opening = { type: 'run.opened' as const, spec: base, artifact, objective }
const compilation = { specHash: hashJson(target), planHash: hashJson('held-out-plan'), reportHash: hashJson('held-out-report') }
const plan: ReorganizationPlan = { version: 1, planHash: hashJson('plan'), maximumChanges: 1, rules: [{ id: 'split',
  from: hashJson(base), afterPhase: 'screen', trigger: { kind: 'disagreement', minimumPerSide: 1 }, spec: target, compilation }] }
const approve: Submission = { kind: 'assessment', verdict: 'approve', evidence: ['volume'], text: 'The verified total supports the claim.' }
const reject: Submission = { kind: 'assessment', verdict: 'reject', evidence: [], text: 'The reviewer requests another independent check.' }
const draftReport: Submission = { kind: 'claim', evidence: ['volume'], text: 'The measured volume is 42.' }
const limit = { ...zeroUsage, inferenceCalls: 1, inputTokens: 10, outputTokens: 6 }
const usage = { ...limit, inputTokens: 4, outputTokens: 2 }

test('Reorganization preserves closed work, the hard budget and adjudication across restart and counterfactual replay', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'cie-reorganization-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = join(directory, 'run.sqlite')
  const abort = new AbortController()
  const called: string[] = []
  const models: ModelRouter = (role, input) => ({ requestHash: hashJson({ role, input }), limit, async execute() {
    called.push(role.id)
    if (role.id === 'tie-review' && !abort.signal.aborted) abort.abort()
    const report = role.id === 'draft' ? draftReport : role.id === 'second-review' ? reject
      : role.kind === 'falsifier' ? { ...reject, verdict: 'abstain' } : approve
    return { usage: role.id === 'tie-review' && called.filter(id => id === 'tie-review').length === 1 ? { ...zeroUsage, inferenceCalls: 1 } : usage,
      text: JSON.stringify(report), complete: true }
  } })
  const options = { run: 'runtime', spec: base, artifact, artifactText, objective, checks: [checked], concurrency: 1, reorganization: plan, models }
  let ledger = new OrgLedger(store)
  try {
    const paused = await runOrganization(ledger, { ...options, signal: abort.signal })
    assert.equal(paused.state.status, 'paused')
    assert.deepEqual(paused.state.reorganizationHistory, [{ rule: 'split', phase: 'screen', from: hashJson(base), specHash: hashJson(target) }])
    assert.equal(paused.state.outcomes.length, 3)
    assert.equal(paused.state.spent.inferenceCalls, 4)
  } finally { ledger.close() }
  ledger = new OrgLedger(store)
  try {
    await assert.rejects(runOrganization(ledger, { ...options, spec: target, resume: true }), /differs from its original input/)
    const finished = await runOrganization(ledger, { ...options, resume: true })
    assert.equal(finished.state.status, 'complete')
    assert.equal(finished.state.decision?.verdict, 'approved')
    assert.equal(finished.state.specHash, hashJson(target))
    assert.equal(finished.state.spent.inferenceCalls, target.budget.inferenceCalls)
    assert.equal(finished.state.outcomes.find(outcome => outcome.role === 'tie-review')?.outcome.kind, 'assessment')
    assert.equal(finished.state.outcomes.find(outcome => outcome.role === 'new-check')?.outcome.kind, 'failure')
    assert.ok(!called.includes('old-check'))
    const records = ledger.records(options.run, finished.head.hash)
    const change = records.find(record => record.event.type === 'phase.closed' && record.event.reorganization === 'split')!
    const { hash, ...payload } = change
    assert.throws(() => replayJournal([...records.slice(0, change.sequence - 1), makeRecord({ ...payload,
      event: { type: 'phase.closed', phase: 'screen' } })]), /eligible reorganization rule/)
    const projection = swarmRecording(projectOrganization(records)).observation
    assert.equal(institutionAt(projection.institution!, change.at - 1).specHash, hashJson(base))
    assert.equal(institutionAt(projection.institution!, change.at).specHash, hashJson(target))
    assert.equal(institutionAt(projection.institution!, change.at).phases[2].id, 'tie-break')
    assert.equal(projection.agents.find(agent => agent.id === 'old-check')?.state, 'retired')
    assert.equal(projection.agents.find(agent => agent.id === 'tie-review')?.joinedAt, change.at)

    const counterfactual = defineOrg({ ...target, phases: [...target.phases.slice(0, 2), target.phases[3]],
      roles: target.roles.filter(role => role.id !== 'tie-review') })
    const fork = createOrganizationFork(records, { parentHead: hash, child: 'alternative', spec: counterfactual, rationale: 'Skip the tie review.' })
    const child = verifyOrganizationFork(records, fork, fork.at(-1)!.hash)
    assert.equal(child.head.event.type, 'fork.configured')
    assert.equal(child.state.configurationSpecHash, hashJson(counterfactual))
    assert.equal(child.state.reorganizationHistory.length, 1)
    assert.equal(child.state.spent.inferenceCalls, 3)
    assert.equal(child.state.outcomes.length, 3)
    ledger.restore(fork, child.head.hash)
    const completedFork = await runOrganization(ledger, { ...options, run: 'alternative', spec: counterfactual, reorganization: undefined, resume: true })
    assert.equal(completedFork.state.spent.inferenceCalls, 4)
    verifyOrganizationFork(records, ledger.records('alternative'), completedFork.head.hash)

    const retained = createOrganizationFork(records, { parentHead: hash, child: 'retained', spec: target, rationale: 'Retain both checks.' })
    ledger.restore(retained, retained.at(-1)!.hash)
    await runOrganization(ledger, { ...options, run: 'retained', spec: target, reorganization: undefined, resume: true })
    const childRecords = ledger.records('retained')
    const newCutoff = childRecords.find(record => record.event.type === 'phase.closed' && record.event.phase === 'tie-break')!
    const nested = createOrganizationFork(childRecords, { parentHead: newCutoff.hash, child: 'nested', spec: target, rationale: 'Repeat the independent check.' })
    const nestedRun = verifyOrganizationFork(childRecords, nested, nested.at(-1)!.hash)
    assert.equal(nestedRun.state.reorganizationHistory.length, 1)
    assert.equal(nestedRun.state.phase, 3)
    assert.equal(nestedRun.state.spent.inferenceCalls, 4)
  } finally { ledger.close() }
})

test('The reducer selects a budget-burn rule only when its settled phase meets the registered threshold', () => {
  const testPlan: ReorganizationPlan = { ...plan, rules: [{ ...plan.rules[0], id: 'burn',
    trigger: { kind: 'budget-burn', unit: 'inputTokens', plannedBasisPoints: 1_000, excessBasisPoints: 500 } }] }
  const closing: OrgEvent = { type: 'phase.closed', phase: 'screen', reorganization: 'burn' }
  function spent(amount: number) {
    const start = reduceOrg(undefined, { ...opening, reorganization: testPlan })
    const afterDraft: OrgEvent[] = [{ type: 'input.checked', receipt: checked },
      { type: 'budget.reserved', id: 'meter', role: 'draft', limit: { ...limit, inputTokens: amount } },
      { type: 'budget.settled', id: 'meter', accounting: 'conservative', usage: { ...limit, inputTokens: amount } },
      { type: 'role.submitted', role: 'draft', submission: draftReport }, { type: 'phase.closed', phase: 'draft' },
      { type: 'role.submitted', role: 'first-review', submission: approve }, { type: 'role.submitted', role: 'second-review', submission: approve }]
    return afterDraft.reduce(reduceOrg, start)
  }
  assert.throws(() => reduceOrg(spent(14), closing), /eligible reorganization rule/)
  const changed = reduceOrg(spent(15), closing)
  assert.equal(changed.spent.inputTokens, 15)
  assert.equal(changed.specHash, hashJson(target))
  const overBudget = defineOrg({ ...target, budget: { ...target.budget, inputTokens: 14 } })
  const minimum = { ...testPlan, rules: [{ ...testPlan.rules[0], spec: overBudget, compilation: { ...compilation, specHash: hashJson(overBudget) } }] }
  const initiallyBudgeted = reduceOrg(undefined, { ...opening, reorganization: minimum })
  assert.equal(reduceOrg({ ...spent(15), reorganization: initiallyBudgeted.reorganization }, { type: 'phase.closed', phase: 'screen' }).specHash,
    hashJson(base))
  const weaker = defineOrg({ ...target, adjudication: { ...target.adjudication, minimumFamilies: 1 } })
  const raised = defineOrg({ ...target, budget: { ...target.budget, inputTokens: 101 } })
  for (const spec of [weaker, raised]) {
    assert.throws(() => reduceOrg(undefined, { ...opening, reorganization: { ...plan,
      rules: [{ ...plan.rules[0], spec, compilation: { ...compilation, specHash: hashJson(spec) } }] } }), /retain the adjudication policy/)
  }
  const changedViability = defineOrg({ ...target, viability: { phaseFailureLimit: 2 } })
  assert.throws(() => reduceOrg(undefined, { ...opening, reorganization: { ...plan,
    rules: [{ ...plan.rules[0], spec: changedViability, compilation: { ...compilation, specHash: hashJson(changedViability) } }],
  } }), /retain the viability policy/)
})

test('Qualified reorganization works through the CLI and survives control-plane restart with a pinned registry', { timeout: 60_000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'cie-reorganization-entry-points-'))
  const seen: { model: string; url?: string }[] = []
  let block: (() => void) | undefined
  const endpoint = createServer(async (request, response) => {
    const bytes = []
    for await (const chunk of request) bytes.push(chunk)
    const { model, messages } = JSON.parse(Buffer.concat(bytes).toString())
    seen.push({ model, url: request.url })
    if (model === 'tie-fixture' && block) {
      const stopped = block
      block = undefined
      stopped()
      return
    }
    const author = messages[0].content.includes('kind "claim"')
    const report = author ? draftReport : model === 'rejector' ? reject
      : model === 'independent-check' ? { ...reject, verdict: 'abstain' } : approve
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'reorganization-fixture-' + seen.length, choices: [{ message: { content: JSON.stringify(report) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 60, completion_tokens: 25 },
    }))
  })
  await new Promise<void>(resolve => endpoint.listen(0, '127.0.0.1', resolve))
  t.after(() => { endpoint.closeAllConnections(); endpoint.close() })
  const address = endpoint.address()
  assert.ok(address && typeof address !== 'string')
  const routes = controlRoutesSchema.parse(['local', 'alternate'].map(id => ({
    id, kind: 'compatible', endpoint: `http://127.0.0.1:${address.port}/${id}/v1`, inputMicrosPerMillion: 0,
    outputMicrosPerMillion: 0, maxInputTokens: 4096, maxOutputTokens: 256,
  })))
  const initial = defineOrg({ ...base, roles: base.roles.map(role => role.id === 'second-review' ? { ...role, model: 'rejector' } : role),
    budget: { ...base.budget, inputTokens: 32_768, outputTokens: 2_048 } })
  const alternative = defineOrg({ ...target,
    roles: target.roles.map(role => role.id === 'second-review' ? { ...role, model: 'rejector' }
      : role.id === 'tie-review' ? { ...role, model: 'tie-fixture', route: 'alternate' }
        : role.id === 'new-check' ? { ...role, model: 'independent-check', route: 'alternate' } : role),
    budget: { ...initial.budget, inferenceCalls: 6 },
  })
  const trigger = { id: 'split', from: hashJson(initial), afterPhase: 'screen', trigger: { kind: 'disagreement' as const, minimumPerSide: 1 } }
  const evidenceProfile = hashJson('csv-total-v1')
  const scope = reorganizationEvidenceProfile(evidenceProfile, trigger)
  const workload = 'conditional-csv-fix'
  const compilationPlan = { version: 1, workload, evidenceProfile: scope, availableRoutes: routes.map(route => route.id), budget: initial.budget,
    maxP95LatencyMs: 500, maxFalseApproval: 0.05, maxFalseRejection: 0.05, candidates: [{ spec: alternative, calibration: {
      specHash: hashJson(alternative), workload, evidenceProfile: scope, datasetHash: hashJson('independent test cohort'),
      clean: { count: 100, errors: 0 }, flawed: { count: 100, errors: 0 }, p95LatencyMs: 100, meanCostMicros: 0,
    } }] }
  const register = (plan: typeof compilationPlan) => reorganizationInputSchema.parse({ version: 1, evidenceProfile, maximumChanges: 1,
    rules: [{ ...trigger, compilation: { plan, planHash: hashJson(plan) } }] })
  const reorganization = register(compilationPlan)
  const changed = register({ ...compilationPlan, maxP95LatencyMs: 501 })
  assert.throws(() => compileReorganization(initial, register({ ...compilationPlan, evidenceProfile })), /calibrated for the exact reorganization/)
  assert.throws(() => compileReorganization(initial, reorganization, new Set(['local'])), /names unavailable routes/)
  const smallCohort = { ...compilationPlan, candidates: compilationPlan.candidates.map(candidate => ({ ...candidate, calibration: {
    ...candidate.calibration, clean: { count: 65, errors: 0 }, flawed: { count: 65, errors: 0 },
  } })) }
  assert.throws(() => compileReorganization(initial, register(smallCohort)), /No charter qualifies/)
  const config = { spec: initial, artifact, objective, concurrency: 1,
    checks: [{ id: 'volume', kind: 'csv-integer-total', column: 'volume', expected: '42' }] }
  await Promise.all([
    writeFile(join(directory, 'artifact.csv'), artifactText),
    writeFile(join(directory, 'config.json'), JSON.stringify({ ...config, routes, reorganization })),
    writeFile(join(directory, 'reorganization.json'), JSON.stringify(reorganization)),
    writeFile(join(directory, 'changed.json'), JSON.stringify(changed)),
  ])
  const cli = fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url))
  const run = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [cli, 'org', ...args], {
    cwd: directory, timeout: 15_000, signal: t.signal,
  })).stdout)
  const finished = await run('run', '--input', 'config.json', '--artifact', 'artifact.csv', '--run', 'cli', '--ledger', 'cli.sqlite', '--archive', 'cli.jsonl')
  assert.equal(finished.decision.verdict, 'approved')
  assert.equal(finished.reorganizations[0].specHash, hashJson(alternative))
  const verify = (path: string) => run('verify', '--archive', 'cli.jsonl', '--head', finished.head, '--reorganization', path)
  assert.deepEqual((await verify('reorganization.json')).reorganizations, finished.reorganizations)
  await assert.rejects(verify('changed.json'), /reorganization plan or compiler results differ/)
  assert.equal(seen.length, 5)
  assert.ok(seen.some(call => call.model === 'independent-check' && call.url?.startsWith('/alternate/')))

  const token = 'reorganization-control-fixture-key-that-is-long-enough'
  const settings = { path: join(directory, 'service.sqlite'), routes, workers: 1, port: 0, token, credentials: {} }
  const registryFor = (input: typeof reorganization) => reorganizationRegistrySchema.parse({ version: 1, plans: [{ id: 'review-shift', initial, reorganization: input }] })
  let service = await startOrganizationControl({ ...settings, registry: registryFor(reorganization) })
  t.after(async () => { await service.close(); rmSync(directory, { recursive: true, force: true }) })
  const auth = { authorization: 'Bearer ' + token }
  const submit = (request: unknown, key: string) => fetch(service.url + '/v1/runs', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(request),
  })
  const request = { ...config, artifactText, reorganization: 'review-shift' }
  assert.equal((await submit({ ...request, reorganization: 'missing' }, 'missing')).status, 400)
  assert.equal((await submit({ ...request, spec: alternative }, 'incompatible')).status, 400)
  const checkpoint = new Promise<void>(resolve => { block = resolve })
  const admitted = await submit(request, 'qualified-run')
  assert.equal(admitted.status, 202)
  const { id } = await admitted.json()
  const action = (name: string) => fetch(service.url + '/v1/runs/' + id + '/' + name, { method: 'POST', headers: auth })
  async function until(status: string) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = await (await fetch(service.url + '/v1/runs/' + id, { headers: auth })).json()
      if (state.status === status) return state
      await delay(20)
    }
    assert.fail('Expected the institutional status ' + status)
  }
  await checkpoint
  assert.equal((await action('pause')).status, 202)
  const paused = await until('paused')
  assert.equal(paused.reorganizations[0].specHash, hashJson(alternative))
  assert.equal(paused.spent.inferenceCalls, 4)
  await service.close()
  service = await startOrganizationControl({ ...settings, registry: registryFor(changed) })
  assert.equal((await action('resume')).status, 202)
  const drift = await until('failed')
  assert.equal(drift.head, paused.head)
  assert.match(drift.error, /reorganization plan differ/)
  await service.close()
  service = await startOrganizationControl({ ...settings, registry: registryFor(reorganization) })
  assert.equal((await action('resume')).status, 202)
  const complete = await until('complete')
  assert.equal(complete.decision.verdict, 'approved')
  assert.equal(complete.spent.inferenceCalls, 6)
  assert.deepEqual(complete.reorganizations, paused.reorganizations)
  const archive = await fetch(service.url + '/v1/runs/' + id + '/events?head=' + complete.head, { headers: auth })
  const verified = replayJournal(readJournalLines(await archive.text()), complete.head)
  assert.equal(verified.state.specHash, hashJson(alternative))
  assert.deepEqual(verified.state.reorganizationHistory, complete.reorganizations)
})
