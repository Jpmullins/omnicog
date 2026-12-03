import type {
  AdjudicationPolicy,
  ClaimStance,
  DissentDossier,
  EvidenceReceipt,
  InternalClaimRecord,
  ModelFamily,
  RoleSpec,
} from './types.js'

export function checkSeparationOfDuties(params: {
  authorId: string
  authorFamily: ModelFamily
  reviewer: RoleSpec
  separationOfDuties: boolean
  distinctFamilyFromAuthor: boolean
}): { allowed: boolean; reason?: string } {
  if (params.separationOfDuties && params.authorId === params.reviewer.id) {
    return { allowed: false, reason: 'Separation of duties violated: ' + params.reviewer.id + ' cannot review its own claim.' }
  }
  if (params.distinctFamilyFromAuthor && params.authorFamily === params.reviewer.family) {
    return { allowed: false, reason: 'Cross-family separation violated: reviewer family ' + params.reviewer.family + ' matches author family.' }
  }
  return { allowed: true }
}

/**
 * Diagnostic effective sample size strictly valid for exchangeable, equal-variance Bernoulli voters.
 * Always clamped to [1, n] when n >= 1.
 */
export function computeEffectiveSampleDiagnostic(n: number, meanPairwiseRho: number): number {
  if (n <= 0) return 0
  if (n === 1) return 1
  const rho = Math.max(-1 / (n - 1) + 1e-6, Math.min(1, meanPairwiseRho))
  const eff = n / (1 + (n - 1) * rho)
  return Number(Math.max(1, Math.min(n, eff)).toFixed(4))
}

export type LogisticStackingModel = {
  weights: number[]
  bias: number
  l2Lambda: number
}

function sigmoid(z: number): number {
  if (z >= 0) {
    const ez = Math.exp(-z)
    return 1 / (1 + ez)
  }
  const ez = Math.exp(z)
  return ez / (1 + ez)
}

/**
 * L2-regularized logistic stacking for canonical n=3 cross-family panels (and arbitrary n).
 * Trained strictly on held-out calibration folds.
 */
export function fitLogisticStacking(
  X: readonly (readonly number[])[],
  y: readonly number[],
  l2Lambda = 0.5,
  iterations = 300,
  learningRate = 0.2,
): LogisticStackingModel {
  if (X.length === 0 || X.length !== y.length) {
    throw new Error('fitLogisticStacking requires non-empty matched X and y arrays.')
  }
  const d = X[0].length
  const weights = new Array<number>(d).fill(0)
  let bias = 0
  const m = X.length

  for (let iter = 0; iter < iterations; iter++) {
    const gradW = new Array<number>(d).fill(0)
    let gradB = 0
    for (let i = 0; i < m; i++) {
      let z = bias
      for (let j = 0; j < d; j++) z += weights[j] * X[i][j]
      const err = sigmoid(z) - y[i]
      gradB += err
      for (let j = 0; j < d; j++) gradW[j] += err * X[i][j]
    }
    const step = learningRate / (1 + 0.005 * iter)
    bias -= step * (gradB / m)
    for (let j = 0; j < d; j++) {
      weights[j] -= step * (gradW[j] / m + (l2Lambda / m) * weights[j])
    }
  }
  return { weights, bias, l2Lambda }
}

export function predictLogisticStacking(model: LogisticStackingModel, x: readonly number[]): number {
  let z = model.bias
  for (let j = 0; j < model.weights.length; j++) z += model.weights[j] * (x[j] ?? 0)
  return sigmoid(z)
}

/**
 * Projects a vector onto the probability simplex { w >= 0, sum(w) = 1 } (Duchi et al., 2008).
 */
export function projectOntoSimplex(v: readonly number[]): number[] {
  const n = v.length
  if (n === 0) return []
  const u = [...v].sort((a, b) => b - a)
  let cssv = 0
  let rho = -1
  for (let i = 0; i < n; i++) {
    cssv += u[i]
    if (u[i] - (cssv - 1) / (i + 1) > 0) rho = i
  }
  const theta = (u.slice(0, rho + 1).reduce((s, x) => s + x, 0) - 1) / (rho + 1)
  return v.map(x => Math.max(0, x - theta))
}

/**
 * Ledoit-Wolf linear shrinkage of sample covariance toward scaled identity target.
 */
export function shrinkCovariance(samples: readonly (readonly number[])[], shrinkageAlpha = 0.2): number[][] {
  if (samples.length === 0) throw new Error('shrinkCovariance requires at least one sample.')
  const d = samples[0].length
  const n = samples.length
  const mean = new Array<number>(d).fill(0)
  for (const row of samples) for (let j = 0; j < d; j++) mean[j] += row[j] / n

  const cov: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0))
  const denom = Math.max(1, n - 1)
  for (const row of samples) {
    for (let i = 0; i < d; i++) {
      const di = row[i] - mean[i]
      for (let j = 0; j < d; j++) {
        cov[i][j] += (di * (row[j] - mean[j])) / denom
      }
    }
  }
  let trace = 0
  for (let i = 0; i < d; i++) trace += cov[i][i]
  const avgVar = Math.max(1e-6, trace / d)
  const alpha = Math.max(0, Math.min(1, shrinkageAlpha))
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < d; j++) {
      const target = i === j ? avgVar : 0
      cov[i][j] = (1 - alpha) * cov[i][j] + alpha * target
    }
  }
  return cov
}

/**
 * Solves the simplex-constrained non-negative shrunk LDA QP over positive-margin voters:
 *   maximize_{w >= 0, 1^T w = 1, w_i = 0 for mu_i <= 0}  (w^T mu)^2 / (w^T Sigma_lambda w)
 * via projected gradient ascent with exact Euclidean simplex projection.
 * Restricting support to mu_i > 0 prevents worse-than-chance or adversarial voters from
 * receiving positive weight merely as negative-covariance hedges.
 */
export function solveSimplexConstrainedLda(
  mu: readonly number[],
  covShrunk: readonly (readonly number[])[],
  iterations = 400,
): number[] {
  const n = mu.length
  if (n === 0) return []
  if (n === 1) return [1]
  const activeIndices: number[] = []
  for (let i = 0; i < n; i++) {
    if (mu[i] > 0) activeIndices.push(i)
  }
  if (activeIndices.length === 0) return new Array<number>(n).fill(1 / n)
  if (activeIndices.length === 1) {
    const out = new Array<number>(n).fill(0)
    out[activeIndices[0]] = 1
    return out
  }

  const subMu = activeIndices.map(i => mu[i])
  const subCov = activeIndices.map(i => activeIndices.map(j => covShrunk[i][j]))

  let w = projectOntoSimplex(subMu)
  const matVec = (vec: readonly number[]) =>
    subCov.map(row => row.reduce((sum, cell, j) => sum + cell * vec[j], 0))

  const objective = (vec: readonly number[]) => {
    const num = vec.reduce((s, val, i) => s + val * subMu[i], 0)
    if (num <= 0) return -Infinity
    const sv = matVec(vec)
    const den = Math.max(1e-9, vec.reduce((s, val, i) => s + val * sv[i], 0))
    return (num * num) / den
  }

  let bestW = [...w]
  let bestObj = objective(w)

  for (let iter = 0; iter < iterations; iter++) {
    const num = w.reduce((s, val, i) => s + val * subMu[i], 0)
    const sw = matVec(w)
    const den = Math.max(1e-9, w.reduce((s, val, i) => s + val * sw[i], 0))
    const grad = subMu.map((m, i) => (2 * num * m * den - 2 * num * num * sw[i]) / (den * den))
    const gradNorm = Math.hypot(...grad)
    if (gradNorm < 1e-10) break
    let step = 0.25 / Math.sqrt(1 + iter * 0.1)
    let improved = false
    for (let ls = 0; ls < 8; ls++) {
      const candidate = projectOntoSimplex(w.map((val, i) => val + step * (grad[i] / gradNorm)))
      const obj = objective(candidate)
      if (obj > bestObj + 1e-12) {
        w = candidate
        bestW = candidate
        bestObj = obj
        improved = true
        break
      }
      step *= 0.5
    }
    if (!improved) break
  }

  const full = new Array<number>(n).fill(0)
  for (let k = 0; k < activeIndices.length; k++) full[activeIndices[k]] = bestW[k]
  return full
}

export type OneFactorDawidSkeneModel = {
  sensitivity: number[]
  specificity: number[]
  factorLoadingsPos: number[]
  factorLoadingsNeg: number[]
  meanResidualCorrPos: number
  meanResidualCorrNeg: number
}

/**
 * Class-conditional 1-factor Dawid-Skene estimator.
 * Enforces the Ledermann identifiability bound (n >= 4 for K=1 factor).
 */
export function fitOneFactorDawidSkene(
  votes: readonly (readonly number[])[],
  labels: readonly number[],
): OneFactorDawidSkeneModel {
  if (votes.length === 0 || votes.length !== labels.length) {
    throw new Error('fitOneFactorDawidSkene requires matched non-empty votes and labels.')
  }
  const n = votes[0].length
  if (n < 4) {
    throw new Error('Ledermann identifiability violated: 1-factor Dawid-Skene requires n >= 4 agents (got ' + n + '). Use fitLogisticStacking for n=3.')
  }
  const posRows: number[][] = []
  const negRows: number[][] = []
  for (let i = 0; i < votes.length; i++) {
    if (labels[i] === 1) posRows.push([...votes[i]])
    else negRows.push([...votes[i]])
  }
  const sensitivity = new Array<number>(n).fill(0.5)
  const specificity = new Array<number>(n).fill(0.5)
  for (let j = 0; j < n; j++) {
    if (posRows.length > 0) {
      const hits = posRows.reduce((s, r) => s + (r[j] > 0.5 ? 1 : 0), 0)
      sensitivity[j] = (hits + 0.5) / (posRows.length + 1)
    }
    if (negRows.length > 0) {
      const correctNeg = negRows.reduce((s, r) => s + (r[j] <= 0.5 ? 1 : 0), 0)
      specificity[j] = (correctNeg + 0.5) / (negRows.length + 1)
    }
  }

  const estimateFactor = (rows: number[][]) => {
    if (rows.length < 3) return { loadings: new Array<number>(n).fill(0), meanCorr: 0 }
    const means = new Array<number>(n).fill(0)
    for (const r of rows) for (let j = 0; j < n; j++) means[j] += r[j] / rows.length
    const stds = new Array<number>(n).fill(0)
    for (const r of rows) for (let j = 0; j < n; j++) stds[j] += (r[j] - means[j]) ** 2 / Math.max(1, rows.length - 1)
    for (let j = 0; j < n; j++) stds[j] = Math.sqrt(stds[j])

    let sumCorr = 0
    let pairs = 0
    const rowSums = new Array<number>(n).fill(0)
    for (let a = 0; a < n; a++) {
      for (let b = a + 1; b < n; b++) {
        let corr = 0
        if (stds[a] > 1e-6 && stds[b] > 1e-6) {
          let cov = 0
          for (const r of rows) cov += (r[a] - means[a]) * (r[b] - means[b]) / Math.max(1, rows.length - 1)
          corr = Math.max(-1, Math.min(1, cov / (stds[a] * stds[b])))
        }
        sumCorr += corr
        pairs += 1
        rowSums[a] += Math.max(0, corr)
        rowSums[b] += Math.max(0, corr)
      }
    }
    const meanCorr = pairs > 0 ? sumCorr / pairs : 0
    const loadings = rowSums.map(s => Math.min(0.99, Math.sqrt(Math.max(0, s / Math.max(1, n - 1)))))
    return { loadings, meanCorr }
  }

  const posFactor = estimateFactor(posRows)
  const negFactor = estimateFactor(negRows)
  return {
    sensitivity,
    specificity,
    factorLoadingsPos: posFactor.loadings,
    factorLoadingsNeg: negFactor.loadings,
    meanResidualCorrPos: posFactor.meanCorr,
    meanResidualCorrNeg: negFactor.meanCorr,
  }
}

export type MinorityVetoResult = {
  triggered: boolean
  dossier?: DissentDossier
}

export function evaluateMinorityVeto(params: {
  runId: string
  phaseId: string
  claims: readonly InternalClaimRecord[]
  receipts: Record<string, EvidenceReceipt>
  policy: AdjudicationPolicy
  at: number
}): MinorityVetoResult {
  const { runId, phaseId, claims, receipts, policy, at } = params
  if (!policy.minorityVeto.enabled || claims.length === 0) return { triggered: false }

  const supportCount = claims.filter(c => c.stance === 'support' || c.stance === 'propose').length
  const refuteClaims = claims.filter(c => c.stance === 'refute')
  if (refuteClaims.length === 0) return { triggered: false }

  const majorityStance: ClaimStance = supportCount >= refuteClaims.length ? 'support' : 'refute'

  for (const dissent of refuteClaims) {
    const attached = [
      ...(dissent.reproducerReceiptId ? [dissent.reproducerReceiptId] : []),
      ...dissent.evidenceReceiptIds,
    ].filter((id, idx, arr) => arr.indexOf(id) === idx)

    const verifiedReceipts = attached
      .map(id => receipts[id])
      .filter((receipt): receipt is EvidenceReceipt => Boolean(receipt))

    const hasSubstantiatedReceipt = verifiedReceipts.some(receipt =>
      receipt.kind === 'reproducer' ||
      receipt.kind === 'formal_check' ||
      receipt.kind === 'data_check' ||
      receipt.kind === 'doc_capture' ||
      (receipt.kind === 'test_junit' && !receipt.passed),
    )

    if (!policy.minorityVeto.requireExternalReceipt || hasSubstantiatedReceipt) {
      const dossier: DissentDossier = {
        id: 'dissent-' + runId + '-' + dissent.claimId,
        runId,
        phaseId,
        minoritySlotId: 'Slot-' + dissent.claimId.slice(-4).toUpperCase(),
        minorityClaimId: dissent.claimId,
        majorityStance,
        counterexampleReceiptIds: verifiedReceipts.map(r => r.id),
        summary: dissent.neutralPremise,
        status: 'open',
        createdAt: at,
        updatedAt: at,
      }
      return { triggered: true, dossier }
    }
  }
  return { triggered: false }
}
