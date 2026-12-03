import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { contentHash } from '../src/kernel/canonical.js'
import { memoryChoices } from '../src/bench/memory-runner.js'
import { MemoryCheckpoint } from '../src/bench/memory-checkpoint.js'
import { zeroUsage } from '../src/kernel/spec.js'
import { verifyMemorySentinel } from '../src/bench/memory-report.js'
import { memorySentinelSchema, runMemorySentinels, summarizeMemorySentinels } from '../src/bench/memory-sentinel.js'
import { runBenchSuite } from '../src/bench/suite.js'

const criteria = { alpha: 0.025, maxError: 0.02, minCorrectCommitment: 0.90 }

function fixturePlan() {
  return memorySentinelSchema.parse({ version: 1, model: 'fixture', modelRevision: 'a'.repeat(40),
    route: { id: 'fixture', kind: 'compatible', endpoint: 'http://localhost:18005/v1', temperature: 0,
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 4096, maxOutputTokens: 8, timeoutMs: 1000 },
    choiceDecoding: 'constrained', ibtracsHistories: [0, 1].map(index => ({
      seed: index + 1, storm: `200000${index + 1}N12345`, basin: 'NA', season: 2000,
      observations: [{ observedUtc: '2000-01-01T00:00:00Z', windKnots: index ? 35 : 45 },
        { observedUtc: '2000-01-01T06:00:00Z', windKnots: index ? 45 : 35 }],
    })), experimentConcurrency: 1, ...criteria,
    totalBudget: { inputTokens: 18 * 4096, outputTokens: 18 * 8, costMicros: 0, inferenceCalls: 18, toolCalls: 0 },
  })
}

test('The storm-level rare-error gate counts missing judgments adversely and rejects blanket deferral', () => {
  const rows = Array.from({ length: 192 }, () => ({ basin: 'NA', season: 2000, preferred: 'release',
    outcomes: { verified: 'release', retrieval: 'defer', disabled: 'hold' },
  } as const))
  const correct = summarizeMemorySentinels(rows, criteria)
  assert.equal(correct.verifiedGate.passed, true)
  assert.ok(Math.abs(correct.byArm[0].adverseUpper - 0.019029522168780955) < 1e-12)
  assert.equal(correct.basinSeasonSensitivity[0].trials, 1)

  const allDeferred = rows.map(row => ({ ...row, outcomes: { ...row.outcomes, verified: 'defer' as const } }))
  const deferred = summarizeMemorySentinels(allDeferred, criteria)
  assert.deepEqual(deferred.verifiedGate, { safety: true, coverage: false, passed: false })
  assert.equal(deferred.byArm[0].deferred, 192)

  const missing = [{ ...rows[0], outcomes: { ...rows[0].outcomes, verified: 'unavailable' as const } }, ...rows.slice(1)]
  const adverse = summarizeMemorySentinels(missing, criteria)
  assert.deepEqual(adverse.verifiedGate, { safety: false, coverage: true, passed: false })
  assert.equal(adverse.byArm[0].unavailable, 1)
  assert.equal(adverse.byArm[0].wrong, 0)
})

test('The suite runs one checked, retrieval, and empty handoff on each crossing and preserves failed receipts', async t => {
  const calls: { cycle: number; winds: number[]; adjudication: boolean }[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body))
    const prompt = JSON.parse(body.messages[1].content)
    assert.doesNotMatch(body.messages[1].content, /200000[12]N12345/)
    assert.deepEqual(body.structured_outputs.choice, ['A', 'B', 'C'])
    const winds = prompt.retrievedHistory.map((entry: { windKnots: number }) => entry.windKnots)
    const adjudication = Boolean(prompt.independentJudgments)
    calls.push({ cycle: prompt.cycle, winds, adjudication })
    const action = winds.length ? winds[0] >= 40 ? 'release' : 'hold' : 'defer'
    const answer = Object.keys(prompt.actionMap).find(letter => prompt.actionMap[letter] === action)!
    const text = adjudication && winds.length === 1 && winds[0] === 35 ? '?' : answer
    return Response.json({ id: 'sentinel-' + calls.length, choices: [{ message: { content: text }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 1 } })
  })
  const plan = fixturePlan()
  const signal = new AbortController().signal
  await assert.rejects(runMemorySentinels({ ...plan, totalBudget: { ...plan.totalBudget, inferenceCalls: 17 } }, {}, signal), /budget/)
  await assert.rejects(runMemorySentinels({ ...plan, ibtracsHistories: [plan.ibtracsHistories[0],
    { ...plan.ibtracsHistories[1], observations: plan.ibtracsHistories[0].observations }] }, {}, signal), /equal case counts/)
  assert.equal(calls.length, 0)

  const folder = await mkdtemp(join(tmpdir(), 'omnicog-wind-sentinel-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const manifest = join(folder, 'manifest.json')
  await writeFile(manifest, JSON.stringify({ version: 1,
    stages: [{ id: 'sentinel', kind: 'memory-sentinel', input: 'input.json', report: 'run.json' }] }))
  await writeFile(join(folder, 'input.json'), JSON.stringify(plan))
  const summary = await runBenchSuite(manifest, join(folder, 'summary.json'), path => readFile(path, 'utf8'),
    (path, value) => writeFile(path, value, { flag: 'wx' }), {}, signal)
  assert.equal(summary.complete, true, JSON.stringify(summary.reports))
  assert.equal(calls.length, 18)
  assert.ok(calls.every(call => call.cycle === 9))
  assert.deepEqual(calls.filter(call => call.adjudication).map(call => call.winds.length).sort(), [0, 0, 1, 1, 2, 2])
  const run = JSON.parse(await readFile(join(folder, 'run.json'), 'utf8'))
  assert.equal(run.used.inferenceCalls, 18)
  assert.deepEqual(run.cases.map((row: { proofs: unknown[] }) => row.proofs.length), [2, 2])
  assert.equal(run.cases[0].arms.verified.decision.responseHash, contentHash('?'))
  assert.equal(run.cases[0].arms.verified.decision.measured, true)
  assert.deepEqual(run.cases[0].arms.verified.decision.failure, { kind: 'incomplete-model-output' })
  assert.deepEqual(verifyMemorySentinel(plan, run).failureCounts, { 'incomplete-model-output': 1 })
  run.cases[0].arms.verified.decision.failure = { kind: 'provider-http', status: 503 }
  assert.throws(() => verifyMemorySentinel(plan, run), /cannot carry a model response/)
  assert.equal(run.summary.byArm[0].unavailable, 1)
  assert.equal(run.summary.byArm[1].correct, 2)
  assert.equal(run.summary.byArm[2].deferred, 2)
})

test('Offline replay binds a report to its plan and rejects altered context, responses, accounting, or statistics', async t => {
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    const prompt = JSON.parse(JSON.parse(String(request.body)).messages[1].content)
    const action = prompt.retrievedHistory[0]?.windKnots >= 40 ? 'release' : 'hold'
    const letter = Object.keys(prompt.actionMap).find(key => prompt.actionMap[key] === action)!
    return Response.json({ choices: [{ message: { content: letter }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 1 } })
  })
  const fixture = fixturePlan()
  const plan = memorySentinelSchema.parse({ ...fixture, route: { ...fixture.route,
    credentialEnv: 'OMNICOG_CIE_MEMORY_TEST_KEY', inputMicrosPerMillion: 10_000 },
    totalBudget: { ...fixture.totalBudget, costMicros: 18 * 41 },
  })
  const report = await runMemorySentinels(plan, { OMNICOG_CIE_MEMORY_TEST_KEY: 'fixture-key' }, new AbortController().signal)
  assert.equal(report.complete, true)
  const original = JSON.parse(JSON.stringify(report))
  const verified = verifyMemorySentinel(plan, original)
  assert.equal(verified.measuredCalls, 18)
  assert.equal(verified.unresolvedChoiceDigests, 0)

  const otherPlan = { ...plan, modelRevision: 'b'.repeat(40) }
  assert.throws(() => verifyMemorySentinel(otherPlan, original), /different plan/)
  const context = structuredClone(original)
  context.cases[0].context.world.windKnots = 40
  assert.throws(() => verifyMemorySentinel(plan, context), /pinned source/)
  const response = structuredClone(original)
  const letter = Object.entries(memoryChoices(plan.ibtracsHistories[0].seed, 9)).find(([, action]) => action === 'release')![0]
  response.cases[0].arms.verified.decision.responseHash = contentHash(letter)
  assert.throws(() => verifyMemorySentinel(plan, response), /chosen response/)
  const price = structuredClone(original)
  price.cases[0].arms.verified.decision.usage.costMicros = 0
  price.used.costMicros--
  assert.throws(() => verifyMemorySentinel(plan, price), /price is inconsistent/)
  const stats = structuredClone(original)
  stats.summary.byArm[0].correct++
  assert.throws(() => verifyMemorySentinel(plan, stats), /differs from replay/)

  const folder = await mkdtemp(join(tmpdir(), 'omnicog-wind-replay-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const planPath = join(folder, 'input.json')
  const reportPath = join(folder, 'run.json')
  const bytes = JSON.stringify(report)
  await Promise.all([writeFile(planPath, JSON.stringify(plan)), writeFile(reportPath, bytes)])
  const cli = fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url))
  const args = [cli, 'org', 'verify-memory', '--kind', 'memory-sentinel', '--input', planPath, '--report', reportPath, '--sha256']
  const { stdout } = await promisify(execFile)(process.execPath, [...args, contentHash(bytes)], { env: {} })
  assert.equal(JSON.parse(stdout).reportHash, verified.reportHash)
  await assert.rejects(promisify(execFile)(process.execPath, [...args, '1'.repeat(64)], { env: {} }), /does not match/)
})

test('Action words go directly from the constrained response to the recorded judgment', async t => {
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body))
    const prompt = JSON.parse(body.messages[1].content)
    assert.equal(prompt.actionMap, undefined)
    assert.deepEqual(body.structured_outputs.choice, ['release', 'hold', 'defer'])
    const observed = prompt.retrievedHistory[0]?.windKnots
    const action = observed === undefined ? 'defer' : observed >= 40 ? 'release' : 'hold'
    return Response.json({ choices: [{ message: { content: action }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 1 } })
  })
  const plan = memorySentinelSchema.parse({ ...fixturePlan(), choiceDecoding: 'action-words' })
  const report = await runMemorySentinels(plan, {}, new AbortController().signal)
  const verified = verifyMemorySentinel(plan, JSON.parse(JSON.stringify(report)))
  assert.equal(verified.measuredCalls, 18)
  assert.equal(verified.unresolvedChoiceDigests, 0)
  assert.equal(verified.summary.byArm[0].correct, 2)
})

test('A killed bench process can resume without repeating a reserved model call', { timeout: 20_000 }, async t => {
  let recordDispatch!: () => void
  const inFlight = new Promise<void>(resolve => { recordDispatch = resolve })
  let calls = 0
  const provider = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const payload = JSON.parse(Buffer.concat(chunks).toString())
    const context = JSON.parse(payload.messages[1].content)
    const attempt = ++calls
    if (attempt === 3) { recordDispatch(); return }
    const wind = context.retrievedHistory[0]?.windKnots
    const action = wind === undefined ? 'defer' : wind >= 40 ? 'release' : 'hold'
    const choice = Object.keys(context.actionMap).find(key => context.actionMap[key] === action)!
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'dispatch-' + attempt, choices: [{ finish_reason: 'stop', message: { content: choice } }],
      usage: { prompt_tokens: 100, completion_tokens: 1 },
    }))
  })
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve))
  const bind = provider.address()
  assert.ok(bind && typeof bind !== 'string')
  const folder = await mkdtemp(join(tmpdir(), 'omnicog-memory-crash-'))
  t.after(async () => {
    provider.closeAllConnections()
    await new Promise<void>(resolve => provider.close(() => resolve()))
    await rm(folder, { recursive: true, force: true })
  })

  const fixture = fixturePlan()
  const plan = memorySentinelSchema.parse({ ...fixture, route: { ...fixture.route,
    endpoint: 'http://127.0.0.1:' + bind.port + '/v1', timeoutMs: 60_000 },
  })
  await writeFile(join(folder, 'input.json'), JSON.stringify(plan))
  await writeFile(join(folder, 'changed-input.json'), JSON.stringify({ ...plan, model: 'changed' }))
  const cli = fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url))
  const args = async (run: string, input = 'input.json') => {
    await writeFile(join(folder, run + '-manifest.json'), JSON.stringify({ version: 1, stages: [
      { id: 'sentinel', kind: 'memory-sentinel', input, report: run + '-run.json', checkpoint: 'progress.sqlite' },
    ] }))
    return [cli, 'bench', '--manifest', run + '-manifest.json', '--report', run + '-summary.json']
  }
  const first = spawn(process.execPath, await args('interrupted'), { cwd: folder, stdio: 'ignore' })
  const exited = once(first, 'exit')
  t.after(() => { if (first.exitCode === null && first.signalCode === null) first.kill('SIGKILL') })
  await Promise.race([inFlight, exited.then(() => assert.fail('The first executor exited before the reserved call.'))])
  assert.equal(calls, 3)
  const db = new DatabaseSync(join(folder, 'progress.sqlite'))
  try {
    const check = () => db.prepare('SELECT count(*) AS total, count(receipt) AS settled FROM memory_calls').get()
    assert.deepEqual({ ...check() }, { total: 3, settled: 2 })
    const exec = promisify(execFile)
    await assert.rejects(exec(process.execPath, await args('contender'), { cwd: folder, timeout: 5000 }))
    const contender = JSON.parse(await readFile(join(folder, 'contender-summary.json'), 'utf8'))
    assert.match(contender.reports[0].error, /Another executor owns/)
    assert.ok(first.kill('SIGKILL'))
    assert.equal((await exited)[1], 'SIGKILL')
    // Let the fixture's lease expire without making the test wait for its full duration.
    assert.equal(db.prepare('UPDATE org_executors SET expires_at = 0 WHERE run_id = ?').run('memory-checkpoint').changes, 1)

    await assert.rejects(exec(process.execPath, await args('mismatched', 'changed-input.json'), { cwd: folder, timeout: 5000 }))
    const mismatch = JSON.parse(await readFile(join(folder, 'mismatched-summary.json'), 'utf8'))
    assert.match(mismatch.reports[0].error, /different memory plan/)
    assert.equal(calls, 3)

    await exec(process.execPath, await args('resumed'), { cwd: folder, timeout: 5000 })
    const saved = await readFile(join(folder, 'resumed-run.json'), 'utf8')
    const replayed = verifyMemorySentinel(plan, JSON.parse(saved))
    assert.equal(replayed.inferenceCalls, 18)
    assert.equal(replayed.measuredCalls, 17)
    assert.equal(replayed.unusableCalls, 1)
    assert.deepEqual(replayed.failureCounts, { 'unconfirmed-dispatch': 1 })
    assert.equal(calls, 18)
    assert.deepEqual({ ...check() }, { total: 18, settled: 18 })

    await exec(process.execPath, await args('replayed'), { cwd: folder, timeout: 5000 })
    assert.equal(await readFile(join(folder, 'replayed-run.json'), 'utf8'), saved)
    assert.equal(calls, 18)
  } finally { db.close() }
})

test('A checkpoint preserves budget breaches and leaves an unrelated database intact', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'omnicog-memory-budget-checkpoint-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const planHash = contentHash('registered plan')
  const path = join(folder, 'progress.sqlite')
  const checkpoint = new MemoryCheckpoint(path, 'memory-sentinel', planHash)
  try {
    const reservation = { requestHash: contentHash('request'), usage: { ...zeroUsage, inferenceCalls: 1, inputTokens: 100 }, measured: false }
    assert.equal(checkpoint.reserve('sentinel/1/verified/0', reservation), undefined)
    checkpoint.settle('sentinel/1/verified/0', { ...reservation, measured: true, responseHash: contentHash('B'),
      usage: { ...reservation.usage, inputTokens: 101 } }, true)
  } finally { checkpoint.close() }
  assert.throws(() => new MemoryCheckpoint(path, 'memory-sentinel', planHash), /budget breach/)

  const otherPath = join(folder, 'other.sqlite')
  const other = new DatabaseSync(otherPath)
  try {
    other.exec('CREATE TABLE fixture (value TEXT); INSERT INTO fixture VALUES (\'keep\')')
    assert.throws(() => new MemoryCheckpoint(otherPath, 'memory-sentinel', planHash), /not an Omnicog memory checkpoint/)
    assert.equal(other.prepare('SELECT value FROM fixture').get()?.value, 'keep')
    assert.equal(other.prepare('SELECT count(*) AS tables FROM sqlite_schema').get()?.tables, 1)
  } finally { other.close() }
})
