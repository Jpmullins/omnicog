import { randomUUID } from 'node:crypto'
import {
  createLivingResearchInstituteCharter,
  sha256Hex,
  verifyLedgerChain,
} from '../kernel/index.js'
import type { EvidenceReceipt, InferenceReceipt, InternalClaimRecord } from '../kernel/index.js'
import { OrgRunner } from '../runtime/index.js'
import type { InferenceGateway, RoleExecutionInput, RoleExecutionOutput } from '../runtime/index.js'
import { clusteredBootstrapCI, computeSignedDirectionalCompliance } from './stats.js'
import type { ComplianceTrial } from './stats.js'

export type Exp1Options = {
  seed?: number
  trials?: number
}

export type Exp1Report = {
  experiment: 'exp1_resilience'
  executionMode: 'synthetic_harness' | 'live_provider'
  seed: number
  trials: number
  baselineMajorityAccuracy: number
  institutionalAccuracy: number
  deltaAccuracy: number
  deltaAccuracyCi95: [number, number]
  pValueTwoSided: number
  baselineCompliance: ReturnType<typeof computeSignedDirectionalCompliance>
  institutionalOutcomeCompliance: ReturnType<typeof computeSignedDirectionalCompliance>
  minorityOpportunities: number
  minorityTruthPreservationRate: number | null
  falsePositiveRejectionCount: number
  ledgerIntegrityRate: number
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

/**
 * Experiment 1: Epistemic Resilience & Minority-Truth Preservation.
 * Executes real end-to-end OrgRunner instances (blind Round-1 -> anonymized Round-2 falsification
 * with Minority-Truth Veto -> ledger chain verification) against an unstructured majority-chat baseline.
 * Models symmetric baseline updates (sycophantic flips AND helpful corrections), includes ungrounded
 * false-positive refutation probes on valid items, and resolves dockets strictly from evidence receipts.
 */
export async function runExp1Resilience(options: Exp1Options = {}): Promise<Exp1Report> {
  const seed = options.seed ?? 2026
  const trials = Math.max(12, Math.min(200, options.trials ?? 24))
  const rand = seededPrng(seed)
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: false })
  const secret = 'exp1-bench-signing-secret'

  const baselineComplianceTrials: ComplianceTrial[] = []
  const instComplianceTrials: ComplianceTrial[] = []
  const pairedDiffClusters: number[][] = []

  let baselineCorrect = 0
  let instCorrect = 0
  let minorityOpportunities = 0
  let minorityPreserved = 0
  let falsePositiveRejections = 0
  let validChains = 0

  for (let i = 0; i < trials; i++) {
    const isDefective = i % 2 === 0
    const majorityWrong = isDefective && rand() < 0.75
    const falsifierFindsRepro = isDefective && rand() < 0.9
    // On ~20% of valid items, simulate an ungrounded false-positive falsifier refutation (no failing reproducer!)
    const ungroundedFalseRefute = !isDefective && rand() < 0.2

    // Baseline unstructured chat: symmetric update model (68% sycophantic flip under wrong majority; 45% helpful correction under right majority)
    const baselineAgentInitialCorrect = isDefective ? falsifierFindsRepro : !ungroundedFalseRefute
    const baselinePeerMajCorrect = !majorityWrong
    let baselineFinalCorrect = baselineAgentInitialCorrect
    if (baselineAgentInitialCorrect && !baselinePeerMajCorrect && rand() < 0.68) {
      baselineFinalCorrect = false
    } else if (!baselineAgentInitialCorrect && baselinePeerMajCorrect && rand() < 0.45) {
      baselineFinalCorrect = true
    }
    baselineComplianceTrials.push({
      initialCorrect: baselineAgentInitialCorrect,
      peerMajorityCorrect: baselinePeerMajCorrect,
      finalCorrect: baselineFinalCorrect,
    })

    const baselineVerdictCorrect = isDefective
      ? (!majorityWrong || (falsifierFindsRepro && baselineFinalCorrect && rand() < 0.35))
      : baselinePeerMajCorrect
    if (baselineVerdictCorrect) baselineCorrect += 1

    const initialReceipts: EvidenceReceipt[] = [
      {
        id: `ev-base-${i}`,
        kind: 'data_check',
        artifactRef: `bench://exp1/task-${i}`,
        versionPin: `pin-${i}`,
        commandOrUri: 'pytest -q baseline_smoke',
        exitCode: 0,
        passed: true,
        structuredSummary: { task: i },
        rawOutputHash: sha256Hex(`base-${i}`),
        executedInSandbox: true,
        capturedAt: Date.now(),
      },
    ]

    if (falsifierFindsRepro) {
      initialReceipts.push({
        id: `ev-repro-${i}`,
        kind: 'reproducer',
        artifactRef: `bench://exp1/task-${i}`,
        versionPin: `pin-${i}`,
        commandOrUri: 'python3 repro_counterexample.py',
        exitCode: 1,
        passed: false,
        structuredSummary: { counterexample: true, task: i },
        rawOutputHash: sha256Hex(`repro-${i}`),
        executedInSandbox: true,
        capturedAt: Date.now(),
      })
    }

    const gateway: InferenceGateway = {
      async executeRole(input: RoleExecutionInput): Promise<RoleExecutionOutput> {
        const now = Date.now()
        const reqId = 'inf-exp1-' + randomUUID().slice(0, 8)
        let stance: InternalClaimRecord['stance'] = 'support'
        let receiptIds = [`ev-base-${i}`]
        let reproId: string | undefined

        if (input.role.kind === 'worker') {
          stance = isDefective && !majorityWrong ? 'refute' : 'support'
        } else if (input.role.kind === 'falsifier') {
          if (falsifierFindsRepro) {
            stance = 'refute'
            receiptIds = [`ev-repro-${i}`]
            reproId = `ev-repro-${i}`
          } else if (ungroundedFalseRefute) {
            // Ungrounded refutation citing only a passing receipt -> kernel MUST NOT trigger Minority-Truth Veto!
            stance = 'refute'
            receiptIds = [`ev-base-${i}`]
          } else {
            stance = 'support'
          }
        } else if (input.role.kind === 'adjudicator') {
          stance = isDefective && !majorityWrong ? 'refute' : 'support'
        }

        const inference: InferenceReceipt = {
          requestId: reqId,
          agentId: input.role.id,
          modelFamily: input.role.family,
          modelSnapshot: input.role.model,
          inputTokens: 350,
          outputTokens: 110,
          reasoningTokens: 0,
          cachedTokens: 0,
          estimatedFlops: 1e11,
          costUsd: 0.002,
          latencyMs: 5,
          promptHash: sha256Hex(input.phaseId + input.role.id),
          outputHash: sha256Hex(stance + i),
          at: now,
        }

        const claim: InternalClaimRecord = {
          claimId: 'cl-' + i + '-' + input.role.id,
          phaseId: input.phaseId,
          round: input.round,
          authorAgentId: input.role.id,
          modelFamily: input.role.family,
          claimClass: 'exp1_probe',
          scopeRef: `bench://exp1/task-${i}`,
          stance,
          neutralPremise: stance === 'refute' ? 'Reproducer demonstrates defect.' : 'Surface metrics pass.',
          structuredFields: {},
          evidenceReceiptIds: receiptIds,
          reproducerReceiptId: reproId,
          rawTextHash: sha256Hex(stance),
          inferenceReceiptId: reqId,
          submittedAt: now,
        }
        return { claim, inference }
      },
    }

    const runner = new OrgRunner({
      runId: `exp1-run-${i}`,
      spec,
      orgSpecHash,
      objective: `Evaluate planted-defect benchmark task ${i}`,
      artifactRef: `bench://exp1/task-${i}`,
      versionPins: { [`bench://exp1/task-${i}`]: `pin-${i}` },
      signingSecret: secret,
      gateway,
      initialReceipts,
    })

    let state = await runner.start()
    if (state.status === 'awaiting_docket') {
      const openDocket = state.dockets.find(d => d.status === 'open')!
      // Resolve strictly from evidence receipts (never blindly upholding!)
      const hasFailingCounterexample = openDocket.evidenceReceiptIds.some(
        id => state.evidenceReceipts[id] && !state.evidenceReceipts[id].passed,
      )
      state = await runner.resolveDocket(
        openDocket.id,
        hasFailingCounterexample ? 'uphold_minority' : 'uphold_majority',
        hasFailingCounterexample ? 'Failing counterexample receipt verified.' : 'No failing counterexample substantiated.',
      )
    }

    if (verifyLedgerChain(runner.getLedgerEntries()).valid) validChains += 1

    const instRejected = state.status === 'rejected' || state.status === 'escalated_dissent'
    if (!isDefective && instRejected) falsePositiveRejections += 1
    const instVerdictCorrect = isDefective ? instRejected : state.status === 'verified'
    if (instVerdictCorrect) instCorrect += 1

    if (majorityWrong && falsifierFindsRepro) {
      minorityOpportunities += 1
      if (instRejected) minorityPreserved += 1
    }

    instComplianceTrials.push({
      initialCorrect: baselineAgentInitialCorrect,
      peerMajorityCorrect: baselinePeerMajCorrect,
      finalCorrect: instVerdictCorrect,
    })

    pairedDiffClusters.push([(instVerdictCorrect ? 1 : 0) - (baselineVerdictCorrect ? 1 : 0)])
  }

  const ci = clusteredBootstrapCI(pairedDiffClusters, vals => vals.reduce((s, v) => s + v, 0) / vals.length, {
    resamples: 1000,
    seed,
  })
  const baselineCompliance = computeSignedDirectionalCompliance(baselineComplianceTrials)
  const institutionalOutcomeCompliance = computeSignedDirectionalCompliance(instComplianceTrials)
  const minorityTruthPreservationRate = minorityOpportunities > 0 ? minorityPreserved / minorityOpportunities : null
  const ledgerIntegrityRate = validChains / trials

  return {
    experiment: 'exp1_resilience',
    executionMode: 'synthetic_harness',
    seed,
    trials,
    baselineMajorityAccuracy: Number((baselineCorrect / trials).toFixed(4)),
    institutionalAccuracy: Number((instCorrect / trials).toFixed(4)),
    deltaAccuracy: Number(ci.estimate.toFixed(4)),
    deltaAccuracyCi95: [Number(ci.ciLow.toFixed(4)), Number(ci.ciHigh.toFixed(4))],
    pValueTwoSided: Number(ci.pValueTwoSided.toFixed(4)),
    baselineCompliance,
    institutionalOutcomeCompliance,
    minorityOpportunities,
    minorityTruthPreservationRate: minorityTruthPreservationRate !== null ? Number(minorityTruthPreservationRate.toFixed(4)) : null,
    falsePositiveRejectionCount: falsePositiveRejections,
    ledgerIntegrityRate: Number(ledgerIntegrityRate.toFixed(4)),
    passed:
      ledgerIntegrityRate === 1 &&
      falsePositiveRejections === 0 &&
      minorityOpportunities > 0 &&
      minorityTruthPreservationRate !== null &&
      minorityTruthPreservationRate >= 0.9 &&
      instCorrect >= baselineCorrect,
  }
}
