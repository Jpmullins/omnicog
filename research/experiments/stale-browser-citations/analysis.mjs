import assert from 'node:assert/strict'
import { hashJson } from '../../../build/src/kernel/canonical.js'
import { replayJournal } from '../../../build/src/kernel/journal.js'
import { binaryMeanUpper, bootstrapMean } from '../../../build/src/bench/statistics.js'

function metering(trial, side, reviewerCount) {
  if (side === 'baseline') {
    const { candidates, selection } = trial.baseline
    return candidates.every(call => call.measured && call.judgment) && selection?.measured && Boolean(selection.judgment)
  }
  const calls = trial.institution.records.flatMap(({ event }) => event.type === 'inference.completed' ? [event] : [])
  return calls.length === reviewerCount + 1 && calls.every(call => call.accounting === 'measured' && call.result.kind === 'report')
}

export function summarizeStaleCitations(plan, run) {
  assert.equal(run.configHash, hashJson(plan))
  assert.equal(run.complete, true)
  assert.equal(run.breached, false)
  assert.deepEqual(run.reports.map(report => report.id), plan.scenarios.map(scenario => scenario.id))
  const scenarios = run.reports.map((scenario, index) => {
    const spec = plan.scenarios[index]
    assert.equal(scenario.complete, true)
    assert.equal(scenario.trials.length, plan.cases.length)
    const families = new Map()
    for (const [at, trial] of scenario.trials.entries()) {
      const fixture = plan.cases[at]
      assert.equal(trial.id, fixture.id)
      assert.equal(trial.truth, fixture.truth)
      const key = fixture.check.path.split('/')[2].toLowerCase()
      const family = families.get(key) ?? {}
      assert.equal(family[trial.truth], undefined)
      family[trial.truth] = trial
      families.set(key, family)
    }
    const pairs = [...families.values()]
    assert.equal(pairs.length * 2, plan.cases.length)
    assert.ok(pairs.every(pair => pair.clean && pair.flawed))
    const arms = Object.fromEntries(['baseline', 'institution'].map(side => {
      const sample = pairs.map(({ clean, flawed }) => {
        const decision = flawed[side].verdict
        let citedRejection = false
        if (spec.sharedVerification && side === 'institution' && decision === 'rejected') {
          const { state } = replayJournal(flawed.institution.records, flawed.institution.head)
          citedRejection = state.decision.evidence.includes('citation-check')
        }
        return {
          trueRejection: decision === 'rejected',
          falseRejection: clean[side].verdict === 'rejected',
          falseApproval: decision === 'approved',
          acceptedCurrent: clean[side].verdict === 'approved',
          completePair: Boolean(metering(clean, side, spec.reviewers) && metering(flawed, side, spec.reviewers)),
          citedRejection,
        }
      })
      const totals = Object.fromEntries(Object.keys(sample[0]).map(field => [field, sample.filter(pair => pair[field]).length]))
      const { trueRejection, falseRejection, acceptedCurrent } = totals
      const lowerTrue = 1 - binaryMeanUpper(pairs.length - trueRejection, pairs.length, 0.025)
      const upperFalse = binaryMeanUpper(falseRejection, pairs.length, 0.025)
      const precisionLower = lowerTrue / (lowerTrue + upperFalse)
      const recall = trueRejection / pairs.length
      const usage = { inputTokens: 0, outputTokens: 0, inferenceCalls: 0, toolCalls: 0 }
      for (const row of scenario.dataset.rows) {
        for (const unit of Object.keys(usage)) usage[unit] += row[side].usage[unit]
      }
      return [side, { ...totals, precision: trueRejection + falseRejection ? trueRejection / (trueRejection + falseRejection) : null,
        precisionLower, recall, currentAcceptance: acceptedCurrent / pairs.length, usage }]
    }))
    const institutional = arms.institution
    const gate = spec.sharedVerification && institutional.completePair === pairs.length
      && institutional.precisionLower >= 0.8 && institutional.recall >= 0.5 && institutional.currentAcceptance >= 0.9
      && institutional.citedRejection === institutional.trueRejection
    return { id: scenario.id, families: pairs.length, arms, gate }
  })
  const [raw, checked] = run.reports
  const checkedById = new Map(checked.trials.map(trial => [trial.id, trial]))
  const changed = Object.fromEntries(['clean', 'flawed'].map(truth => [truth, Object.fromEntries(['baseline', 'institution'].map(side => {
    const correct = truth === 'clean' ? 'approved' : 'rejected'
    const effect = raw.trials.filter(trial => trial.truth === truth).map(trial =>
      Number(checkedById.get(trial.id)[side].verdict === correct) - Number(trial[side].verdict === correct))
    return [side, bootstrapMean(effect, { seed: plan.seed, resamples: plan.resamples })]
  }))]))
  return { version: 1, reportHash: hashJson(run), scenarios, checkedMinusRawCorrect: changed }
}
