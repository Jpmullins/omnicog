import assert from 'node:assert/strict'
import test from 'node:test'
import { continuingExperimentSchema, runContinuingExperiment } from '../src/bench/continuing-runner.js'
import {
  compareWithInformedControl, initialControlState, observeEnvironment, preferredAction, stepEnvironment,
} from '../src/bench/continuing-environments.js'
import { zeroUsage } from '../src/kernel/spec.js'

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
  const tooShort = await runContinuingExperiment({ ...plan, route: { ...plan.route, maxInputTokens: 650 } }, {}, signal)
  assert.equal(tooShort.complete, false)
  assert.ok(tooShort.promptAllowanceFailures > 0)
  assert.ok(tooShort.used.inferenceCalls >= 8)
})
