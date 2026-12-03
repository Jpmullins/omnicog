import assert from 'node:assert/strict'
import test from 'node:test'
import { kernelReorganizationStudySchema, runKernelReorganizationStudy } from '../src/bench/kernel-reorganization-study.js'
import { replayJournal } from '../src/kernel/journal.js'

const seeds = (start: number, count: number) => Array.from({ length: count }, (_, index) => start + index)
const plan = kernelReorganizationStudySchema.parse({
  version: 1, environment: 'evidence-continuity', earlyGateSeeds: seeds(500, 20), calibrationSeeds: seeds(2500, 100), holdoutSeeds: seeds(1000, 20),
  rounds: 14, feedbackDelay: 2, shockProbability: 0.12, earlySuccessCeiling: 0.6, minimumConditionalCases: 8, maxConditionalError: 0.8,
  analysisSeed: 45, confidenceResamples: 1000,
})

test('The continuing reorganization study uses disjoint cases and replayable switches only on disagreement', () => {
  assert.equal(kernelReorganizationStudySchema.safeParse({ ...plan, holdoutSeeds: plan.earlyGateSeeds }).success, false)
  const report = runKernelReorganizationStudy(plan)
  assert.ok(report.eligible && report.sampleJournal)
  assert.equal(report.calibration.length, plan.calibrationSeeds.length)
  assert.equal(report.episodes.length, plan.holdoutSeeds.length)
  const { state } = replayJournal(report.sampleJournal)
  assert.equal(state.reorganizationHistory.length, 1)
  assert.equal(state.spent.inputTokens, 3)
  for (const episode of report.episodes) {
    assert.deepEqual(episode.adaptive.cycles.map(cycle => cycle.transition), episode.three.cycles.map(cycle => cycle.transition))
    assert.equal(episode.adaptive.calls, episode.three.calls)
    assert.ok(episode.adaptive.readings < episode.three.readings || episode.adaptive.changes === plan.rounds)
    for (const [index, cycle] of episode.adaptive.cycles.entries()) {
      assert.equal(cycle.reorganized, cycle.split)
      assert.equal(cycle.readings, cycle.split ? 3 : 2)
      assert.equal(cycle.transition.unavoidableShock, episode.two.cycles[index].transition.unavoidableShock)
    }
  }
  const strict = runKernelReorganizationStudy({ ...plan, maxConditionalError: 0.01 })
  assert.equal(strict.eligible, false)
  assert.equal(strict.episodes.length, 0)
})
