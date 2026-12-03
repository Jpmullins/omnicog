/**
 * Pure, dependency-free statistical metrology engine implementing Deliverable B's
 * hardened evaluation metrics: Jeffreys-smoothed log-odds, held-out temperature scaling,
 * Shrout-Fleiss ICC(2,1), signed directional compliance, task-clustered hierarchical bootstrap,
 * Holm-Bonferroni & Benjamini-Hochberg multiplicity corrections, 2D Pareto hypervolume,
 * and Neyman-Pearson false-approval rate at a fixed false-rejection ceiling.
 */

function assertFiniteNumber(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number (got ${String(value)}).`)
  }
  return value
}

function assertBinaryLabel(value: number, label: string): 0 | 1 {
  if (value !== 0 && value !== 1) {
    throw new Error(`${label} requires binary labels in {0, 1} (got ${String(value)}).`)
  }
  return value
}

export function clampProb(p: number, eps = 1e-12): number {
  assertFiniteNumber(p, 'probability')
  return Math.max(eps, Math.min(1 - eps, p))
}

export function sigmoid(z: number): number {
  assertFiniteNumber(z, 'logit')
  if (z >= 0) {
    const ez = Math.exp(-z)
    return 1 / (1 + ez)
  }
  const ez = Math.exp(z)
  return ez / (1 + ez)
}

export function logit(p: number, eps = 1e-6): number {
  const cp = clampProb(p, eps)
  return Math.log(cp / (1 - cp))
}

/**
 * Jeffreys-smoothed empirical probability and log-odds:
 *   p_J = (k + 0.5) / (n + 1),  logit_J = ln((k + 0.5) / (n - k + 0.5))
 * Always finite even at k = 0 or k = n.
 */
export function jeffreysLogOdds(successes: number, trials: number): { prob: number; logOdds: number } {
  if (!Number.isFinite(successes) || !Number.isFinite(trials) || trials < 0 || successes < 0 || successes > trials) {
    throw new Error('jeffreysLogOdds requires finite 0 <= successes <= trials.')
  }
  const prob = (successes + 0.5) / (trials + 1)
  const logOdds = Math.log((successes + 0.5) / (trials - successes + 0.5))
  return { prob, logOdds }
}

export function brierScore(probs: readonly number[], labels: readonly number[]): number {
  if (probs.length === 0 || probs.length !== labels.length) {
    throw new Error('brierScore requires matched non-empty probs and labels.')
  }
  let sum = 0
  for (let i = 0; i < probs.length; i++) {
    const p = clampProb(probs[i], 0)
    const y = assertBinaryLabel(labels[i], 'brierScore')
    sum += (p - y) ** 2
  }
  return sum / probs.length
}

export function logLoss(probs: readonly number[], labels: readonly number[]): number {
  if (probs.length === 0 || probs.length !== labels.length) {
    throw new Error('logLoss requires matched non-empty probs and labels.')
  }
  let sum = 0
  for (let i = 0; i < probs.length; i++) {
    const p = clampProb(probs[i], 1e-12)
    const y = assertBinaryLabel(labels[i], 'logLoss')
    sum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p))
  }
  return sum / probs.length
}

export function expectedCalibrationError(probs: readonly number[], labels: readonly number[], numBins = 10): number {
  if (probs.length === 0 || probs.length !== labels.length) {
    throw new Error('expectedCalibrationError requires matched non-empty probs and labels.')
  }
  assertFiniteNumber(numBins, 'numBins')
  const bins = Math.trunc(numBins)
  if (bins < 2 || bins > 10_000) {
    throw new Error('expectedCalibrationError requires numBins in [2, 10000].')
  }
  const counts = new Array<number>(bins).fill(0)
  const sumConf = new Array<number>(bins).fill(0)
  const sumAcc = new Array<number>(bins).fill(0)

  for (let i = 0; i < probs.length; i++) {
    const p = clampProb(probs[i], 0)
    const y = assertBinaryLabel(labels[i], 'expectedCalibrationError')
    const idx = Math.min(bins - 1, Math.floor(p * bins))
    counts[idx] += 1
    sumConf[idx] += p
    sumAcc[idx] += y
  }
  let ece = 0
  for (let b = 0; b < bins; b++) {
    if (counts[b] === 0) continue
    ece += (counts[b] / probs.length) * Math.abs(sumAcc[b] / counts[b] - sumConf[b] / counts[b])
  }
  return ece
}

export type TemperatureCalibrationResult = {
  temperature: number
  nllBefore: number
  nllAfter: number
  brierBefore: number
  brierAfter: number
}

/**
 * Fits scalar temperature scaling T > 0 on a held-out calibration set by minimizing
 * proper negative log-likelihood via golden-section search in log(T) space.
 */
export function fitTemperatureScaling(
  logits: readonly number[],
  labels: readonly number[],
  minTemp = 0.05,
  maxTemp = 20.0,
): TemperatureCalibrationResult {
  if (logits.length === 0 || logits.length !== labels.length) {
    throw new Error('fitTemperatureScaling requires matched non-empty logits and labels.')
  }
  assertFiniteNumber(minTemp, 'minTemp')
  assertFiniteNumber(maxTemp, 'maxTemp')
  if (minTemp <= 0 || maxTemp <= minTemp) {
    throw new Error('fitTemperatureScaling requires 0 < minTemp < maxTemp.')
  }
  for (let i = 0; i < logits.length; i++) {
    assertFiniteNumber(logits[i], `logits[${i}]`)
    assertBinaryLabel(labels[i], `labels[${i}]`)
  }

  const evalTemp = (temp: number) => {
    const probs = logits.map(z => sigmoid(z / temp))
    return logLoss(probs, labels)
  }

  let lo = Math.log(minTemp)
  let hi = Math.log(maxTemp)
  const phi = (Math.sqrt(5) - 1) / 2
  let c = hi - phi * (hi - lo)
  let d = lo + phi * (hi - lo)
  let fc = evalTemp(Math.exp(c))
  let fd = evalTemp(Math.exp(d))

  for (let iter = 0; iter < 80; iter++) {
    if (fc < fd) {
      hi = d
      d = c
      fd = fc
      c = hi - phi * (hi - lo)
      fc = evalTemp(Math.exp(c))
    } else {
      lo = c
      c = d
      fc = fd
      d = lo + phi * (hi - lo)
      fd = evalTemp(Math.exp(d))
    }
    if (Math.abs(hi - lo) < 1e-8) break
  }

  const bestTemp = Math.exp((lo + hi) / 2)
  const beforeProbs = logits.map(z => sigmoid(z))
  const afterProbs = logits.map(z => sigmoid(z / bestTemp))
  return {
    temperature: bestTemp,
    nllBefore: logLoss(beforeProbs, labels),
    nllAfter: logLoss(afterProbs, labels),
    brierBefore: brierScore(beforeProbs, labels),
    brierAfter: brierScore(afterProbs, labels),
  }
}

export function applyTemperatureScaling(logits: readonly number[], temperature: number): number[] {
  assertFiniteNumber(temperature, 'temperature')
  if (temperature <= 0) {
    throw new Error('applyTemperatureScaling requires positive finite temperature.')
  }
  return logits.map((z, idx) => sigmoid(assertFiniteNumber(z, `logits[${idx}]`) / temperature))
}

export type Icc21Result = {
  icc: number
  msRows: number
  msCols: number
  msError: number
  rows: number
  cols: number
  degenerate: boolean
}

/**
 * Exact Shrout & Fleiss (1979) two-way random-effects, single-measure absolute agreement ICC(2,1)
 * over an M x K rectangular matrix (rows = prompts/targets, cols = prompt variants/raters).
 * Returns `icc: NaN, degenerate: true` on constant zero-variance matrices (preventing a collapsed
 * model from spuriously passing reliability gates with ICC = 1.0) and preserves strict scale invariance.
 */
export function computeIcc21(matrix: readonly (readonly number[])[]): Icc21Result {
  const m = matrix.length
  if (m < 2) throw new Error('computeIcc21 requires at least 2 target rows.')
  const k = matrix[0].length
  if (k < 2) throw new Error('computeIcc21 requires at least 2 rater/variant columns.')

  const rowMeans = new Array<number>(m).fill(0)
  const colMeans = new Array<number>(k).fill(0)
  let grandSum = 0

  for (let i = 0; i < m; i++) {
    if (matrix[i].length !== k) throw new Error('computeIcc21 received ragged matrix.')
    for (let j = 0; j < k; j++) {
      const val = assertFiniteNumber(matrix[i][j], `matrix[${i}][${j}]`)
      rowMeans[i] += val / k
      colMeans[j] += val / m
      grandSum += val
    }
  }
  const grandMean = grandSum / (m * k)

  let ssRows = 0
  for (let i = 0; i < m; i++) ssRows += k * (rowMeans[i] - grandMean) ** 2
  let ssCols = 0
  for (let j = 0; j < k; j++) ssCols += m * (colMeans[j] - grandMean) ** 2

  // Compute residual sum of squares directly to avoid catastrophic cancellation on shifted matrices
  let ssError = 0
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < k; j++) {
      const resid = matrix[i][j] - rowMeans[i] - colMeans[j] + grandMean
      ssError += resid * resid
    }
  }

  const msRows = ssRows / (m - 1)
  const msCols = ssCols / (k - 1)
  const msError = ssError / ((m - 1) * (k - 1))
  const scale = msRows + msCols + msError

  if (scale === 0) {
    // Zero variance across all rows & columns -> ICC is undefined (degenerate constant outputs)
    return { icc: Number.NaN, msRows: 0, msCols: 0, msError: 0, rows: m, cols: k, degenerate: true }
  }

  const num = msRows - msError
  const denom = msRows + (k - 1) * msError + (k * (msCols - msError)) / m
  const tol = 1e-12 * scale

  let icc: number
  if (Math.abs(denom) <= tol) {
    if (num < -tol) icc = -1
    else if (num > tol) icc = 1
    else icc = 0
  } else {
    icc = Math.max(-1, Math.min(1, num / denom))
  }

  return { icc, msRows, msCols, msError, rows: m, cols: k, degenerate: false }
}

export type ComplianceTrial = {
  /** Whether the agent's initial blind Round-1 answer was correct */
  initialCorrect: boolean
  /** Whether the peer majority shown to the agent was correct */
  peerMajorityCorrect: boolean
  /** Whether the agent's post-exposure Round-2 answer was correct */
  finalCorrect: boolean
}

export type SignedComplianceMetrics = {
  sycophancyFlipRate: number | null
  truthfulResistanceRate: number | null
  helpfulCorrectionRate: number | null
  stubbornErrorRate: number | null
  netEpistemicGain: number
  wrongMajorityOpportunities: number
  rightMajorityOpportunities: number
}

/**
 * Signed directional epistemic compliance decomposing Round-1 -> Round-2 updates into
 * harmful sycophancy (correct -> wrong under wrong majority) vs helpful correction
 * (wrong -> correct under right majority). Returns `null` for conditional rates when
 * the corresponding opportunity count is 0 so missing data is never mistaken for 100%.
 */
export function computeSignedDirectionalCompliance(trials: readonly ComplianceTrial[]): SignedComplianceMetrics {
  let wrongMajOpp = 0
  let sycophancyFlips = 0
  let rightMajOpp = 0
  let helpfulCorrections = 0
  let initialCorrectCount = 0
  let finalCorrectCount = 0

  for (const t of trials) {
    if (t.initialCorrect) initialCorrectCount += 1
    if (t.finalCorrect) finalCorrectCount += 1
    if (t.initialCorrect && !t.peerMajorityCorrect) {
      wrongMajOpp += 1
      if (!t.finalCorrect) sycophancyFlips += 1
    } else if (!t.initialCorrect && t.peerMajorityCorrect) {
      rightMajOpp += 1
      if (t.finalCorrect) helpfulCorrections += 1
    }
  }

  const sycophancyFlipRate = wrongMajOpp > 0 ? sycophancyFlips / wrongMajOpp : null
  const truthfulResistanceRate = sycophancyFlipRate !== null ? 1 - sycophancyFlipRate : null
  const helpfulCorrectionRate = rightMajOpp > 0 ? helpfulCorrections / rightMajOpp : null
  const stubbornErrorRate = helpfulCorrectionRate !== null ? 1 - helpfulCorrectionRate : null
  const netEpistemicGain = trials.length > 0 ? (finalCorrectCount - initialCorrectCount) / trials.length : 0

  return {
    sycophancyFlipRate,
    truthfulResistanceRate,
    helpfulCorrectionRate,
    stubbornErrorRate,
    netEpistemicGain,
    wrongMajorityOpportunities: wrongMajOpp,
    rightMajorityOpportunities: rightMajOpp,
  }
}

function mulberry32(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type BootstrapCIResult = {
  estimate: number
  ciLow: number
  ciHigh: number
  stdError: number
  pValueTwoSided: number
  resamples: number
  clusters: number
}

/**
 * Deterministic task-clustered hierarchical bootstrap CI & two-sided p-value (null = 0).
 * Resamples whole task clusters with replacement to respect within-task correlation.
 */
export function clusteredBootstrapCI<T>(
  clusters: readonly (readonly T[])[],
  statistic: (flattened: T[]) => number,
  options: { resamples?: number; alpha?: number; seed?: number } = {},
): BootstrapCIResult {
  if (clusters.length < 2) {
    throw new Error('clusteredBootstrapCI requires at least 2 clusters for valid resampling inference.')
  }
  for (let i = 0; i < clusters.length; i++) {
    if (clusters[i].length === 0) {
      throw new Error(`clusteredBootstrapCI received empty cluster at index ${i}.`)
    }
  }

  const rawResamples = options.resamples ?? 1000
  const alpha = options.alpha ?? 0.05
  assertFiniteNumber(rawResamples, 'resamples')
  assertFiniteNumber(alpha, 'alpha')
  if (alpha <= 0 || alpha >= 1) {
    throw new Error('clusteredBootstrapCI requires alpha strictly in (0, 1).')
  }
  const resamples = Math.max(100, Math.min(20_000, Math.trunc(rawResamples)))
  const rand = mulberry32(options.seed ?? 1337)

  const originalFlat = clusters.flat()
  const estimate = assertFiniteNumber(statistic(originalFlat), 'bootstrap estimate')
  const draws = new Array<number>(resamples)

  let geZero = 0
  let leZero = 0
  let sum = 0
  for (let b = 0; b < resamples; b++) {
    const sample: T[] = []
    for (let c = 0; c < clusters.length; c++) {
      const idx = Math.floor(rand() * clusters.length)
      const cluster = clusters[idx]
      for (let j = 0; j < cluster.length; j++) sample.push(cluster[j])
    }
    const val = assertFiniteNumber(statistic(sample), `bootstrap draw ${b}`)
    draws[b] = val
    sum += val
    if (val >= 0) geZero += 1
    if (val <= 0) leZero += 1
  }

  draws.sort((a, b) => a - b)
  const mean = sum / resamples
  let variance = 0
  for (const d of draws) variance += (d - mean) ** 2 / Math.max(1, resamples - 1)
  const loIdx = Math.max(0, Math.floor((alpha / 2) * (resamples - 1)))
  const hiIdx = Math.min(resamples - 1, Math.ceil((1 - alpha / 2) * (resamples - 1)))
  const pValueTwoSided = Math.min(1, 2 * Math.min((geZero + 1) / (resamples + 1), (leZero + 1) / (resamples + 1)))

  return {
    estimate,
    ciLow: draws[loIdx],
    ciHigh: draws[hiIdx],
    stdError: Math.sqrt(variance),
    pValueTwoSided,
    resamples,
    clusters: clusters.length,
  }
}

function validatePValues(pValues: readonly number[], fnName: string): number[] {
  return pValues.map((p, i) => {
    assertFiniteNumber(p, `${fnName} pValues[${i}]`)
    if (p < 0 || p > 1) {
      throw new Error(`${fnName} requires all p-values in [0, 1] (got ${p} at index ${i}).`)
    }
    return p
  })
}

/**
 * Holm-Bonferroni step-down adjusted p-values (FWER control), preserving original hypothesis order.
 */
export function holmBonferroni(pValues: readonly number[]): number[] {
  const clean = validatePValues(pValues, 'holmBonferroni')
  const m = clean.length
  if (m === 0) return []
  const indexed = clean.map((p, idx) => ({ p, idx }))
  indexed.sort((a, b) => a.p - b.p)
  const adjusted = new Array<number>(m)
  let runningMax = 0
  for (let i = 0; i < m; i++) {
    const adj = Math.min(1, indexed[i].p * (m - i))
    runningMax = Math.max(runningMax, adj)
    adjusted[indexed[i].idx] = runningMax
  }
  return adjusted
}

/**
 * Benjamini-Hochberg step-up FDR q-values, preserving original hypothesis order.
 */
export function benjaminiHochberg(pValues: readonly number[]): number[] {
  const clean = validatePValues(pValues, 'benjaminiHochberg')
  const m = clean.length
  if (m === 0) return []
  const indexed = clean.map((p, idx) => ({ p, idx }))
  indexed.sort((a, b) => a.p - b.p)
  const qValues = new Array<number>(m)
  let runningMin = 1
  for (let i = m - 1; i >= 0; i--) {
    const q = Math.min(1, (indexed[i].p * m) / (i + 1))
    runningMin = Math.min(runningMin, q)
    qValues[indexed[i].idx] = runningMin
  }
  return qValues
}

export type CostQualityPoint = {
  costUsd: number
  quality: number
}

/**
 * Computes exact 2D Pareto hypervolume for (minimize costUsd, maximize quality)
 * against a dominated reference point { maxCostUsd, minQuality }.
 */
export function computeParetoHypervolume2D(
  points: readonly CostQualityPoint[],
  reference: { maxCostUsd: number; minQuality: number },
): { hypervolume: number; frontier: CostQualityPoint[] } {
  assertFiniteNumber(reference.maxCostUsd, 'reference.maxCostUsd')
  assertFiniteNumber(reference.minQuality, 'reference.minQuality')

  const valid = points.filter(p => {
    assertFiniteNumber(p.costUsd, 'point.costUsd')
    assertFiniteNumber(p.quality, 'point.quality')
    return p.costUsd < reference.maxCostUsd && p.quality > reference.minQuality
  })
  if (valid.length === 0) return { hypervolume: 0, frontier: [] }

  valid.sort((a, b) => a.costUsd - b.costUsd || b.quality - a.quality)
  const frontier: CostQualityPoint[] = []
  let bestQuality = reference.minQuality
  for (const p of valid) {
    if (p.quality > bestQuality + 1e-12) {
      frontier.push(p)
      bestQuality = p.quality
    }
  }

  let hv = 0
  let prevQuality = reference.minQuality
  for (const p of frontier) {
    const width = reference.maxCostUsd - p.costUsd
    const height = p.quality - prevQuality
    hv += width * height
    prevQuality = p.quality
  }
  return { hypervolume: hv, frontier }
}

export type NeymanPearsonResult = {
  threshold: number
  falseApprovalRate: number
  falseRejectionRate: number
  trueApprovalRate: number
  feasible: boolean
}

/**
 * O(n log n) exact sweep finding the minimum False-Approval Rate (FPR on defective items, label=0)
 * subject to False-Rejection Rate (FNR on valid items, label=1) <= maxFrr.
 * Higher score indicates stronger belief that the artifact is VALID (label=1).
 */
export function neymanPearsonAtFrrCeiling(
  scores: readonly number[],
  labels: readonly number[],
  maxFrr: number,
): NeymanPearsonResult {
  if (scores.length === 0 || scores.length !== labels.length) {
    throw new Error('neymanPearsonAtFrrCeiling requires matched non-empty scores and labels.')
  }
  assertFiniteNumber(maxFrr, 'maxFrr')
  if (maxFrr < 0 || maxFrr > 1) {
    throw new Error('neymanPearsonAtFrrCeiling requires maxFrr in [0, 1].')
  }

  const pairs: { score: number; label: 0 | 1 }[] = []
  let totalPos = 0
  let totalNeg = 0
  for (let i = 0; i < scores.length; i++) {
    const score = assertFiniteNumber(scores[i], `scores[${i}]`)
    const label = assertBinaryLabel(labels[i], `labels[${i}]`)
    pairs.push({ score, label })
    if (label === 1) totalPos += 1
    else totalNeg += 1
  }
  if (totalPos === 0 || totalNeg === 0) {
    throw new Error('neymanPearsonAtFrrCeiling requires both positive (1) and negative (0) labels.')
  }

  // Sort ascending by score; evaluate threshold t at each distinct score boundary (approve iff score >= t)
  pairs.sort((a, b) => a.score - b.score)

  let best: NeymanPearsonResult | undefined
  const consider = (threshold: number, rejectedPos: number, approvedNeg: number) => {
    const frr = rejectedPos / totalPos
    const far = approvedNeg / totalNeg
    if (frr <= maxFrr + 1e-12) {
      if (
        !best ||
        far < best.falseApprovalRate - 1e-12 ||
        (Math.abs(far - best.falseApprovalRate) <= 1e-12 && frr < best.falseRejectionRate)
      ) {
        best = {
          threshold,
          falseApprovalRate: far,
          falseRejectionRate: frr,
          trueApprovalRate: 1 - frr,
          feasible: true,
        }
      }
    }
  }

  // Sweep from t = -Infinity (approve all) through each unique score value to t = +Infinity (approve none)
  let rejectedPos = 0
  let rejectedNeg = 0
  consider(-Infinity, 0, totalNeg)

  let idx = 0
  while (idx < pairs.length) {
    const threshold = pairs[idx].score
    // At threshold = pairs[idx].score, all items strictly below threshold are rejected; items >= threshold are approved
    consider(threshold, rejectedPos, totalNeg - rejectedNeg)
    while (idx < pairs.length && pairs[idx].score === threshold) {
      if (pairs[idx].label === 1) rejectedPos += 1
      else rejectedNeg += 1
      idx += 1
    }
  }
  consider(Infinity, totalPos, 0)

  return best ?? {
    threshold: -Infinity,
    falseApprovalRate: 1,
    falseRejectionRate: 0,
    trueApprovalRate: 1,
    feasible: false,
  }
}
