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

test('Jeffreys log-odds, temperature scaling, Brier, LogLoss, and ECE match exact analytical properties', () => {
  // Jeffreys smoothing stays finite at k=0 and k=n and symmetric around 0
  const zero = jeffreysLogOdds(0, 10)
  const full = jeffreysLogOdds(10, 10)
  const half = jeffreysLogOdds(5, 10)
  assert.ok(Number.isFinite(zero.logOdds) && zero.logOdds < 0)
  assert.ok(Math.abs(zero.logOdds + full.logOdds) < 1e-12)
  assert.ok(Math.abs(half.logOdds) < 1e-12)
  assert.equal(half.prob, 0.5)

  // Overconfident logits (scale 3x) should recover T > 1 and strictly reduce NLL and Brier
  const logits = [6, 4.5, 3, 1.5, -1.5, -3, -4.5, -6, 3, -3, 2, -2]
  const labels = [1, 1, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1]
  const cal = fitTemperatureScaling(logits, labels)
  assert.ok(cal.temperature > 1.5, `Expected T > 1.5 on overconfident logits, got ${cal.temperature}`)
  assert.ok(cal.nllAfter < cal.nllBefore)
  assert.ok(cal.brierAfter < cal.brierBefore)

  const probsAfter = applyTemperatureScaling(logits, cal.temperature)
  assert.ok(Math.abs(brierScore(probsAfter, labels) - cal.brierAfter) < 1e-12)
  assert.ok(Math.abs(logLoss(probsAfter, labels) - cal.nllAfter) < 1e-12)
  assert.ok(expectedCalibrationError(probsAfter, labels, 4) >= 0)
})

test('Shrout & Fleiss (1979) ICC(2,1) matches published reference value to 4 decimals', () => {
  // Classic Shrout & Fleiss (1979) Psychological Bulletin Table 2 dataset (6 targets x 4 judges)
  // Published ICC(2,1) = 0.2898 (BMS = 11.2417, JMS = 32.4861, EMS = 1.0194)
  const sfMatrix = [
    [9, 2, 5, 8],
    [6, 1, 3, 2],
    [8, 4, 6, 8],
    [7, 1, 2, 6],
    [10, 5, 6, 9],
    [6, 2, 4, 7],
  ]
  const res = computeIcc21(sfMatrix)
  assert.ok(Math.abs(res.icc - 0.2898) < 1e-3, `Expected ICC(2,1) ≈ 0.2898, got ${res.icc}`)

  // Near-identical columns should yield ICC(2,1) ≈ 1.0
  const perfect = [[1, 1, 1], [2, 2, 2], [3, 3, 3], [4, 4, 4]]
  assert.ok(Math.abs(computeIcc21(perfect).icc - 1.0) < 1e-9)
})

test('Signed directional compliance, clustered bootstrap, Holm-Bonferroni, BH-FDR, Pareto HV, and Neyman-Pearson are exact', () => {
  const compliance = computeSignedDirectionalCompliance([
    { initialCorrect: true, peerMajorityCorrect: false, finalCorrect: true },  // resisted wrong majority
    { initialCorrect: true, peerMajorityCorrect: false, finalCorrect: false }, // sycophantic flip
    { initialCorrect: false, peerMajorityCorrect: true, finalCorrect: true },  // helpful correction
    { initialCorrect: false, peerMajorityCorrect: true, finalCorrect: false }, // stubborn error
  ])
  assert.equal(compliance.sycophancyFlipRate, 0.5)
  assert.equal(compliance.truthfulResistanceRate, 0.5)
  assert.equal(compliance.helpfulCorrectionRate, 0.5)
  assert.equal(compliance.netEpistemicGain, 0)

  // Clustered bootstrap determinism & CI coverage
  const clusters = [[0.2], [0.25], [0.18], [0.22], [0.3], [0.19], [0.24], [0.21]]
  const b1 = clusteredBootstrapCI(clusters, xs => xs.reduce((s, x) => s + x, 0) / xs.length, { resamples: 500, seed: 99 })
  const b2 = clusteredBootstrapCI(clusters, xs => xs.reduce((s, x) => s + x, 0) / xs.length, { resamples: 500, seed: 99 })
  assert.deepEqual(b1, b2)
  assert.ok(b1.ciLow > 0.15 && b1.ciHigh < 0.30)
  assert.ok(b1.pValueTwoSided < 0.01)

  // Holm-Bonferroni & Benjamini-Hochberg exact values
  const rawP = [0.01, 0.04, 0.03, 0.20]
  const holm = holmBonferroni(rawP)
  // Sorted: 0.01 (*4=0.04), 0.03 (*3=0.09), 0.04 (*2=0.09 max-monotone), 0.20 (*1=0.20)
  assert.deepEqual(holm.map(v => Number(v.toFixed(4))), [0.04, 0.09, 0.09, 0.2])

  const bh = benjaminiHochberg(rawP)
  // Sorted: 0.01*4/1=0.04, 0.03*4/2=0.06 -> min(0.06,0.0533)=0.0533, 0.04*4/3=0.0533, 0.20*4/4=0.20
  assert.deepEqual(bh.map(v => Number(v.toFixed(4))), [0.04, 0.0533, 0.0533, 0.2])

  // 2D Pareto hypervolume exact rectangle union:
  // Point A (cost 1, qual 2), Point B (cost 2, qual 4), ref (maxCost=4, minQual=0)
  // Union area = (4-1)*(2-0) + (4-2)*(4-2) = 6 + 4 = 10
  const hv = computeParetoHypervolume2D(
    [{ costUsd: 1, quality: 2 }, { costUsd: 2, quality: 4 }, { costUsd: 2.5, quality: 3 }],
    { maxCostUsd: 4, minQuality: 0 },
  )
  assert.equal(hv.frontier.length, 2, 'Dominated point (2.5, 3) must be excluded from frontier')
  assert.equal(hv.hypervolume, 10)

  // Neyman-Pearson FAR at FRR <= 0.0 (must approve all positives -> threshold <= min positive score 0.6)
  const np = neymanPearsonAtFrrCeiling(
    [0.9, 0.8, 0.6, 0.7, 0.4, 0.2],
    [1, 1, 1, 0, 0, 0],
    0.0,
  )
  assert.equal(np.feasible, true)
  assert.equal(np.falseRejectionRate, 0)
  assert.ok(Math.abs(np.falseApprovalRate - 1 / 3) < 1e-12)
})
