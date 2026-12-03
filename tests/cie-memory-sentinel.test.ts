import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { contentHash } from '../src/kernel/canonical.js'
import { memorySentinelSchema, runMemorySentinels, summarizeMemorySentinels } from '../src/bench/memory-sentinel.js'
import { runBenchSuite } from '../src/bench/suite.js'

const criteria = { alpha: 0.025, maxError: 0.02, minCorrectCommitment: 0.90 }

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
  const plan = memorySentinelSchema.parse({ version: 1, model: 'fixture', modelRevision: 'a'.repeat(40),
    route: { id: 'fixture', kind: 'compatible', endpoint: 'http://localhost:18005/v1', temperature: 0,
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 4096, maxOutputTokens: 8, timeoutMs: 1000 },
    choiceDecoding: 'constrained', ibtracsHistories: [0, 1].map(index => ({
      seed: index + 1, storm: `200000${index + 1}N12345`, basin: 'NA', season: 2000,
      observations: [{ observedUtc: '2000-01-01T00:00:00Z', windKnots: index ? 35 : 45 },
        { observedUtc: '2000-01-01T06:00:00Z', windKnots: index ? 45 : 35 }],
    })), experimentConcurrency: 1, ...criteria,
    totalBudget: { inputTokens: 18 * 4096, outputTokens: 18 * 8, costMicros: 0, inferenceCalls: 18, toolCalls: 0 },
  })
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
  assert.equal(run.summary.byArm[0].unavailable, 1)
  assert.equal(run.summary.byArm[1].correct, 2)
  assert.equal(run.summary.byArm[2].deferred, 2)
})
