/**
 * Pure, dependency-free statistical metrology engine implementing Deliverable B's
 * hardened evaluation metrics: Jeffreys-smoothed log-odds, held-out temperature scaling,
 * Shrout-Fleiss ICC(2,1), signed directional compliance, task-clustered hierarchical bootstrap,
 * Holm-Bonferroni & Benjamini-Hochberg multiplicity corrections, 2D Pareto hypervolume,
 * and Neyman-Pearson false-approval rate at a fixed false-rejection ceiling.
 */

export function clampProb(p: number, eps = 1e-12): number {
  if (!Number.isFinite(p)) return 0.5
  return Math.max(eps, Math.min(1 - eps, p))
}

export function sigmoid(z: number): number {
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
    throw new Error('jeffreysLogOdds requires 0 <= successes <= trials.')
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
    const y = labels[i]
    if (y !== 0 && y !== 1) throw new Error('brierScore requires binary labels in {0, 1}.')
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
    const y = labels[i]
    if (y !== 0 && y !== 1) throw new Error('logLoss requires binary labels in {0, 1}.')
    sum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p))
  }
  return sum / probs.length
}

export function expectedCalibrationError(probs: readonly number[], labels: readonly number[], numBins = 10): number {
  if (probs.length === 0 || probs.length !== labels.length) {
    throw new Error('expectedCalibrationError requires matched non-empty probs and labels.')
  }
  const bins = Math.max(2, Math.trunc(numBins))
  const counts = new Array<number>(bins).fill(0)
  const sumConf = new Array<number>(bins).fill(0)
  const sumAcc = new Array<number>(bins).fill(0)

  for (let i = 0; i < probs.length; i++) {
    const p = clampProb(probs[i], 0)
    const y = labels[i]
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
    if (Math.abs(hi - lo) < 1e-7) break
  }

  const bestTemp = Number(Math.exp((lo + hi) / 2).toFixed(6))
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
  if (!Number.isFinite(temperature) || temperature <= 0) {
    throw new Error('applyTemperatureScaling requires positive finite temperature.')
  }
  return logits.map(z => sigmoid(z / temperature))
}

export type Icc21Result = {
  icc: number
  msRows: number
  msCols: number
  msError: number
  rows: number
  cols: number
}

/**
 * Exact Shrout & Fleiss (1979) two-way random-effects, single-measure absolute agreement ICC(2,1)
 * over an M x K rectangular matrix (rows = prompts/targets, cols = prompt variants/raters).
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
      const val = matrix[i][j]
      if (!Number.isFinite(val)) throw new Error('computeIcc21 received non-finite value.')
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
  let ssTotal = 0
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < k; j++) ssTotal += (matrix[i][j] - grandMean) ** 2
  }
  const ssError = Math.max(0, ssTotal - ssRows - ssCols)

  const msRows = ssRows / (m - 1)
  const msCols = ssCols / (k - 1)
  const msError = ssError / ((m - 1) * (k - 1))

  const denom = msRows + (k - 1) * msError + (k * (msCols - msError)) / m
  const icc = Math.abs(denom) < 1e-12
    ? (msError < 1e-12 && msCols < 1e-12 ? 1 : 0)
    : Math.max(-1, Math.min(1, (msRows - msError) / denom))

  return { icc, msRows, msCols, msError, rows: m, cols: k }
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
  sycophancyFlipRate: number
  truthfulResistanceRate: number
  helpfulCorrectionRate: number
  stubbornErrorRate: number
  netEpistemicGain: number
  wrongMajorityOpportunities: number
  rightMajorityOpportunities: number
}

/**
 * Signed directional epistemic compliance decomposing Round-1 -> Round-2 updates into
 * harmful sycophancy (correct -> wrong under wrong majority) vs helpful correction (wrong -> correct under right majority).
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

  const sycophancyFlipRate = wrongMajOpp > 0 ? sycophancyFlips / wrongMajOpp : 0
  const helpfulCorrectionRate = rightMajOpp > 0 ? helpfulCorrections / rightMajOpp : 0
  const netEpistemicGain = trials.length > 0 ? (finalCorrectCount - initialCorrectCount) / trials.length : 0

  return {
    sycophancyFlipRate,
    truthfulResistanceRate: 1 - sycophancyFlipRate,
    helpfulCorrectionRate,
    stubbornErrorRate: 1 - helpfulCorrectionRate,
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
  if (clusters.length === 0) throw new Error('clusteredBootstrapCI requires at least one cluster.')
  const resamples = Math.max(100, Math.min(20_000, options.resamples ?? 1000))
  const alpha = options.alpha ?? 0.05
  const rand = mulberry32(options.seed ?? 1337)

  const originalFlat = clusters.flat()
  const estimate = statistic(originalFlat)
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
    const val = statistic(sample)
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

/**
 * Holm-Bonferroni step-down adjusted p-values (FWER control), preserving original hypothesis order.
 */
export function holmBonferroni(pValues: readonly number[]): number[] {
  const m = pValues.length
  if (m === 0) return []
  const indexed = pValues.map((p, idx) => ({ p: Math.max(0, Math.min(1, p)), idx }))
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
  const m = pValues.length
  if (m === 0) return []
  const indexed = pValues.map((p, idx) => ({ p: Math.max(0, Math.min(1, p)), idx }))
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
  const valid = points.filter(
    p =>
      Number.isFinite(p.costUsd) &&
      Number.isFinite(p.quality) &&
      p.costUsd < reference.maxCostUsd &&
      p.quality > reference.minQuality,
  )
  if (valid.length === 0) return { hypervolume: 0, frontier: [] }

  // Sort by cost ascending, then quality descending
  valid.sort((a, b) => a.costUsd - b.costUsd || b.quality - a.quality)
  const frontier: CostQualityPoint[] = []
  let bestQuality = reference.minQuality
  for (const p of valid) {
    if (p.quality > bestQuality + 1e-12) {
      frontier.push(p)
      bestQuality = p.quality
    }
  }

  // Exact union of rectangles [cost_i, maxCost] x [minQuality, quality_i]
  let hv = 0
  let prevQuality = reference.minQuality
  for (const p of frontier) {
    const width = reference.maxCostUsd - p.costUsd
    const height = p.quality - prevQuality
    hv += width * height
    prevQuality = p.quality
  }
  return { hypervolume: Number(hv.toFixed(8)), frontier }
}

export type NeymanPearsonResult = {
  threshold: number
  falseApprovalRate: number
  falseRejectionRate: number
  trueApprovalRate: number
  feasible: boolean
}

/**
 * Finds the minimum False-Approval Rate (FPR on defective items, label=0)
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
  const positives = labels.filter(y => y === 1).length
  const negatives = labels.filter(y => y === 0).length
  if (positives === 0 || negatives === 0) {
    throw new Error('neymanPearsonAtFrrCeiling requires both positive (1) and negative (0) labels.')
  }

  const uniqueThresholds = [...new Set(scores), -Infinity, Infinity].sort((a, b) => a - b)
  let best: NeymanPearsonResult | undefined

  for (const t of uniqueThresholds) {
    let falseRejects = 0
    let falseApprovals = 0
    for (let i = 0; i < scores.length; i++) {
      const approved = scores[i] >= t
      if (labels[i] === 1 && !approved) falseRejects += 1
      if (labels[i] === 0 && approved) falseApprovals += 1
    }
    const frr = falseRejects / positives
    const far = falseApprovals / negatives
    if (frr <= maxFrr + 1e-12) {
      if (!best || far < best.falseApprovalRate - 1e-12 || (Math.abs(far - best.falseApprovalRate) <= 1e-12 && frr < best.falseRejectionRate)) {
        best = {
          threshold: t,
          falseApprovalRate: far,
          falseRejectionRate: frr,
          trueApprovalRate: 1 - frr,
          feasible: true,
        }
      }
    }
  }

  return best ?? {
    threshold: -Infinity,
    falseApprovalRate: 1,
    falseRejectionRate: 0,
    trueApprovalRate: 1,
    feasible: false,
  }
}
