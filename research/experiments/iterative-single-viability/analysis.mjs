import assert from 'node:assert/strict'
import { bootstrapMean, mean } from '../../../build/src/bench/statistics.js'
import { hashJson } from '../../../build/src/kernel/canonical.js'
import { continuingExperimentSchema } from '../../../build/src/bench/continuing-runner.js'

const policies = ['baseline', 'institution', 'shadow']
const metrics = ['loss', 'attempts', 'measured', 'usable', 'inputTokens', 'outputTokens', 'chargedInputTokens',
  'chargedOutputTokens', 'requestPathMs', 'invalidDecisions']

function measureEpisode(trajectory, parallel) {
  const totals = Object.fromEntries(metrics.map(metric => [metric, 0]))
  totals.loss = trajectory.cumulativeLoss
  totals.invalidDecisions = trajectory.invalidDecisions
  for (const cycle of trajectory.receipts) {
    const draftTimes = cycle.drafts.map(call => call.elapsedMs)
    totals.requestPathMs += cycle.decision.elapsedMs + (parallel ? Math.max(...draftTimes) : draftTimes.reduce((sum, time) => sum + time, 0))
    for (const call of [...cycle.drafts, cycle.decision]) {
      totals.attempts += call.usage.inferenceCalls
      totals.measured += Number(call.measured)
      totals.usable += Number(call.measured && Boolean(call.judgment))
      if (call.measured) {
        totals.inputTokens += call.usage.inputTokens
        totals.outputTokens += call.usage.outputTokens
      } else {
        totals.chargedInputTokens += call.usage.inputTokens
        totals.chargedOutputTokens += call.usage.outputTokens
      }
    }
  }
  return totals
}

function average(rows) {
  return Object.fromEntries(metrics.map(metric => [metric, mean(rows.map(row => row[metric]))]))
}

export function analyzeIterativeResources(input, run) {
  const plan = continuingExperimentSchema.parse(input)
  assert.equal(plan.singleMode, 'iterative')
  assert.equal(plan.design, 'mirrored-bayes')
  assert.equal(plan.bestOf, 2)
  assert.equal(run.configHash, hashJson(plan))
  assert.equal(run.complete, true)
  assert.equal(run.budgetBreach, false)
  assert.deepEqual(run.reports.map(report => report.kind), plan.environments)
  const resampling = { seed: plan.analysisSeed, resamples: plan.confidenceResamples }
  return {
    version: 1, reportHash: hashJson(run), environments: run.reports.map(report => {
      if (!report.eligible) return { environment: report.kind, eligible: false }
      assert.equal(report.holdout.length, 2 * plan.holdoutSeeds.length)
      const pairs = plan.holdoutSeeds.map(seed => {
        const worlds = report.holdout.filter(row => row.seed === seed)
        assert.deepEqual(worlds.map(row => Boolean(row.mirrored)).sort(), [false, true])
        return Object.fromEntries(policies.map(policy => [policy,
          average(worlds.map(world => measureEpisode(world[policy], policy !== 'baseline')))]))
      })
      const meanPerEpisode = Object.fromEntries(policies.map(policy => [policy, average(pairs.map(pair => pair[policy]))]))
      const usablePrimary = pairs.every(pair => ['baseline', 'institution'].every(policy => pair[policy].usable === pair[policy].attempts))
      const differences = Object.fromEntries(['baseline', 'shadow'].map(comparator => [comparator,
        Object.fromEntries(metrics.map(metric => [metric, bootstrapMean(
          pairs.map(pair => pair.institution[metric] - pair[comparator][metric]), {
            ...resampling, alpha: metric === 'loss' && comparator === 'baseline' ? 0.05 / plan.environments.length : 0.05,
          },
        )])),
      ]))
      return { environment: report.kind, eligible: true, pairs: pairs.length, usablePrimary, meanPerEpisode, differences,
        primaryAdvantage: usablePrimary && differences.baseline.loss.interval[1] < 0 }
    }),
  }
}
