import {
  applyTemperatureScaling,
  brierScore,
  computeIcc21,
  expectedCalibrationError,
  fitTemperatureScaling,
  jeffreysLogOdds,
  logLoss,
  sigmoid,
} from './stats.js'

export type Exp0Options = {
  seed?: number
  prompts?: number
  variants?: number
  samplesPerCell?: number
}

export type Exp0Report = {
  experiment: 'exp0_metrology'
  executionMode: 'synthetic_harness' | 'live_provider'
  seed: number
  prompts: number
  variants: number
  icc21: number
  iccThreshold: number
  gate0IccPassed: boolean
  calibrationTemperature: number
  testBrierBefore: number
  testBrierAfter: number
  testNllBefore: number
  testNllAfter: number
  testEceBefore: number
  testEceAfter: number
  gate0CalibrationPassed: boolean
  passed: boolean
}

function seededPrng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function normalRand(rand: () => number): number {
  const u1 = Math.max(1e-12, rand())
  const u2 = rand()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

/**
 * Experiment 0: Measurement & Calibration Validation.
 * Generates a single coherent overconfident model logit panel across M neutral prompts x K
 * prompt paraphrases, validates prompt-form invariance via ICC(2,1) >= 0.75 on Jeffreys-smoothed
 * log-odds, and verifies strict held-out temperature calibration improving NLL, Brier, and ECE.
 */
export function runExp0Metrology(options: Exp0Options = {}): Exp0Report {
  const seed = options.seed ?? 2026
  const prompts = Math.max(64, Math.min(500, options.prompts ?? 64))
  const variants = Math.max(3, Math.min(12, options.variants ?? 4))
  const samplesPerCell = Math.max(8, Math.min(100, options.samplesPerCell ?? 16))
  const rand = seededPrng(seed)

  const logitMatrix: number[][] = []
  const meanRawLogits: number[] = []
  const labels: number[] = []
  const variantBias = Array.from({ length: variants }, () => normalRand(rand) * 0.12)

  for (let i = 0; i < prompts; i++) {
    const trueLogit = normalRand(rand) * 1.6
    const label = rand() < sigmoid(trueLogit) ? 1 : 0
    labels.push(label)

    // Coherent overconfident model: same base model logit (2.4x scale) generates both paraphrase cells and calibration logits
    const modelBaseLogit = trueLogit * 2.4 + normalRand(rand) * 0.2
    const row: number[] = []
    let variantLogitSum = 0

    for (let v = 0; v < variants; v++) {
      const variantLogit = modelBaseLogit + variantBias[v] + normalRand(rand) * 0.15
      variantLogitSum += variantLogit
      const cellProb = sigmoid(variantLogit)
      let hits = 0
      for (let s = 0; s < samplesPerCell; s++) {
        if (rand() < cellProb) hits += 1
      }
      row.push(jeffreysLogOdds(hits, samplesPerCell).logOdds)
    }
    logitMatrix.push(row)
    meanRawLogits.push(variantLogitSum / variants)
  }

  const icc = computeIcc21(logitMatrix)

  // Strict 50/50 held-out split: fit T on calibration half, score on untouched test half
  const split = Math.floor(prompts / 2)
  const calFit = fitTemperatureScaling(meanRawLogits.slice(0, split), labels.slice(0, split))

  const testLogits = meanRawLogits.slice(split)
  const testLabels = labels.slice(split)
  const testBeforeProbs = testLogits.map(z => sigmoid(z))
  const testAfterProbs = applyTemperatureScaling(testLogits, calFit.temperature)

  const testBrierBefore = brierScore(testBeforeProbs, testLabels)
  const testBrierAfter = brierScore(testAfterProbs, testLabels)
  const testNllBefore = logLoss(testBeforeProbs, testLabels)
  const testNllAfter = logLoss(testAfterProbs, testLabels)
  const testEceBefore = expectedCalibrationError(testBeforeProbs, testLabels, 8)
  const testEceAfter = expectedCalibrationError(testAfterProbs, testLabels, 8)

  const iccThreshold = 0.75
  const gate0IccPassed = !icc.degenerate && Number.isFinite(icc.icc) && icc.icc >= iccThreshold
  const gate0CalibrationPassed =
    testNllAfter <= testNllBefore + 1e-6 &&
    testBrierAfter <= testBrierBefore + 1e-3 &&
    testEceAfter <= testEceBefore + 0.02

  return {
    experiment: 'exp0_metrology',
    executionMode: 'synthetic_harness',
    seed,
    prompts,
    variants,
    icc21: Number.isFinite(icc.icc) ? Number(icc.icc.toFixed(4)) : Number.NaN,
    iccThreshold,
    gate0IccPassed,
    calibrationTemperature: Number(calFit.temperature.toFixed(6)),
    testBrierBefore: Number(testBrierBefore.toFixed(4)),
    testBrierAfter: Number(testBrierAfter.toFixed(4)),
    testNllBefore: Number(testNllBefore.toFixed(4)),
    testNllAfter: Number(testNllAfter.toFixed(4)),
    testEceBefore: Number(testEceBefore.toFixed(4)),
    testEceAfter: Number(testEceAfter.toFixed(4)),
    gate0CalibrationPassed,
    passed: gate0IccPassed && gate0CalibrationPassed,
  }
}
