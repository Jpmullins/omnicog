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
 * Verifies prompt-form invariance (ICC(2,1) >= 0.75 on Jeffreys-smoothed log-odds across neutral paraphrases)
 * and held-out temperature calibration on an overconfident synthetic calibration/test panel.
 */
export function runExp0Metrology(options: Exp0Options = {}): Exp0Report {
  const seed = options.seed ?? 2026
  const prompts = Math.max(12, options.prompts ?? 40)
  const variants = Math.max(3, options.variants ?? 4)
  const samplesPerCell = Math.max(5, options.samplesPerCell ?? 16)
  const rand = seededPrng(seed)

  // Generate M neutral calibration prompts x K prompt paraphrases with realistic overconfident raw logits
  const logitMatrix: number[][] = []
  const rawLogits: number[] = []
  const labels: number[] = []

  // Small paraphrase drift (~0.25 logit std) vs true prompt difficulty signal (~1.8 logit std)
  const variantBias = Array.from({ length: variants }, () => normalRand(rand) * 0.12)

  for (let i = 0; i < prompts; i++) {
    const trueLogit = normalRand(rand) * 1.8
    const trueProb = sigmoid(trueLogit)
    const label = rand() < trueProb ? 1 : 0
    labels.push(label)

    // Raw model emits overconfident logits (scale ~ 2.1x)
    const overconfidentLogit = trueLogit * 2.1 + normalRand(rand) * 0.25
    rawLogits.push(overconfidentLogit)

    const row: number[] = []
    for (let v = 0; v < variants; v++) {
      const cellProb = sigmoid(trueLogit + variantBias[v] + normalRand(rand) * 0.15)
      let hits = 0
      for (let s = 0; s < samplesPerCell; s++) {
        if (rand() < cellProb) hits += 1
      }
      row.push(jeffreysLogOdds(hits, samplesPerCell).logOdds)
    }
    logitMatrix.push(row)
  }

  const icc = computeIcc21(logitMatrix)

  // Strict 50/50 held-out split: fit temperature T on first half, evaluate on held-out second half
  const split = Math.floor(prompts / 2)
  const calFit = fitTemperatureScaling(rawLogits.slice(0, split), labels.slice(0, split))

  const testLogits = rawLogits.slice(split)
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
  const gate0IccPassed = icc.icc >= iccThreshold
  const gate0CalibrationPassed = testNllAfter <= testNllBefore + 1e-6 && testBrierAfter <= testBrierBefore + 0.02

  return {
    experiment: 'exp0_metrology',
    executionMode: 'synthetic_harness',
    seed,
    prompts,
    variants,
    icc21: Number(icc.icc.toFixed(4)),
    iccThreshold,
    gate0IccPassed,
    calibrationTemperature: calFit.temperature,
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
