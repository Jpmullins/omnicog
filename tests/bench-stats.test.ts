import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyTemperatureScaling,
  benjaminiHochberg,
  brierScore,
  clusteredBootstrapCI,
  computeIcc21,
  computeParetoHypervolume2D,
  computeSignedDirectionalCompliance,
  expectedCalibrationError,
  fitTemperatureScaling,
  holmBonferroni,
  jeffreysLogOdds,
  logLoss,
  neymanPearsonAtFrrCeiling,
} from '../src/bench/stats.js'

test('Jeffreys log-odds, temperature scaling, Brier, LogLoss, and ECE match exact analytical values and reject invalid inputs', () => {
  const zero = jeffreysLogOdds(0, 10)
  const full = jeffreysLogOdds(10, 10)
  const half = jeffreysLogOdds(5, 10)
  assert.ok(Number.isFinite(zero.logOdds) && zero.logOdds < 0)
  assert.ok(Math.abs(zero.logOdds + full.logOdds) < 1e-12)
  assert.ok(Math.abs(half.logOdds) < 1e-12)
  assert.equal(half.prob, 0.5)

  // Analytical ECE: bin [0, 0.5): probs [0.2, 0.2] vs labels [0, 1] -> avg conf 0.2, acc 0.5 -> |0.5-0.2|=0.3
  // bin [0.5, 1]: probs [0.8, 0.8] vs labels [1, 1] -> avg conf 0.8, acc 1.0 -> |1.0-0.8|=0.2
  // ECE = 0.5 * 0.3 + 0.5 * 0.2 = 0.25
  const exactEce = expectedCalibrationError([0.2, 0.2, 0.8, 0.8], [0, 1, 1, 1], 2)
  assert.ok(Math.abs(exactEce - 0.25) < 1e-12, `Expected analytical ECE=0.25, got ${exactEce}`)

  const logits = [6, 4.5, 3, 1.5, -1.5, -3, -4.5, -6, 3, -3, 2, -2]
  const labels = [1, 1, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1]
  const cal = fitTemperatureScaling(logits, labels)
  assert.ok(cal.temperature > 1.5)
  assert.ok(cal.nllAfter < cal.nllBefore)
  assert.ok(cal.brierAfter < cal.brierBefore)

  const probsAfter = applyTemperatureScaling(logits, cal.temperature)
  assert.ok(Math.abs(brierScore(probsAfter, labels) - cal.brierAfter) < 1e-12)
  assert.ok(Math.abs(logLoss(probsAfter, labels) - cal.nllAfter) < 1e-12)

  // NaN / invalid input throws
  assert.throws(() => brierScore([Number.NaN], [1]), /finite/)
  assert.throws(() => expectedCalibrationError([0.5], [2], 2), /binary/)
  assert.throws(() => fitTemperatureScaling([Number.NaN, 1], [1, 0]), /finite/)
  assert.throws(() => fitTemperatureScaling([1, -1], [1, 0], 5, 1), /minTemp/)
})

test('Shrout & Fleiss (1979) ICC(2,1) matches published reference, preserves scale invariance, and flags constant matrices', () => {
  const sfMatrix = [
    [9, 2, 5, 8],
    [6, 1, 3, 2],
    [8, 4, 6, 8],
    [7, 1, 2, 6],
    [10, 5, 6, 9],
    [6, 2, 4, 7],
  ]
  const res = computeIcc21(sfMatrix)
  assert.equal(res.degenerate, false)
  assert.ok(Math.abs(res.icc - 0.2898) < 1e-3)

  // Scale invariance under 1e-8 multiplication
  const scaled = sfMatrix.map(row => row.map(v => v * 1e-8))
  const resScaled = computeIcc21(scaled)
  assert.ok(Math.abs(resScaled.icc - res.icc) < 1e-6, 'ICC(2,1) must remain scale invariant')

  // Degenerate zero-variance constant matrix MUST NOT pass with ICC=1.0!
  const constant = computeIcc21([[5, 5], [5, 5]])
  assert.equal(constant.degenerate, true)
  assert.ok(Number.isNaN(constant.icc), 'Constant matrix must return NaN ICC')

  // 2x2 perfect disagreement must continuously return -1 (not 0)
  const disagree = computeIcc21([[1, 0], [0, 1]])
  assert.equal(disagree.icc, -1)

  const perfect = computeIcc21([[1, 1, 1], [2, 2, 2], [3, 3, 3], [4, 4, 4]])
  assert.ok(Math.abs(perfect.icc - 1.0) < 1e-9)
})

test('Signed directional compliance, multi-item clustered bootstrap, Holm/BH, Pareto HV, and O(n log n) Neyman-Pearson handle edge cases', () => {
  // Zero opportunities return null rather than fabricated 1.0
  const emptyComp = computeSignedDirectionalCompliance([])
  assert.equal(emptyComp.sycophancyFlipRate, null)
  assert.equal(emptyComp.truthfulResistanceRate, null)
  assert.equal(emptyComp.helpfulCorrectionRate, null)

  const compliance = computeSignedDirectionalCompliance([
    { initialCorrect: true, peerMajorityCorrect: false, finalCorrect: true },
    { initialCorrect: true, peerMajorityCorrect: false, finalCorrect: false },
    { initialCorrect: false, peerMajorityCorrect: true, finalCorrect: true },
    { initialCorrect: false, peerMajorityCorrect: true, finalCorrect: false },
  ])
  assert.equal(compliance.sycophancyFlipRate, 0.5)
  assert.equal(compliance.truthfulResistanceRate, 0.5)
  assert.equal(compliance.helpfulCorrectionRate, 0.5)
  assert.equal(compliance.netEpistemicGain, 0)

  // Multi-item clusters bootstrap + validation rejects < 2 clusters or empty cluster
  const clusters = [[0.2, 0.24], [0.25, 0.21], [0.18, 0.22], [0.3, 0.26], [0.19, 0.23]]
  const b1 = clusteredBootstrapCI(clusters, xs => xs.reduce((s, x) => s + x, 0) / xs.length, { resamples: 500, seed: 99 })
  const b2 = clusteredBootstrapCI(clusters, xs => xs.reduce((s, x) => s + x, 0) / xs.length, { resamples: 500, seed: 99 })
  assert.deepEqual(b1, b2)
  assert.ok(b1.ciLow > 0.18 && b1.ciHigh < 0.28)
  assert.throws(() => clusteredBootstrapCI([[0.1]], xs => xs[0]), /at least 2 clusters/)
  assert.throws(() => clusteredBootstrapCI([[], [0.1]], xs => xs[0]), /empty cluster/)

  // Holm-Bonferroni & Benjamini-Hochberg exact values + NaN/out-of-range throws
  const rawP = [0.01, 0.04, 0.03, 0.20]
  assert.deepEqual(holmBonferroni(rawP).map(v => Number(v.toFixed(4))), [0.04, 0.09, 0.09, 0.2])
  assert.deepEqual(benjaminiHochberg(rawP).map(v => Number(v.toFixed(4))), [0.04, 0.0533, 0.0533, 0.2])
  assert.throws(() => holmBonferroni([0.01, Number.NaN]), /finite/)
  assert.throws(() => benjaminiHochberg([-0.1, 0.5]), /\[0, 1\]/)

  // 2D Pareto hypervolume exact rectangle union
  const hv = computeParetoHypervolume2D(
    [{ costUsd: 1, quality: 2 }, { costUsd: 2, quality: 4 }, { costUsd: 2.5, quality: 3 }],
    { maxCostUsd: 4, minQuality: 0 },
  )
  assert.equal(hv.frontier.length, 2)
  assert.equal(hv.hypervolume, 10)

  // Neyman-Pearson O(n log n) sweep
  const np = neymanPearsonAtFrrCeiling([0.9, 0.8, 0.6, 0.7, 0.4, 0.2], [1, 1, 1, 0, 0, 0], 0.0)
  assert.equal(np.feasible, true)
  assert.equal(np.falseRejectionRate, 0)
  assert.ok(Math.abs(np.falseApprovalRate - 1 / 3) < 1e-12)
  assert.throws(() => neymanPearsonAtFrrCeiling([Number.NaN, 0.5], [1, 0], 0.1), /finite/)
  assert.throws(() => neymanPearsonAtFrrCeiling([0.8, 0.2], [1, 0], 1.5), /maxFrr/)
})
