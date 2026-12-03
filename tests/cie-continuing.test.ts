import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { inspectBenchmarkCheckpoint } from '../src/bench/benchmark-checkpoint.js'
import { verifyContinuingReport } from '../src/bench/continuing-report.js'
import { continuingExperimentSchema, runContinuingExperiment } from '../src/bench/continuing-runner.js'
import {
  bayesDirectControl, compareWithInformedControl, initialControlState, observeEnvironment, preferredAction, stepEnvironment,
} from '../src/bench/continuing-environments.js'
import { zeroUsage } from '../src/kernel/spec.js'
import { contentHash } from '../src/kernel/canonical.js'

const common = { kind: 'service-capacity' as const, seed: 25001, shockProbability: 0.12, feedbackDelay: 2 }

test('Continuing environments delay ground truth and impose common unavoidable shocks on every action', () => {
  const opened = initialControlState()
  const first = observeEnvironment(common, opened)
  const firstAction = stepEnvironment(common, opened, 'a')
  const otherAction = stepEnvironment(common, opened, 'b')
  assert.deepEqual(first.delayedFeedback, [])
  assert.deepEqual(observeEnvironment(common, firstAction).delayedFeedback, [])
  assert.deepEqual(observeEnvironment(common, firstAction).observations, observeEnvironment(common, otherAction).observations)
  const second = stepEnvironment(common, firstAction, 'hedge')
  assert.equal(observeEnvironment(common, second).delayedFeedback[0].preferred, preferredAction(common, 1))
  let found = false
  let state = opened
  for (let round = 1; round <= 100; round++) {
    const alternatives = (['a', 'b', 'hedge'] as const).map(action => stepEnvironment(common, state, action))
    if (alternatives[0].history.at(-1)?.unavoidableShock) {
      found = true
      assert.ok(alternatives.every(next => next.history.at(-1)!.unavoidableShock && next.history.at(-1)!.loss >= 5))
    }
    state = alternatives[1]
  }
  assert.equal(found, true)
  assert.equal(state.round, 101)
  assert.equal(stepEnvironment(common, state, 'b').round, 102)
  assert.deepEqual(state.history.map(entry => entry.unavoidableShock),
    compareWithInformedControl(common, 100).history.map(entry => entry.unavoidableShock))
})

test('Mirrored episodes share readings and shocks and reverse every preferred action', () => {
  for (const kind of ['service-capacity', 'evidence-continuity'] as const) {
    const original = { ...common, kind }
    const mirror = { ...original, mirrored: true as const }
    let left = initialControlState()
    let right = initialControlState()
    for (let cycle = 1; cycle <= 16; cycle++) {
      const a = observeEnvironment(original, left)
      const b = observeEnvironment(mirror, right)
      assert.notEqual(preferredAction(original, cycle), preferredAction(mirror, cycle))
      assert.deepEqual(a.observations, b.observations)
      if (cycle <= 2) {
        assert.deepEqual(a, b)
        assert.ok(Math.abs(bayesDirectControl(a).probabilityA - 0.5) < 1e-12)
        assert.equal(bayesDirectControl(a).action, kind === 'service-capacity' ? 'hedge' : 'b')
      } else {
        assert.ok(a.delayedFeedback.every((entry, index) => entry.preferred !== b.delayedFeedback[index].preferred))
        assert.ok(Math.abs(bayesDirectControl(a).probabilityA + bayesDirectControl(b).probabilityA - 1) < 1e-12)
      }
      left = stepEnvironment(original, left, 'a')
      right = stepEnvironment(mirror, right, 'a')
      assert.equal(left.history.at(-1)!.unavoidableShock, right.history.at(-1)!.unavoidableShock)
    }
  }
})

test('Bayesian control agrees with enumeration over all regime paths and source polarities', () => {
  const world = { ...common, seed: 9 }
  let state = initialControlState()
  for (let cycle = 1; cycle <= 4; cycle++) state = stepEnvironment(world, state, 'hedge')
  const observation = observeEnvironment(world, state)
  const frames = [...observation.delayedFeedback, { round: observation.cycle, readings: observation.observations, preferred: undefined }]
  let jointA = 0
  let evidence = 0
  for (let path = 0; path < 2 ** observation.cycle; path++) {
    const regimes = Array.from({ length: observation.cycle }, (_, index) => (path >> index) & 1)
    if (frames.some(frame => frame.preferred && frame.preferred !== (regimes[frame.round - 1] === 0 ? 'a' : 'b'))) continue
    const prior = regimes.slice(1).reduce((weight, regime, index) => weight * (regime === regimes[index] ? 0.84 : 0.16), 0.5)
    for (let polarity = 0; polarity < 8; polarity++) {
      let likelihood = 1 / 8
      for (const { round, readings } of frames) {
        for (const [index, reading] of readings.entries()) {
          const expectedNorth = regimes[Math.max(0, round - (index === 2 ? 2 : 1))] === ((polarity >> index) & 1)
          const reliability = [0.83, 0.72, 0.64][index]
          likelihood *= expectedNorth === (reading.code === 'north') ? reliability : 1 - reliability
        }
      }
      evidence += prior * likelihood
      if (regimes.at(-1) === 0) jointA += prior * likelihood
    }
  }
  assert.ok(Math.abs(bayesDirectControl(observation).probabilityA - jointA / evidence) < 1e-12)
})

test('A continuing comparison gates weak early controls on calibration and pairs held-out trajectories', async t => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests++
    return Response.json({ choices: [{
      finish_reason: 'stop', message: { content: '{"action":"a","probabilityA":0.5,"reason":"Stable fixture."}' },
    }], usage: { prompt_tokens: 30, completion_tokens: 20 } })
  })
  const plan = continuingExperimentSchema.parse({
    version: 1, model: 'fixture', environments: ['service-capacity'],
    route: { kind: 'compatible', id: 'local', endpoint: 'http://127.0.0.1:8000/v1',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 4096, maxOutputTokens: 192 },
    calibrationSeeds: [25001, 25002, 25003, 25012], holdoutSeeds: [55001, 55003, 55006, 55009],
    shockProbability: 0.12, feedbackDelay: 2, rounds: 5, reviewers: 2, bestOf: 2, reportFaultRate: 0.3, episodeConcurrency: 2,
    earlySuccessCeiling: 0.6, confidenceResamples: 500, analysisSeed: 1,
    totalBudget: { ...zeroUsage, inputTokens: 2_000_000, outputTokens: 100_000, inferenceCalls: 500 },
  })
  const signal = new AbortController().signal
  await assert.rejects(runContinuingExperiment({ ...plan, holdoutSeeds: plan.calibrationSeeds }, {}, signal), /unique and disjoint/)
  await assert.rejects(runContinuingExperiment({ ...plan, totalBudget: zeroUsage }, {}, signal), /total study budget/)
  assert.equal(requests, 0)
  const declined = await runContinuingExperiment({ ...plan, earlySuccessCeiling: 0 }, {}, signal)
  assert.equal(declined.acceptedEnvironments, 0)
  assert.equal(declined.reports[0].holdout.length, 0)
  assert.equal(verifyContinuingReport({ ...plan, earlySuccessCeiling: 0 }, declined).acceptedEnvironments, 0)
  assert.equal(requests, 8)
  const result = await runContinuingExperiment(plan, {}, signal)
  assert.equal(result.complete, true)
  assert.equal(result.acceptedEnvironments, 1)
  assert.equal(result.noSureWin.finiteHorizonZeroShockUpperBound, 0.88 ** 5)
  const environment = result.reports[0]
  assert.equal(environment.calibrationEarlySuccess?.firstLoop, 0.5)
  assert.equal(environment.calibrationEarlySuccess?.secondLoop, 0.5)
  assert.equal(environment.summary?.pairedLossDifference.estimate, 0)
  assert.equal(environment.summary?.shadow?.pairedInstitutionLossDifference.estimate, 0)
  assert.ok(environment.summary!.faulted!.replacements > 0)
  assert.deepEqual(environment.holdout.map(item => item.seed), plan.holdoutSeeds)
  for (const item of environment.holdout) {
    assert.deepEqual(item.baseline.receipts.map(entry => entry.outcome), item.institution.receipts.map(entry => entry.outcome))
    assert.equal(item.institution.receipts[0].drafts.length, 2)
    assert.deepEqual(item.shadow?.receipts.map(entry => entry.outcome), item.institution.receipts.map(entry => entry.outcome))
    for (const cycle of item.faulted?.receipts ?? []) {
      assert.equal(cycle.drafts.length, 2)
      assert.ok(cycle.faults?.every(fault => fault.replacement.action !== cycle.outcome?.preferred))
    }
  }
  const offline = verifyContinuingReport(plan, result)
  assert.deepEqual(offline.used, result.used)
  assert.equal(offline.legacyResponses, 0)
  assert.equal(offline.usableJudgments, result.used.inferenceCalls)
  const mispriced = structuredClone(result)
  mispriced.reports[0].holdout[0].institution.receipts[0].decision.usage.costMicros++
  mispriced.used.costMicros++
  assert.throws(() => verifyContinuingReport(plan, mispriced), /costMicros/)
  const falseInterval = structuredClone(result)
  const paired = falseInterval.reports[0].summary!.pairedLossDifference
  const [lower, upper] = paired.interval!
  paired.interval = [lower - 1, upper]
  assert.throws(() => verifyContinuingReport(plan, falseInterval), /Paired holdout metrics/)
  const withoutText = structuredClone(result)
  const legacy = withoutText.reports[0].calibration[0].baseline.receipts[0].decision
  delete legacy.rawResponse
  delete legacy.finished
  assert.throws(() => verifyContinuingReport(plan, withoutText), /trusted report SHA-256/)
  assert.equal(verifyContinuingReport(plan, withoutText, { trustedLegacy: true }).legacyResponses, 1)

  const folder = await mkdtemp(join(tmpdir(), 'omnicog-verify-viability-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const planPath = join(folder, 'plan.json')
  const reportPath = join(folder, 'report.json')
  const reportText = JSON.stringify(withoutText)
  await Promise.all([writeFile(planPath, JSON.stringify(plan)), writeFile(reportPath, reportText)])
  const argv = [new URL('../src/daemon/cli.js', import.meta.url).pathname, 'org', 'verify-viability',
    '--input', planPath, '--report', reportPath]
  assert.throws(() => execFileSync(process.execPath, [...argv, '--sha256', '0'.repeat(64)],
    { encoding: 'utf8', stdio: 'pipe' }), /does not match the supplied SHA-256/)
  const checked = JSON.parse(execFileSync(process.execPath, [...argv, '--sha256', contentHash(reportText)], { encoding: 'utf8' }))
  assert.equal(checked.reportHash, verifyContinuingReport(plan, withoutText, { trustedLegacy: true }).reportHash)
  assert.equal(checked.legacyResponses, 1)

  const tooShort = await runContinuingExperiment({ ...plan, route: { ...plan.route, maxInputTokens: 650 } }, {}, signal)
  assert.equal(tooShort.complete, false)
  assert.ok(tooShort.promptAllowanceFailures > 0)
  assert.ok(tooShort.used.inferenceCalls >= 8)
})

test('Mirrored studies count pairs, request structured judgments and charge no inference for Bayes', async t => {
  const prompts: string[] = []
  let formats = 0
  t.mock.method(globalThis, 'fetch', async (_url: URL, options: RequestInit) => {
    const request = JSON.parse(String(options.body))
    prompts.push(request.messages.at(-1).content)
    if (request.structured_outputs?.json?.properties?.probabilityA?.type === 'number') formats++
    return Response.json({ choices: [{ finish_reason: 'stop', message: {
      content: '{"action":"a","probabilityA":0.5,"reason":"Stable fixture."}',
    } }], usage: { prompt_tokens: 30, completion_tokens: 20 } })
  })
  const plan = continuingExperimentSchema.parse({
    version: 1, design: 'mirrored-bayes', model: 'fixture', environments: ['service-capacity'],
    route: { kind: 'compatible', id: 'local', endpoint: 'http://127.0.0.1:8000/v1', structuredReports: 'json-schema',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 4096, maxOutputTokens: 192 },
    calibrationSeeds: [71, 72, 73], holdoutSeeds: [81, 82, 83],
    shockProbability: 0.12, feedbackDelay: 2, rounds: 4, reviewers: 2, bestOf: 2, episodeConcurrency: 2,
    earlySuccessCeiling: 0.5, confidenceResamples: 500, analysisSeed: 1,
    totalBudget: { ...zeroUsage, inputTokens: 1_032_192, outputTokens: 48_384, inferenceCalls: 180 },
  })
  const signal = new AbortController().signal
  await assert.rejects(runContinuingExperiment({ ...plan, totalBudget: { ...plan.totalBudget, inferenceCalls: 179 } }, {}, signal), /total study budget/)
  assert.equal(prompts.length, 0)
  const result = await runContinuingExperiment(plan, {}, signal)
  const report = result.reports[0]
  assert.equal(result.complete, true)
  assert.equal(result.used.inferenceCalls, 180)
  assert.equal(formats, 180)
  assert.equal(report.summary?.independentPairs, 3)
  assert.equal(report.summary?.holdoutEpisodes, 6)
  assert.deepEqual(report.calibrationEarlySuccess, { bothLoops: { estimate: 0.5, interval: [0.5, 0.5] }, firstLoop: 0.5, secondLoop: 0.5 })
  for (let index = 0; index < report.holdout.length; index += 2) {
    const [left, right] = report.holdout.slice(index, index + 2)
    assert.equal(left.seed, right.seed)
    assert.equal(right.mirrored, true)
    assert.deepEqual(left.baseline.receipts.slice(0, 2).map(cycle => cycle.decision.requestHash),
      right.baseline.receipts.slice(0, 2).map(cycle => cycle.decision.requestHash))
    assert.equal(left.bayes?.receipts.length, 4)
    assert.equal(right.bayes?.receipts.length, 4)
  }
  assert.deepEqual(report.summary?.shadow?.pairedInstitutionLossDifference.interval, [0, 0])
  assert.ok(prompts.every(prompt => !/"(?:seed|mirrored)"\s*:/.test(prompt)))

  prompts.length = 0
  const folder = await mkdtemp(join(tmpdir(), 'iterative-viability-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const checkpoint = join(folder, 'progress.sqlite')
  const iterative = { ...plan, singleMode: 'iterative' as const, totalBudget: { ...plan.totalBudget, inferenceCalls: 252 } }
  await assert.rejects(runContinuingExperiment({ ...iterative, totalBudget: plan.totalBudget }, {}, signal, checkpoint), /total study budget/)
  assert.equal(prompts.length, 0)
  const refined = await runContinuingExperiment(iterative, {}, signal, checkpoint)
  assert.equal(refined.complete, true)
  assert.equal(refined.used.inferenceCalls, 252)
  assert.equal(verifyContinuingReport(iterative, refined).measuredCalls, 252)
  const alteredDraft = structuredClone(refined)
  alteredDraft.reports[0].holdout[0].baseline.receipts[0].drafts[1].requestHash = '0'.repeat(64)
  assert.throws(() => verifyContinuingReport(iterative, alteredDraft), /continuing request differs/)
  const alteredResponse = structuredClone(refined)
  alteredResponse.reports[0].holdout[0].baseline.receipts[0].drafts[0].rawResponse = '{}'
  assert.throws(() => verifyContinuingReport(iterative, alteredResponse), /continuing response differs/)
  assert.deepEqual(refined.reports[0].calibrationEarlySuccess, report.calibrationEarlySuccess)
  for (const row of refined.reports[0].holdout) {
    for (const cycle of row.baseline.receipts) {
      assert.equal(cycle.drafts.length, 2)
      assert.notEqual(cycle.drafts[0].requestHash, cycle.drafts[1].requestHash)
      assert.notEqual(cycle.drafts[1].requestHash, cycle.decision.requestHash)
    }
  }
  const transcripts = prompts.map(prompt => JSON.parse(prompt)).filter(prompt => 'priorJudgments' in prompt)
  assert.equal(transcripts.length, 72)
  assert.equal(transcripts.filter(prompt => prompt.priorJudgments.length === 1).length, 36)
  assert.equal(transcripts.filter(prompt => prompt.priorJudgments.length === 2).length, 36)
  assert.deepEqual(inspectBenchmarkCheckpoint(checkpoint), {
    kind: 'viability', planHash: refined.configHash, reserved: 252, settled: 252,
    unsettled: 0, leaseActive: false, budgetBreached: false,
  })
  prompts.length = 0
  const replayed = await runContinuingExperiment(iterative, {}, signal, checkpoint)
  assert.equal(prompts.length, 0)
  assert.equal(JSON.stringify(replayed), JSON.stringify(refined))
})
