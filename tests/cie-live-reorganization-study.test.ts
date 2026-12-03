import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { initialControlState, observeEnvironment, preferredAction, stepEnvironment } from '../src/bench/continuing-environments.js'
import type { ContinuingObservation } from '../src/bench/continuing-signals.js'
import { liveReorganizationStudySchema, runLiveReorganizationStudy, verifyLiveReorganizationStudy } from '../src/bench/live-reorganization-study.js'
import { runBenchSuite } from '../src/bench/suite.js'
import { replayJournal } from '../src/kernel/journal.js'
import { zeroUsage } from '../src/kernel/spec.js'

const environment = 'evidence-continuity'
const shockProbability = 0.12
const common = { kind: environment, feedbackDelay: 2, shockProbability } as const

function handoffKey(observation: ContinuingObservation) {
  const coded = observation.observations.find(item => item.source === 'handoff')!
  const feedback = observation.delayedFeedback[0]
  const recorded = feedback.readings.find(item => item.source === 'handoff')!
  return [coded.code, recorded.code, feedback.preferred, feedback.observedLoss].join('/')
}

test('Live reorganization matches the fixed-three actions, records real model use and replays the whole study', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'omnicog-live-reorganization-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const calibrationSeeds = []
  const labels = new Map<string, 'a' | 'b'>()
  const classes = { a: 0, b: 0 }
  for (let seed = 1; seed <= 2_000 && calibrationSeeds.length < 8; seed++) {
    const world = { ...common, seed }
    const state = stepEnvironment(world, stepEnvironment(world, initialControlState(), 'hedge'), 'hedge')
    const key = handoffKey(observeEnvironment(world, state))
    const label = preferredAction(world, 3)
    if (labels.has(key) || classes[label] >= 4) continue
    classes[label]++
    labels.set(key, label)
    calibrationSeeds.push(seed)
  }
  assert.deepEqual(classes, { a: 4, b: 4 })

  let requests = 0
  let unavailable = false
  let overBudget = false
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    requests++
    if (unavailable) return new Response('provider unavailable', { status: 503 })
    const body = JSON.parse(String(request.body))
    const observation: ContinuingObservation = JSON.parse(body.messages[1].content)
    const single = observation.observations.length === 3
    assert.equal(body.max_tokens, single ? 192 : 64)
    assert.deepEqual(body.structured_outputs.json.properties.action.enum, single ? ['a', 'b', 'hedge'] : ['a', 'b'])
    let action: 'a' | 'b' = 'a'
    if (!single) {
      assert.equal(observation.observations.length, 1)
      const { source } = observation.observations[0]
      assert.ok(observation.delayedFeedback.every(entry => entry.readings.length === 1 && entry.readings[0].source === source))
      if (source === 'secondary' && observation.cycle % 2 === 1) action = 'b'
      if (source === 'handoff') action = observation.cycle === 3 ? labels.get(handoffKey(observation)) ?? 'b' : 'b'
    }
    return Response.json({ id: `fixture-${requests}`, choices: [{ message: { content: JSON.stringify({ action, reason: 'Fixture vote.' }) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: overBudget ? 25_000 : 50, completion_tokens: 5 } })
  })

  const plan = liveReorganizationStudySchema.parse({ version: 1, environment, model: 'review-fixture', modelRevision: 'a'.repeat(40),
    route: { id: 'local', kind: 'compatible', endpoint: 'http://127.0.0.1:45000', maxInputTokens: 4_000, maxOutputTokens: 64,
      inputMicrosPerMillion: 1_000, outputMicrosPerMillion: 2_000, temperature: 0, structuredReports: 'json-schema' },
    earlySeeds: [3001, 3002, 3003], calibrationSeeds, holdoutSeeds: [4001, 4002, 4003], rounds: 4, calibrationCycle: 3,
    shockProbability, earlySuccessCeiling: 0.60, minimumConditionalCases: 4, maxConditionalError: 0.8, maxP95ServiceMs: 1_000,
    lossTolerance: 0, analysisSeed: 41, resamples: 100, episodeConcurrency: 2,
    totalBudget: { ...zeroUsage, inferenceCalls: 252, inputTokens: 1_400_000, outputTokens: 30_000, costMicros: 2_000 },
  })
  const signal = new AbortController().signal
  await assert.rejects(runLiveReorganizationStudy({ ...plan, totalBudget: { ...plan.totalBudget, inferenceCalls: 251 } }, {}, signal), /budget/)
  assert.equal(requests, 0)

  const manifest = join(directory, 'manifest.json')
  const input = join(directory, 'input.json')
  const reportFile = join(directory, 'run.json')
  await writeFile(manifest, JSON.stringify({ version: 1,
    stages: [{ id: 'live', kind: 'live-reorganization-study', input: 'input.json', report: 'run.json' }] }))
  await writeFile(input, JSON.stringify(plan))
  const suite = await runBenchSuite(manifest, join(directory, 'summary.json'), path => readFile(path, 'utf8'),
    (path, value) => writeFile(path, value, { flag: 'wx' }), {}, signal)
  assert.equal(suite.complete, true, JSON.stringify(suite))
  const report = JSON.parse(await readFile(reportFile, 'utf8'))
  assert.deepEqual(report.earlySuccess, [0.5, 0.5])
  assert.deepEqual(report.conditionalCases, { clean: 4, flawed: 4 })
  assert.deepEqual(report.gate, { switches: 12, fullyMeasured: true, fullyUsable: true, lossPreserved: true, tokensReduced: true, passed: true })
  assert.equal(report.used.inferenceCalls, 240)
  assert.equal(report.used.inferenceCalls, requests)
  assert.equal(Object.keys(report.calls).length, requests)
  assert.equal(report.contrasts[0].differingActions, 0)
  assert.deepEqual(report.contrasts[0].totalTokens.interval, [-110, -110])
  const adaptive = report.holdout[0].variants[0].adaptive
  const journal = replayJournal(adaptive.sampleJournal, adaptive.cycles[0].head)
  assert.equal(journal.state.reorganizationHistory[0].rule, 'consult-handoff')
  assert.equal(journal.state.spent.inferenceCalls, 3)
  assert.equal(adaptive.cycles[1].usage.inferenceCalls, 2)

  const replay = await verifyLiveReorganizationStudy(plan, report)
  assert.equal(replay.reportHash, suite.reports[0].reportHash)
  assert.equal(requests, 240)
  const cli = new URL('../src/daemon/cli.js', import.meta.url).pathname
  const { stdout } = await promisify(execFile)(process.execPath, [cli, 'org', 'verify-reorganization-study', '--input', input, '--report', reportFile], { timeout: 15_000 })
  assert.equal(JSON.parse(stdout).reportHash, replay.reportHash)
  report.holdout[0].variants[0].adaptive.cycles[0].head = '0'.repeat(64)
  await assert.rejects(verifyLiveReorganizationStudy(plan, report), /journal heads/)

  unavailable = true
  const stopped = await runLiveReorganizationStudy(plan, {}, signal)
  assert.equal(stopped.earlyGate, false)
  assert.equal(stopped.calibrationGate, false)
  assert.equal(stopped.gate.passed, false)
  assert.equal(stopped.holdout.length, 0)
  assert.equal(stopped.used.inferenceCalls, 36)
  assert.deepEqual(Object.values(stopped.calls)[0], { requestHash: Object.values(stopped.calls)[0].requestHash,
    elapsedMs: Object.values(stopped.calls)[0].elapsedMs, failure: { kind: 'provider-http', status: 503 } })
  await verifyLiveReorganizationStudy(plan, JSON.parse(JSON.stringify(stopped)))

  unavailable = false
  overBudget = true
  const before = requests
  await assert.rejects(runLiveReorganizationStudy(plan, {}, signal), /exceeded its reservation/)
  assert.equal(requests - before, plan.episodeConcurrency)
})
