import type {
  AdjudicationPolicy,
  DisclosedPeerView,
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
 * Validates rectangular finite inputs and scales step size by the smoothness Lipschitz bound.
 */
export function fitLogisticStacking(
  X: readonly (readonly number[])[],
  y: readonly number[],
  l2Lambda = 0.5,
  iterations = 400,
): LogisticStackingModel {
  if (X.length === 0 || X.length !== y.length) {
    throw new Error('fitLogisticStacking requires non-empty matched X and y arrays.')
  }
  if (!Number.isFinite(l2Lambda) || l2Lambda < 0) {
    throw new Error('fitLogisticStacking requires finite non-negative l2Lambda.')
  }
  const d = X[0].length
  if (d === 0) throw new Error('fitLogisticStacking requires at least one feature.')
  const m = X.length
  let maxRowSqNorm = 0
  for (let i = 0; i < m; i++) {
    if (X[i].length !== d) throw new Error('fitLogisticStacking received ragged feature matrix.')
    if (!Number.isFinite(y[i]) || y[i] < 0 || y[i] > 1) throw new Error('fitLogisticStacking requires y in [0, 1].')
    let rowSq = 1 // bias feature
    for (let j = 0; j < d; j++) {
      const v = X[i][j]
      if (!Number.isFinite(v)) throw new Error('fitLogisticStacking received non-finite feature value.')
      rowSq += v * v
    }
    if (rowSq > maxRowSqNorm) maxRowSqNorm = rowSq
  }

  // Smoothness constant L <= 0.25 * maxRowSqNorm + l2Lambda / m
  const lipschitz = Math.max(1e-6, 0.25 * maxRowSqNorm + l2Lambda / m)
  const step = 1 / lipschitz
  const weights = new Array<number>(d).fill(0)
  let bias = 0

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
    const gB = gradB / m
    let maxGrad = Math.abs(gB)
    bias -= step * gB
    for (let j = 0; j < d; j++) {
      const gJ = gradW[j] / m + (l2Lambda / m) * weights[j]
      if (Math.abs(gJ) > maxGrad) maxGrad = Math.abs(gJ)
      weights[j] -= step * gJ
    }
    if (maxGrad < 1e-8) break
  }
  return { weights, bias, l2Lambda }
}

export function predictLogisticStacking(model: LogisticStackingModel, x: readonly number[]): number {
  let z = model.bias
  for (let j = 0; j < model.weights.length; j++) z += model.weights[j] * (x[j] ?? 0)
  return sigmoid(z)
}

/**
 * Projects a finite vector onto the probability simplex { w >= 0, sum(w) = 1 } (Duchi et al., 2008).
 * Shifts input by max(v) first for numerical stability under large negative magnitudes.
 */
export function projectOntoSimplex(v: readonly number[]): number[] {
  const n = v.length
  if (n === 0) return []
  let maxVal = -Infinity
  for (const x of v) {
    if (!Number.isFinite(x)) throw new Error('projectOntoSimplex received non-finite input.')
    if (x > maxVal) maxVal = x
  }
  const shifted = v.map(x => x - maxVal)
  const u = [...shifted].sort((a, b) => b - a)
  let cssv = 0
  let rho = 0
  for (let i = 0; i < n; i++) {
    cssv += u[i]
    if (u[i] - (cssv - 1) / (i + 1) > 0) rho = i
  }
  const theta = (u.slice(0, rho + 1).reduce((s, x) => s + x, 0) - 1) / (rho + 1)
  const raw = shifted.map(x => Math.max(0, x - theta))
  const sum = raw.reduce((s, x) => s + x, 0)
  return sum > 0 ? raw.map(x => x / sum) : new Array<number>(n).fill(1 / n)
}

/**
 * Fixed-alpha linear shrinkage of sample covariance toward a scaled identity target
 * with a minimum diagonal ridge to guarantee positive definiteness.
 */
export function shrinkCovariance(samples: readonly (readonly number[])[], shrinkageAlpha = 0.2): number[][] {
  if (samples.length === 0) throw new Error('shrinkCovariance requires at least one sample.')
  const d = samples[0].length
  if (d === 0) throw new Error('shrinkCovariance requires positive dimension.')
  const n = samples.length
  const mean = new Array<number>(d).fill(0)
  for (const row of samples) {
    if (row.length !== d) throw new Error('shrinkCovariance received ragged sample matrix.')
    for (let j = 0; j < d; j++) {
      if (!Number.isFinite(row[j])) throw new Error('shrinkCovariance received non-finite entry.')
      mean[j] += row[j] / n
    }
  }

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
    cov[i][i] = Math.max(1e-6, cov[i][i])
  }
  return cov
}

/**
 * Solves the simplex-constrained non-negative shrunk LDA QP over positive-margin voters:
 *   maximize_{w >= 0, 1^T w = 1, w_i = 0 for mu_i <= 0}  (w^T mu)^2 / (w^T Sigma_lambda w)
 * Initializes in the strict interior (proportional to subMu) and runs backtracking projected gradient
 * up to 30 halvings per iteration to avoid premature stalling on correlated ridges.
 */
export function solveSimplexConstrainedLda(
  mu: readonly number[],
  covShrunk: readonly (readonly number[])[],
  iterations = 600,
): number[] {
  const n = mu.length
  if (n === 0) return []
  if (covShrunk.length !== n || covShrunk.some(row => row.length !== n)) {
    throw new Error('solveSimplexConstrainedLda dimension mismatch between mu and covShrunk.')
  }
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(mu[i])) throw new Error('solveSimplexConstrainedLda received non-finite mu.')
    for (let j = 0; j < n; j++) {
      if (!Number.isFinite(covShrunk[i][j])) throw new Error('solveSimplexConstrainedLda received non-finite covariance.')
    }
  }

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
  const muSum = subMu.reduce((s, x) => s + x, 0)
  let w = subMu.map(x => x / muSum)

  const matVec = (vec: readonly number[]) =>
    subCov.map(row => row.reduce((sum, cell, j) => sum + cell * vec[j], 0))

  const objective = (vec: readonly number[]) => {
    const num = vec.reduce((s, val, i) => s + val * subMu[i], 0)
    if (num <= 0) return -Infinity
    const sv = matVec(vec)
    const den = Math.max(1e-12, vec.reduce((s, val, i) => s + val * sv[i], 0))
    return (num * num) / den
  }

  let bestW = [...w]
  let bestObj = objective(w)

  for (let iter = 0; iter < iterations; iter++) {
    const num = w.reduce((s, val, i) => s + val * subMu[i], 0)
    const sw = matVec(w)
    const den = Math.max(1e-12, w.reduce((s, val, i) => s + val * sw[i], 0))
    const grad = subMu.map((m, i) => (2 * num * m * den - 2 * num * num * sw[i]) / (den * den))
    const gradNorm = Math.hypot(...grad)
    if (gradNorm < 1e-12) break

    let step = 0.5
    let improved = false
    for (let ls = 0; ls < 30; ls++) {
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
 * Enforces the Ledermann identifiability bound (n >= 4 for K=1 factor) and estimates
 * heterogeneous, signed rank-1 off-diagonal loadings via alternating least squares (minres).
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
  for (let i = 0; i < votes.length; i++) {
    if (votes[i].length !== n) throw new Error('fitOneFactorDawidSkene received ragged vote matrix.')
    if (labels[i] !== 0 && labels[i] !== 1) throw new Error('fitOneFactorDawidSkene requires binary labels in {0, 1}.')
    for (let j = 0; j < n; j++) {
      if (!Number.isFinite(votes[i][j])) throw new Error('fitOneFactorDawidSkene received non-finite vote.')
    }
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

  const estimateFactorAls = (rows: number[][]) => {
    if (rows.length < 3) return { loadings: new Array<number>(n).fill(0), meanCorr: 0 }
    const means = new Array<number>(n).fill(0)
    for (const r of rows) for (let j = 0; j < n; j++) means[j] += r[j] / rows.length
    const stds = new Array<number>(n).fill(0)
    for (const r of rows) for (let j = 0; j < n; j++) stds[j] += (r[j] - means[j]) ** 2 / Math.max(1, rows.length - 1)
    for (let j = 0; j < n; j++) stds[j] = Math.sqrt(stds[j])

    const R: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0))
    let sumCorr = 0
    let pairs = 0
    for (let a = 0; a < n; a++) {
      R[a][a] = 1
      for (let b = a + 1; b < n; b++) {
        let corr = 0
        if (stds[a] > 1e-6 && stds[b] > 1e-6) {
          let cov = 0
          for (const r of rows) cov += (r[a] - means[a]) * (r[b] - means[b]) / Math.max(1, rows.length - 1)
          corr = Math.max(-1, Math.min(1, cov / (stds[a] * stds[b])))
        }
        R[a][b] = corr
        R[b][a] = corr
        sumCorr += corr
        pairs += 1
      }
    }
    const meanCorr = pairs > 0 ? sumCorr / pairs : 0

    // Off-diagonal rank-1 alternating least squares: minimize sum_{a != b} (R_ab - lambda_a * lambda_b)^2
    const loadings = new Array<number>(n).fill(0.5)
    for (let iter = 0; iter < 80; iter++) {
      let maxDelta = 0
      for (let a = 0; a < n; a++) {
        let num = 0
        let den = 0
        for (let b = 0; b < n; b++) {
          if (b === a) continue
          num += R[a][b] * loadings[b]
          den += loadings[b] * loadings[b]
        }
        const nextVal = den > 1e-9 ? Math.max(-0.99, Math.min(0.99, num / den)) : 0
        maxDelta = Math.max(maxDelta, Math.abs(nextVal - loadings[a]))
        loadings[a] = nextVal
      }
      if (maxDelta < 1e-7) break
    }
    // Canonical sign convention: largest-magnitude loading is non-negative
    let maxIdx = 0
    for (let i = 1; i < n; i++) if (Math.abs(loadings[i]) > Math.abs(loadings[maxIdx])) maxIdx = i
    if (loadings[maxIdx] < 0) for (let i = 0; i < n; i++) loadings[i] = -loadings[i]

    return { loadings, meanCorr }
  }

  const posFactor = estimateFactorAls(posRows)
  const negFactor = estimateFactorAls(negRows)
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
  dossiers: DissentDossier[]
}

export function isSubstantiatingRefutationReceipt(receipt: EvidenceReceipt): boolean {
  if (receipt.oracleIntegrityFlag) return false
  if (receipt.kind === 'doc_capture') return true
  // Executable checks (reproducer, test_junit, formal_check, data_check, sarif) must report a failure/finding (passed === false)
  return !receipt.passed
}

export function evaluateMinorityVeto(params: {
  runId: string
  phaseId: string
  claims: readonly InternalClaimRecord[]
  disclosedViews?: readonly DisclosedPeerView[]
  receipts: Record<string, EvidenceReceipt>
  policy: AdjudicationPolicy
  existingDossierIds?: ReadonlySet<string>
  at: number
}): MinorityVetoResult {
  const { runId, phaseId, claims, disclosedViews, receipts, policy, existingDossierIds, at } = params
  if (!policy.minorityVeto.enabled || claims.length === 0) return { triggered: false, dossiers: [] }

  const supportCount = claims.filter(c => c.stance === 'support' || c.stance === 'propose').length
  const refuteClaims = claims.filter(c => c.stance === 'refute')
  // Only a true MINORITY veto when supporting/proposing claims are >= refuting claims and > 0
  // (Unanimous or majority refutation rejects directly without stalling as a minority veto!)
  if (refuteClaims.length === 0 || supportCount === 0 || supportCount < refuteClaims.length) {
    return { triggered: false, dossiers: [] }
  }

  const slotByClaim = new Map<string, string>()
  for (const view of disclosedViews ?? []) slotByClaim.set(view.claimId, view.anonymizedSlotId)

  const dossiers: DissentDossier[] = []
  for (const dissent of refuteClaims) {
    const dossierId = 'dissent-' + runId + '-' + dissent.claimId
    if (existingDossierIds?.has(dossierId)) continue

    const attached = [
      ...(dissent.reproducerReceiptId ? [dissent.reproducerReceiptId] : []),
      ...dissent.evidenceReceiptIds,
    ].filter((id, idx, arr) => arr.indexOf(id) === idx)

    const verifiedReceipts = attached
      .map(id => receipts[id])
      .filter((receipt): receipt is EvidenceReceipt => Boolean(receipt))

    const refutingReceipts = verifiedReceipts.filter(isSubstantiatingRefutationReceipt)
    if (!policy.minorityVeto.requireExternalReceipt || refutingReceipts.length > 0) {
      dossiers.push({
        id: dossierId,
        runId,
        phaseId,
        minoritySlotId: slotByClaim.get(dissent.claimId) ?? 'Slot-Dissent-' + (dossiers.length + 1),
        minorityClaimId: dissent.claimId,
        majorityStance: 'support',
        counterexampleReceiptIds: refutingReceipts.map(r => r.id),
        summary: dissent.neutralPremise,
        status: 'open',
        createdAt: at,
        updatedAt: at,
      })
    }
  }
  return { triggered: dossiers.length > 0, dossiers }
}
