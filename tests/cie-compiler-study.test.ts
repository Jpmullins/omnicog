import assert from 'node:assert/strict'
import test from 'node:test'
import { compilerStudySchema, runCompilerStudy } from '../src/bench/compiler-study.js'
import { hashJson } from '../src/kernel/canonical.js'

const seeds = (offset: number) => Array.from({ length: 20 }, (_, index) => offset + index)
const fixture = {
  version: 1, development: 'service-capacity', holdout: 'evidence-continuity',
  developmentSeeds: seeds(100), earlyGateSeeds: seeds(500), holdoutSeeds: seeds(300),
  rounds: 8, feedbackDelay: 2, shockProbability: 0.12, earlySuccessCeiling: 0.6,
  minimumEpisodes: 5, shrinkage: 3, readingCostMilli: 100, analysisSeed: 700, confidenceResamples: 1000,
}

test('Compiler study freezes the fit before holdout and pairs trajectories under common disturbances', () => {
  const plan = compilerStudySchema.parse(fixture)
  assert.equal(compilerStudySchema.safeParse({ ...plan, holdout: plan.development }).success, false)
  assert.equal(compilerStudySchema.safeParse({ ...plan, holdoutSeeds: plan.earlyGateSeeds }).success, false)
  const report = runCompilerStudy(plan)
  assert.equal(report.eligible, true)
  assert.equal(report.policyHash, hashJson(report.policy))
  assert.equal(report.policy.trainingHash, hashJson(report.training))
  assert.deepEqual(report.policy.trainingWorkloads, [plan.development])
  assert.equal(report.episodes.length, plan.holdoutSeeds.length)
  assert.deepEqual(report.policy, runCompilerStudy({ ...plan, holdoutSeeds: seeds(400) }).policy)
  const ineligible = runCompilerStudy({ ...plan, earlyGateSeeds: seeds(200) })
  assert.equal(ineligible.eligible, false)
  assert.deepEqual(ineligible.episodes, [])
  for (const episode of report.episodes) {
    const shocks = episode.learned.trace.map(step => step.outcome.unavoidableShock)
    assert.equal(episode.learned.totalReadings, episode.learned.trace.reduce((total, step) => total + step.readings, 0))
    assert.ok(episode.learned.totalReadings <= plan.rounds * 3)
    for (const [index, fixed] of episode.static.entries()) {
      assert.deepEqual(fixed.trace.map(step => step.outcome.unavoidableShock), shocks)
      assert.equal(fixed.totalReadings, (index + 1) * plan.rounds)
    }
  }
})
