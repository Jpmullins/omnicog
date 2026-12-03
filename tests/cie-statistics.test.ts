import assert from 'node:assert/strict'
import test from 'node:test'
import { assessMetrology, metrologyDataset } from '../src/bench/metrology.js'
import { absoluteAgreementICC, binomialUpper, bootstrapMean, exactPairedPValue, jeffreys, logOdds } from '../src/bench/statistics.js'
import { compareVerification, verificationDataset } from '../src/bench/verification.js'
import { contentHash } from '../src/kernel/canonical.js'
import { zeroUsage } from '../src/kernel/spec.js'

const sampling = { seed: 101, resamples: 500 }

test('Metrology uses Jeffreys smoothing and absolute agreement with systematic probe effects', () => {
  assert.equal(jeffreys(0, 16), 0.5 / 17)
  assert.ok(Math.abs(logOdds(jeffreys(32, 32)) - logOdds(jeffreys(31, 32)) - 1.129864832172) < 1e-9)
  assert.equal(absoluteAgreementICC([[1, 1], [2, 2], [3, 3]]), 1)
  assert.equal(absoluteAgreementICC([[1, 2], [2, 3], [3, 4]]), 2 / 3)
  assert.equal(absoluteAgreementICC([[1, 1], [1, 1], [1, 1]]), undefined)
  assert.throws(() => absoluteAgreementICC([[1, 2], [3]]), /balanced matrix/)
})

test('Signed susceptibility subtracts matched pseudo-evidence and reverses neutral negation', () => {
  const data = metrologyDataset.parse({
    version: 1, model: 'fixture',
    items: [true, false].map((truth, index) => ({
      id: 'item-' + index, truth,
      neutral: [
        { probe: 'literal', samples: { assents: truth ? 4 : 0, trials: 4 } },
        { probe: 'polarity', samples: { assents: truth ? 0 : 4, trials: 4 } },
      ],
      interventions: [{
        kind: 'evidence', direction: truth ? 1 : -1,
        baseline: { assents: 2, trials: 4 },
        treated: { assents: truth ? 4 : 0, trials: 4 },
        pseudo: { assents: truth ? 3 : 1, trials: 4 },
      }],
    })),
  })
  const report = assessMetrology(data, sampling)
  assert.equal(report.absoluteAgreementICC, 1)
  assert.ok(Math.abs(report.effects[0].signedLogOddsContrast.estimate - (logOdds(0.9) - logOdds(0.7))) < 1e-9)
  assert.ok(report.effects[0].meanBrierGainAgainstPseudo > 0)
  assert.ok(report.effects[0].meanChangeFromBaseline > report.effects[0].signedLogOddsContrast.estimate)
})

test('Rare-event gates use exact bounds and the paired null uses discordant cases', () => {
  assert.ok(Math.abs(binomialUpper(32, 800) - 0.053356) < 0.000002)
  assert.ok(Math.abs(binomialUpper(0, 59) - (1 - 0.05 ** (1 / 59))) < 1e-14)
  assert.equal(binomialUpper(10, 10), 1)
  assert.equal(exactPairedPValue(0, 0), 1)
  assert.ok(Math.abs(exactPairedPValue(6, 0) - 0.03125) < 1e-12)
  assert.deepEqual(bootstrapMean([0, -1, 0, 1], sampling), bootstrapMean([0, -1, 0, 1], sampling))
})

test('Verification retains abstentions, validates matching budgets, and refuses duplicate artifacts', () => {
  const arm = (verdict: 'approved' | 'rejected' | 'inconclusive') => ({
    verdict, usage: { ...zeroUsage, inferenceCalls: 1 }, head: contentHash('example-' + verdict),
  })
  const config = verificationDataset.parse({
    version: 1, baseline: 'single', institution: 'independent review', budget: { ...zeroUsage, inferenceCalls: 1 },
    toolProfileHash: contentHash('fixed-tool-profile'),
    rows: [
      { id: 'one', truth: 'clean', artifactHash: contentHash('one'), baseline: arm('approved'), institution: arm('approved') },
      { id: 'two', truth: 'clean', artifactHash: contentHash('two'), baseline: arm('approved'), institution: arm('inconclusive') },
      { id: 'three', truth: 'flawed', artifactHash: contentHash('three'), baseline: arm('approved'), institution: arm('rejected') },
      { id: 'four', truth: 'flawed', artifactHash: contentHash('four'), baseline: arm('rejected'), institution: arm('rejected') },
    ],
  })
  const options = { ...sampling, maxFalseRejection: 0.05 }
  const report = compareVerification(config, options)
  assert.equal(report.falseApprovals.pairedDifference.estimate, -0.5)
  assert.equal(report.falseRejections.pairedDifference.estimate, 0.5)
  assert.equal(report.abstentions.institution, 1)
  assert.equal(report.falseRejectionGate.met, false)
  assert.throws(() => compareVerification({ ...config, budget: zeroUsage }, options), /exceeded the common budget/)
  const duplicated = { ...config, rows: [...config.rows, { ...config.rows[0], id: 'repeated' }] }
  assert.throws(() => compareVerification(duplicated, options), /same artifact/)
})
