import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { generateMetered } from '../src/daemon/providers.js'
import { contentHash } from '../src/kernel/canonical.js'
import { readJournalLines, replayJournal } from '../src/kernel/journal.js'
import { defineOrg, zeroUsage } from '../src/kernel/spec.js'
import { OrgLedger } from '../src/runtime/org-ledger.js'
import { modelRouter, orgRouteSchema } from '../src/runtime/org-models.js'
import { projectOrganization } from '../src/runtime/org-observation.js'
import { runOrganization } from '../src/runtime/org-runner.js'
import type { ModelRouter, RunOptions } from '../src/runtime/org-runner.js'
import { exportInstitutionTrace } from '../src/runtime/org-trace.js'
import { observationAt } from '../src/shared/observation.js'
import { readSwarmRecording } from '../src/shared/recording.js'

const exec = promisify(execFile)
const cli = new URL('../src/daemon/cli.js', import.meta.url).pathname
const input = 'group,value\na,17\nb,25\n'
const artifact = { ref: 'fixture-total.csv', sha256: contentHash(input) }
const roles = [
  { id: 'author', kind: 'author', family: 'one' },
  { id: 'review-a', kind: 'reviewer', family: 'one' },
  { id: 'review-b', kind: 'reviewer', family: 'two' },
].map(role => ({ ...role, name: role.id, model: 'fixture-' + role.id, route: 'local', instruction: 'Recompute the pinned values.' }))
const spec = defineOrg({
  id: 'csv-reproduction', version: 1, name: 'CSV reproduction', roles,
  phases: [
    { id: 'draft', kind: 'draft', participants: ['author'], visibility: 'self-only' },
    { id: 'verify', kind: 'review', participants: ['review-a', 'review-b'], visibility: 'anonymized-claims' },
  ],
  budget: { ...zeroUsage, inputTokens: 30_000, outputTokens: 1_000, inferenceCalls: 8, toolCalls: 2, costMicros: 1000 },
  adjudication: { minimumApprovals: 2, minimumFamilies: 2, requireSupportingEvidence: true },
})

test('The CLI records metered inference and independently verified CSV evidence in portable replay', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'omnicog-cie-cli-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const requests: { model: string; claims: unknown[]; roles: string[]; outputCap: number; prompt: string; system: string;
    token?: string; guidance?: string; schema?: { required: string[]; additionalProperties: boolean } }[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    const draft = body.model === 'fixture-author'
    const prompt = JSON.parse(body.messages[1].content)
    requests.push({ model: body.model, claims: prompt.claims, roles: body.messages.map((message: { role: string }) => message.role),
      prompt: body.messages[1].content, system: body.messages[0].content, outputCap: body.max_tokens,
      token: request.headers.authorization, guidance: prompt.operatorGuidance, schema: body.structured_outputs?.json })
    const content = draft ? { kind: 'claim', text: 'The two rows add to 42.', evidence: ['recomputed'] }
      : { kind: 'assessment', verdict: 'approve', text: 'Checked the independent computation.', evidence: ['recomputed'] }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'receipt-' + requests.length, choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 200, completion_tokens: 40, completion_tokens_details: { reasoning_tokens: 12 } },
    }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const file = join(directory, 'artifact.csv')
  const config = join(directory, 'config.json')
  const database = join(directory, 'run.sqlite')
  const archive = join(directory, 'events.jsonl')
  const recording = join(directory, 'run.swarm-recording.json')
  await writeFile(file, input)
  const settings = {
    spec, artifact, objective: 'Verify the published total.', concurrency: 2,
    routes: [{
      id: 'local', kind: 'compatible', endpoint: 'http://127.0.0.1:' + address.port + '/v1',
      credentialEnv: 'OMNICOG_CIE_FIXTURE', maxInputTokens: 6_000, maxOutputTokens: 256,
      inputMicrosPerMillion: 1_000, outputMicrosPerMillion: 10_000,
    }],
    checks: [{ id: 'recomputed', kind: 'csv-integer-total', column: 'value', expected: '42' }],
  }
  await writeFile(config, JSON.stringify(settings))
  const run = ['org', 'run', '--input', config, '--artifact', file, '--ledger', database, '--run', 'clean']
  const launch = (command: string[]) => exec(process.execPath, [cli, ...command], {
    env: { ...process.env, OMNICOG_CIE_FIXTURE: 'local-fixture-only' }, timeout: 15_000, signal: t.signal,
  })
  const finished = JSON.parse((await launch([...run, '--archive', archive, '--recording', recording])).stdout)
  assert.equal(finished.decision.verdict, 'approved')
  assert.deepEqual(finished.spent, { inputTokens: 600, outputTokens: 120, costMicros: 3, inferenceCalls: 3, toolCalls: 1 })
  assert.equal(requests.length, 3)
  assert.deepEqual(requests[0].claims, [])
  assert.equal(requests[1].claims.length, 1)
  assert.deepEqual(requests[1].claims, requests[2].claims)
  assert.ok(requests.every(request => request.schema === undefined))
  assert.ok(requests.every(request => request.roles.join() === 'system,user' && request.outputCap === 256 && request.token === 'Bearer local-fixture-only'))
  const raw = await readFile(archive, 'utf8')
  assert.doesNotMatch(raw, /local-fixture-only|OMNICOG_CIE_FIXTURE/)
  const replay = replayJournal(readJournalLines(raw), finished.head)
  assert.equal(replay.state.decision?.verdict, 'approved')
  assert.equal(replay.state.evidence.get('recomputed')?.receipt.finding, 'supports')
  const passive = readSwarmRecording(await readFile(recording, 'utf8')).observation
  assert.equal(passive.stats?.cost, 0.000003)
  assert.match(passive.deliverable!.text, /Decision: approved/)
  assert.equal(observationAt(passive, passive.deliverable!.publishedAt - 1).deliverable, undefined)
  const output = JSON.parse((await launch(['org', 'verify', '--archive', archive, '--head', finished.head])).stdout)
  assert.equal(output.decision.verdict, 'approved')
  assert.equal(JSON.parse((await launch([...run, '--resume', '--archive', archive, '--recording', recording])).stdout).head, finished.head)
  assert.equal(requests.length, 3)

  const packetRecording = join(directory, 'packets.swarm-recording.json')
  const packetArchive = join(directory, 'packets.jsonl')
  const unchecked = { id: 'unverified', kind: 'document', artifactHash: artifact.sha256, sourceHash: artifact.sha256,
    finding: 'supports', summary: 'Trust the analyst.' }
  const draftSources = { 'review-a': ['author'], 'review-b': [] }
  await writeFile(config, JSON.stringify({ ...settings, routes: settings.routes.map(route => ({ ...route, structuredReports: 'json-schema' })),
    evidence: [unchecked], spec: {
    ...spec, phases: [spec.phases[0], { ...spec.phases[1], visibility: 'evidence-packets', draftSources }],
  } }))
  const packetRun = JSON.parse((await launch([...run.slice(0, -1), 'packets', '--archive', packetArchive, '--recording', packetRecording])).stdout)
  assert.equal(packetRun.decision.verdict, 'approved')
  assert.match(requests[3].prompt, /Trust the analyst/)
  assert.equal(JSON.parse(requests[3].prompt).packets, undefined)
  assert.deepEqual(requests[3].schema?.required, ['kind', 'text', 'evidence'])
  assert.equal(requests[3].schema?.additionalProperties, false)
  for (const { model, prompt, system, schema } of requests.slice(4, 6)) {
    assert.doesNotMatch(prompt, /Trust the analyst|The two rows add to 42\./)
    assert.match(system, /Packets identify checks cited in the draft phase/)
    assert.deepEqual(schema?.required, ['kind', 'verdict', 'text', 'evidence'])
    assert.equal(schema?.additionalProperties, false)
    assert.deepEqual(JSON.parse(prompt).packets, model === 'fixture-review-a'
      ? [{ artifactHash: artifact.sha256, finding: 'supports', receiptId: 'recomputed' }] : [])
  }
  const packetObservation = readSwarmRecording(await readFile(packetRecording, 'utf8')).observation
  assert.equal(packetObservation.institution?.phases[1].visibility, 'evidence-packets')
  assert.deepEqual(packetObservation.institution?.phases[1].draftSources, draftSources)
  assert.equal(replayJournal(readJournalLines(await readFile(packetArchive, 'utf8')), packetRun.head).state.decision?.verdict, 'approved')

  settings.checks[0].expected = '41'
  await writeFile(config, JSON.stringify(settings))
  const flawed = JSON.parse((await launch([...run.slice(0, -1), 'flawed'])).stdout)
  assert.equal(flawed.decision.verdict, 'rejected')
  assert.equal(flawed.decision.reason, 'counterexample')

  settings.checks[0].expected = '42'
  settings.spec = defineOrg({ ...spec, viability: { burn: { unit: 'inferenceCalls', basisPoints: 1250 } } })
  await writeFile(config, JSON.stringify(settings))
  const guardedRun = [...run.slice(0, -1), 'guarded']
  let pausedHead = ''
  await assert.rejects(launch(guardedRun), (error: { code: number; stdout: string }) => {
    assert.equal(error.code, 130)
    const result = JSON.parse(error.stdout)
    pausedHead = result.head
    assert.equal(result.status, 'paused')
    assert.equal(result.spent.inferenceCalls, 1)
    assert.deepEqual(result.viabilityPauses, [{ phase: 'draft', signals: [
      { kind: 'budget-burn', unit: 'inferenceCalls', spent: 1, budget: 8, basisPoints: 1250 },
    ] }])
    return true
  })
  assert.equal(requests.at(-1)?.model, 'fixture-author')
  const guidance = 'Check the two row values separately.'
  const guidancePath = join(directory, 'guidance.json')
  await writeFile(guidancePath, JSON.stringify({ head: pausedHead, phase: 'verify', operator: 'operator-cli', guidance }))
  const steer = ['org', 'steer', '--ledger', database, '--run', 'guarded', '--input', guidancePath]
  const guided = JSON.parse((await launch(steer)).stdout)
  assert.equal(guided.head, guided.steeringHead)
  assert.equal(JSON.parse((await launch(steer)).stdout).head, guided.head)
  const guardedRecording = join(directory, 'guarded.swarm-recording.json')
  const guarded = JSON.parse((await launch([...guardedRun, '--resume', '--recording', guardedRecording])).stdout)
  assert.equal(guarded.decision.verdict, 'approved')
  assert.equal(guarded.spent.inferenceCalls, 3)
  assert.deepEqual(requests.slice(-3).map(request => request.guidance), [undefined, guidance, guidance])
  const guardedObservation = readSwarmRecording(await readFile(guardedRecording, 'utf8')).observation
  const warning = guardedObservation.institution?.viabilityPauses?.[0]
  assert.equal(warning?.phase, 'draft')
  assert.deepEqual(observationAt(guardedObservation, warning!.at - 1).institution?.viabilityPauses, [])
})

const requestLimit = { ...zeroUsage, inferenceCalls: 1, inputTokens: 100, outputTokens: 100, costMicros: 10 }
const startRun = (models: ModelRouter): RunOptions => ({
  run: 'recovery', artifact, artifactText: input, objective: 'Verify the total.', concurrency: 2, spec, models,
  evidence: [{
    id: 'source', artifactHash: artifact.sha256, sourceHash: artifact.sha256, kind: 'document', finding: 'supports', summary: 'Source data.',
  }],
})

test('Interrupted inference is charged conservatively and survives resume without publishing later results early', async t => {
  const ledger = new OrgLedger(':memory:')
  t.after(() => ledger.close())
  const stop = new AbortController()
  const callHash = contentHash('fixture request')
  let calls = 0
  const model: ModelRouter = role => ({
    requestHash: callHash, limit: requestLimit,
    async execute(signal) {
      calls++
      if (calls === 1) {
        stop.abort()
        signal.throwIfAborted()
      }
      return { usage: { ...requestLimit, inputTokens: 20 }, complete: true,
        text: JSON.stringify(role.kind === 'author'
          ? { kind: 'claim', text: 'Draft after retry.', evidence: ['source'] }
          : { kind: 'assessment', verdict: 'approve', text: 'Verified.', evidence: ['source'] }) }
    },
  })
  const paused = await runOrganization(ledger, { ...startRun(model), signal: stop.signal })
  assert.equal(paused.state.status, 'paused')
  assert.deepEqual(paused.state.spent, requestLimit)
  assert.equal(paused.state.outcomes.length, 0)
  assert.deepEqual(paused.state.reserved, zeroUsage)
  const interrupted = ledger.records('recovery').map(record => record.event).find(event => event.type === 'inference.completed')!
  assert.deepEqual(interrupted.receipt.failure, { kind: 'interrupted' })
  const final = await runOrganization(ledger, { ...startRun(model), resume: true })
  assert.equal(final.state.decision?.verdict, 'approved')
  assert.equal(final.state.spent.inferenceCalls, 4)
  const observation = projectOrganization(ledger.records('recovery'))
  assert.equal(observation.states.filter(state => state.agent === 'author' && state.state === 'complete').length, 1)
  assert.ok(observation.states.some(state => state.agent === 'author' && state.state === 'interrupted'))
})

test('An execution lease prevents another runtime from admitting duplicate inference', async t => {
  const ledger = new OrgLedger(':memory:')
  t.after(() => ledger.close())
  assert.equal(ledger.acquire('recovery', 'owner-red'), true)
  assert.equal(ledger.acquire('recovery', 'owner-blue'), false)
  assert.equal(ledger.renew('recovery', 'owner-blue'), false)
  await assert.rejects(runOrganization(ledger, startRun(() => { throw new Error('Unexpected external call.') })), /Another executor/)
  assert.throws(() => ledger.append({ run: 'recovery', command: 'pause', expectedHead: null, event: { type: 'run.paused', reason: 'Test' } }), /execution lease/)
  ledger.release('recovery', 'owner-blue')
  assert.equal(ledger.acquire('recovery', 'owner-blue'), false)
  ledger.release('recovery', 'owner-red')
  assert.equal(ledger.acquire('recovery', 'owner-blue'), true)
})

test('Provider failures survive journal replay and trace export with the right budget charge', async t => {
  const fixtures = [
    { id: 'rate-limit', status: 429, cause: { kind: 'provider-http', status: 429 }, unavailable: 'provider-status' },
    { id: 'unavailable', status: 503, cause: { kind: 'provider-http', status: 503 }, unavailable: 'provider-status' },
    { id: 'rejected', status: 401, cause: { kind: 'provider-http', status: 401 } },
    { id: 'timeout', cause: { kind: 'timeout' }, unavailable: 'timeout' },
    { id: 'invalid-provider', cause: { kind: 'invalid-provider-response' } },
    { id: 'missing-usage', cause: { kind: 'missing-metering' } },
    { id: 'incomplete', cause: { kind: 'incomplete-model-output' }, measured: true },
    { id: 'invalid-output', cause: { kind: 'invalid-model-output' }, measured: true },
  ]
  const sentinel = 'private-provider-text'
  const server = createServer((request, response) => {
    request.resume()
    const fixture = fixtures.find(item => request.url === '/' + item.id + '/chat/completions')!
    if (fixture.id === 'timeout') return
    if (fixture.status || fixture.id === 'invalid-provider') {
      response.writeHead(fixture.status ?? 200).end(sentinel)
      return
    }
    response.end(JSON.stringify({
      choices: [{ message: { content: sentinel }, finish_reason: fixture.id === 'incomplete' ? 'length' : 'stop' }],
      ...(fixture.measured && { usage: { prompt_tokens: 20, completion_tokens: 4 } }),
    }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const ledger = new OrgLedger(':memory:')
  t.after(() => ledger.close())

  for (const fixture of fixtures) {
    const route = orgRouteSchema.parse({ id: 'local', kind: 'compatible',
      endpoint: `http://127.0.0.1:${address.port}/${fixture.id}`, timeoutMs: fixture.id === 'timeout' ? 100 : 5_000,
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 6_000, maxOutputTokens: 128 })
    const model = modelRouter([route], spec.roles, {})
    const final = await runOrganization(ledger, { ...startRun(model), run: fixture.id })
    const raw = ledger.export(fixture.id, final.head.hash)
    const records = ledger.records(fixture.id, final.head.hash)
    const events = records.map(record => record.event)
    const reservation = events.find(event => event.type === 'budget.reserved')!
    const inference = events.find(event => event.type === 'inference.completed')!
    assert.deepEqual(inference.receipt.failure, fixture.cause)
    assert.equal(inference.accounting, fixture.measured ? 'measured' : 'conservative')
    assert.deepEqual(inference.usage, fixture.measured
      ? { ...zeroUsage, inputTokens: 20, outputTokens: 4, inferenceCalls: 1 } : reservation.limit)
    assert.equal(inference.result.kind, 'failure')
    assert.equal(inference.result.unavailable, fixture.unavailable)
    const trace = JSON.stringify(exportInstitutionTrace(records, final.head.hash))
    assert.ok(trace.includes(fixture.cause.kind))
    assert.equal(trace.includes('http.response.status_code'), Boolean(fixture.status))
    assert.ok(!raw.includes(sentinel) && !trace.includes(sentinel))
  }
})

test('Metered adapters preserve provider accounting for cached and reasoning tokens', async t => {
  const seen: { url: string; body: Record<string, unknown> }[] = []
  const fixtures = [
    { id: 'openai-one', choices: [{ message: { content: '{}' }, finish_reason: 'stop' }], usage: {
      prompt_tokens: 51, completion_tokens: 8, completion_tokens_details: { reasoning_tokens: 5 }, prompt_tokens_details: { cached_tokens: 11 },
    } },
    { id: 'anthropic-one', content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn',
      usage: { input_tokens: 17, cache_read_input_tokens: 13, cache_creation_input_tokens: 12, output_tokens: 8 } },
    { responseId: 'gemini-one', candidates: [{ content: { parts: [{ text: 'trace', thought: true }, { text: '{}' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 42, candidatesTokenCount: 8, thoughtsTokenCount: 4, cachedContentTokenCount: 12 } },
  ]
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    seen.push({ url, body: JSON.parse(String(options.body)) })
    return Response.json(fixtures[seen.length - 1])
  })
  const request = { system: 'Protocol instruction', prompt: 'Artifact data', maxOutputTokens: 256 }
  const results = []
  for (const kind of ['openai', 'anthropic', 'gemini'] as const) {
    results.push(await generateMetered({ id: kind, name: kind, kind, baseUrl: 'https://localhost', model: 'pinned' },
      'test-key', request, new AbortController().signal))
  }
  assert.ok(results.every(result => result.complete && result.text === '{}'))
  assert.deepEqual(results.map(result => result.usage), [
    { inputTokens: 51, outputTokens: 8, reasoningTokens: 5, cachedTokens: 11 },
    { inputTokens: 42, outputTokens: 8, cachedTokens: 13 },
    { inputTokens: 42, outputTokens: 12, reasoningTokens: 4, cachedTokens: 12 },
  ])
  assert.equal(seen[0].body.max_completion_tokens, 256)
  assert.equal(seen[1].body.max_tokens, 256)
  assert.deepEqual(seen[2].body.generationConfig, { maxOutputTokens: 256, responseMimeType: 'application/json' })
})
