import assert from 'node:assert/strict'
import test from 'node:test'
import { adjustPValues, analyzePanel, panelStudySchema } from '../src/bench/panel-statistics.js'
import { reviewCorrelation } from '../src/bench/panel-correlation.js'
import { analyzeScaling, scalingStudySchema } from '../src/bench/scaling-analysis.js'
import { hashJson } from '../src/kernel/canonical.js'

function cohort(name: string, size = 120) {
  return Array.from({ length: size }, (_, i) => {
    const clean = i % 2 === 0
    const signal = clean ? 1 : -1
    return { id: name + '-' + i, artifactHash: hashJson([name, i]), clean,
      votes: [signal * (i % 8 === 0 ? 0.3 : 0.9), -signal * 0.8, signal * 0.6] }
  })
}

test('A panel learns on independent artifacts and applies the frozen error threshold to holdout votes', () => {
  const study = panelStudySchema.parse({
    version: 1, reviewers: ['accurate', 'confounded', 'corroborating'], falseRejectionCeiling: 0.05,
    fit: cohort('fit'), calibration: cohort('calibration'), threshold: cohort('threshold'), holdout: cohort('holdout'),
  })
  const report = analyzePanel(study)
  assert.ok(report.model.weights[0] > 0)
  assert.ok(report.model.weights[1] < 0)
  assert.equal(report.stack.operatingPoint?.falseApprovals, 0)
  assert.equal(report.stack.operatingPoint?.falseRejections, 0)
  assert.equal(report.stack.gateMet, true)
  assert.ok(report.stack.holdoutBrier < report.equalWeights.holdoutBrier)
  const insufficient = analyzePanel({ ...study, threshold: study.threshold.slice(0, 20) })
  assert.equal(insufficient.stack.selection, undefined)
  assert.equal(insufficient.stack.gateMet, false)
  assert.throws(() => analyzePanel({ ...study, holdout: study.calibration }), /disjoint/)
  const degraded = analyzePanel({ ...study, holdout: study.holdout.map(row => ({ ...row, clean: !row.clean })) })
  assert.equal(degraded.stack.selection?.threshold, report.stack.selection?.threshold)
  assert.equal(degraded.stack.gateMet, false)
})

test('The statistical review measures the union of the comparison frontiers and corrects for multiple hypotheses', () => {
  const report = analyzeScaling(scalingStudySchema.parse({
    version: 1, axis: 'input-tokens', reference: { cost: 10, quality: 0 },
    single: [{ condition: 'a', cost: 2, quality: 1 }, { condition: 'b', cost: 5, quality: 2 }],
    shadow: [{ condition: 'c', cost: 3, quality: 1.5 }],
    institution: [{ condition: 'd', cost: 4, quality: 2 }],
  }))
  assert.equal(report.envelope.volume, 14)
  assert.equal(report.union.volume, 14.5)
  assert.equal(report.institutionalExpansion, 0.5)
  assert.deepEqual(adjustPValues([0.04, 0.01, 0.03], 'holm'), [0.06, 0.03, 0.06])
  assert.deepEqual(adjustPValues([0.04, 0.01, 0.03], 'benjamini-hochberg'), [0.04, 0.03, 0.04])
  assert.throws(() => adjustPValues([NaN], 'holm'), /finite probabilities/)
})

test('Perfectly correlated variable reviewers carry the mean-vote variance of one independent reviewer', () => {
  const rows = Array.from({ length: 20 }, (_, index) => {
    const value = index % 2 ? -1 : 1
    return [value, value, value, value, 0]
  })
  const correlation = reviewCorrelation(rows)
  assert.deepEqual(correlation?.variableReviewers, [0, 1, 2, 3])
  assert.ok(Math.abs((correlation?.equalVarianceEffectiveVotes ?? 0) - 1) < 1e-10)
  assert.ok((correlation?.oneFactorApproximation?.residualMeanSquare ?? 1) < .001)
  const constant = reviewCorrelation(rows.map(() => [0, 0]))
  assert.deepEqual(constant, { variableReviewers: [] })
})
