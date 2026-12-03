import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { hashJson } from '../src/kernel/canonical.js'
import { parseRecord, readJournalLines, replayJournal } from '../src/kernel/journal.js'
import { reduceOrg } from '../src/kernel/reducer.js'
import { orgSpecSchema } from '../src/kernel/spec.js'
import { createOrganizationFork, verifyOrganizationFork } from '../src/runtime/org-fork.js'
import { OrgLedger } from '../src/runtime/org-ledger.js'
import { institutionAt } from '../src/shared/institution-observation.js'

const cli = fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url))
const exec = promisify(execFile)
const commandTimeout = 15_000
// Each scenario starts six or more CLI processes serially on native runners.
const scenarioTimeout = 60_000

test('A fork inherits the head-pinned draft once and executes only the counterfactual review', { timeout: scenarioTimeout }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'cie-fork-'))
  const urls = new URL('../../research/experiments/csv-reproduction/', import.meta.url)
  const parentPath = fileURLToPath(new URL('clean.jsonl', urls))
  const artifact = fileURLToPath(new URL('measurements.csv', urls))
  const parent = [...readJournalLines(await readFile(parentPath, 'utf8'))].map(parseRecord)
  const draftClose = parent[4]
  assert.equal(draftClose.event.type, 'phase.closed')
  const seen: string[] = []
  const server = createServer(async (request, response) => {
    const bytes = []
    for await (const chunk of request) bytes.push(chunk)
    const { messages } = JSON.parse(Buffer.concat(bytes).toString())
    seen.push(messages[0].content)
    const content = JSON.stringify({ kind: 'assessment', text: 'The independent total verifies the claim.', verdict: 'approve', evidence: ['independent-total'] })
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'fork-review-request', choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 60, completion_tokens: 20 },
    }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }) })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const config = JSON.parse(await readFile(new URL('organization.json', urls), 'utf8'))
  config.routes[0].endpoint = 'http://127.0.0.1:' + address.port + '/v1'
  config.spec.roles.find((role: { id: string }) => role.id === 'reader').instruction = 'Review the report and cite the exact check.'
  const configuration = join(root, 'run.json')
  const ledgerPath = join(root, 'ledger.sqlite')
  await writeFile(configuration, JSON.stringify(config))
  const run = async (...args: string[]) => JSON.parse((await exec(process.execPath, [cli, 'org', ...args], {
    signal: t.signal, timeout: commandTimeout,
  })).stdout)
  const destination = ['--run', 'counterfactual', '--input', configuration, '--artifact', artifact, '--ledger', ledgerPath]
  const fork = (...args: string[]) => run('fork', '--parent', parentPath, '--head', draftClose.hash, ...destination, '--reason', 'Change the review prompt.', ...args)
  await assert.rejects(run('fork', '--parent', parentPath, '--head', parent[3].hash, ...destination, '--reason', 'Too early.'), /phase boundary/)
  const created = await fork()
  assert.equal(created.forkedFrom.head, draftClose.hash)
  assert.equal(created.spent.inferenceCalls, 1)
  assert.equal(seen.length, 0)
  assert.equal((await fork()).head, created.head)

  const archive = join(root, 'fork.jsonl')
  const recording = join(root, 'fork-recording.json')
  const finished = await run('run', ...destination, '--resume', '--archive', archive, '--recording', recording)
  assert.equal(finished.decision.verdict, 'approved')
  assert.equal(finished.spent.inferenceCalls, 3)
  assert.equal(seen.length, 2)
  assert.ok(seen.every(message => message.includes('kind "assessment"')))
  assert.ok(seen.some(message => message.includes('cite the exact check')))
  assert.equal((await run('verify', '--archive', archive, '--head', finished.head, '--parent', parentPath)).forkedFrom.run, draftClose.run)
  const ledger = new OrgLedger(ledgerPath)
  try {
    assert.equal(ledger.records('counterfactual')[1].event.type, 'input.checked')
    assert.equal(ledger.load('counterfactual')?.head.hash, finished.head)
  } finally { ledger.close() }
  const { observation } = JSON.parse(await readFile(recording, 'utf8'))
  assert.equal(institutionAt(observation.institution, observation.institution.startedAt).forkedFrom?.head, draftClose.hash)
  config.spec.roles.find((role: { id: string }) => role.id === 'analyst').instruction = 'Rewrite the past.'
  await writeFile(configuration, JSON.stringify(config))
  await assert.rejects(fork(), /cannot change roles whose work it inherits/)
})

test('The CLI executes, resumes and independently verifies a compiler-selected charter', { timeout: scenarioTimeout }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'cie-compiled-run-'))
  const fixture = new URL('../../research/experiments/csv-reproduction/', import.meta.url)
  const artifact = fileURLToPath(new URL('measurements.csv', fixture))
  let calls = 0
  const server = createServer(async (request, response) => {
    const bytes = []
    for await (const chunk of request) bytes.push(chunk)
    const { messages } = JSON.parse(Buffer.concat(bytes).toString())
    const author = messages[0].content.includes('kind "claim"')
    const submission = author
      ? { kind: 'claim', text: 'The total is 42.', evidence: ['independent-total'] }
      : { kind: 'assessment', text: 'The deterministic check supports the total.', verdict: 'approve', evidence: ['independent-total'] }
    calls++
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'compiled-run-fixture-' + calls, choices: [{ message: { content: JSON.stringify(submission) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 60, completion_tokens: 20 },
    }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }) })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const { spec: rawSpec, ...config } = JSON.parse(await readFile(new URL('organization.json', fixture), 'utf8'))
  config.routes[0].endpoint = 'http://127.0.0.1:' + address.port + '/v1'
  const spec = orgSpecSchema.parse(rawSpec)
  const alternative = orgSpecSchema.parse({ ...spec, id: 'alternative' })
  const specHash = hashJson(spec)
  const alternativeHash = hashJson(alternative)
  const workload = 'held-out-csv'
  const evidenceProfile = hashJson('csv-total-check')
  const featureProfile = hashJson('pinned-table-context')
  const policy = { version: 1, featureProfile, trainingHash: hashJson('development episodes'), trainingWorkloads: ['development-csv'],
    candidates: [specHash, alternativeHash], profiles: [{ context: 'standard', episodes: 20, ranking: [specHash, alternativeHash] }] }
  const plan = {
    version: 1, workload, evidenceProfile, availableRoutes: ['local'], budget: spec.budget,
    maxP95LatencyMs: 200, maxFalseApproval: 0.05, maxFalseRejection: 0.05,
    routing: { policy, policyHash: hashJson(policy), context: 'standard', featureProfile },
    candidates: [spec, alternative].map((candidate, index) => ({ spec: candidate, calibration: {
      specHash: hashJson(candidate), workload, evidenceProfile, datasetHash: hashJson('independent calibration cases'),
      clean: { count: 200, errors: 0 }, flawed: { count: 200, errors: 0 }, p95LatencyMs: 100, meanCostMicros: 2 - index,
    } })),
  }
  const save = (name: string, data: unknown) => writeFile(join(root, name), JSON.stringify(data))
  await save('plan.json', plan)
  const run = async (...args: string[]) => JSON.parse((await exec(process.execPath, [cli, 'org', ...args], {
    cwd: root, signal: t.signal, timeout: commandTimeout,
  })).stdout)
  const compiled = await run('compile', '--input', 'plan.json', '--report', 'compilation-report.json')
  assert.equal(compiled.specHash, specHash)
  await save('input.json', { ...config, compilation: { plan, planHash: hashJson('different plan') } })
  const destination = ['--run', 'compiled', '--input', 'input.json', '--artifact', artifact, '--ledger', 'ledger.sqlite']
  await assert.rejects(run('run', ...destination), /differs from its pinned digest/)
  assert.equal(calls, 0)
  await save('input.json', { ...config, compilation: { plan, planHash: compiled.planHash } })
  const completed = await run('run', ...destination, '--archive', 'run.jsonl')
  assert.equal(completed.decision.verdict, 'approved')
  assert.deepEqual(completed.compilation, { planHash: compiled.planHash, specHash,
    reportHash: hashJson(JSON.parse(await readFile(join(root, 'compilation-report.json'), 'utf8'))), routing: { policyHash: hashJson(policy), context: 'standard', learned: true } })
  assert.equal((await run('run', ...destination, '--resume')).head, completed.head)
  assert.equal(calls, 3)
  const verify = (...args: string[]) => run('verify', '--archive', 'run.jsonl', '--head', completed.head, ...args)
  assert.deepEqual((await verify('--compilation', 'plan.json')).compilation, completed.compilation)
  const changedPlan = { ...plan, maxP95LatencyMs: 201 }
  await save('changed-plan.json', changedPlan)
  await assert.rejects(verify('--compilation', 'changed-plan.json'), /differs from its pinned digest/)
  await save('input.json', { ...config, compilation: { plan: changedPlan, planHash: hashJson(changedPlan) } })
  await assert.rejects(run('run', ...destination, '--resume'), /configuration or artifact differs/)
  assert.equal(calls, 3)
  const records = [...readJournalLines(await readFile(join(root, 'run.jsonl'), 'utf8'))].map(parseRecord)
  const opening = records[0].event
  assert.equal(opening.type, 'run.opened')
  assert.throws(() => reduceOrg(undefined, { ...opening, compilation: { ...opening.compilation!, specHash: alternativeHash } }), /must match the specification/)
  const parentHead = records.find(record => record.event.type === 'phase.closed')!.hash
  const fork = createOrganizationFork(records, { parentHead, child: 'compiled-fork', spec, rationale: 'Review the same claim again.' })
  const branch = verifyOrganizationFork(records, fork, fork.at(-1)!.hash)
  assert.equal(branch.state.compilation, undefined)
  assert.equal(replayJournal(records, completed.head).state.compilation?.specHash, specHash)
})
