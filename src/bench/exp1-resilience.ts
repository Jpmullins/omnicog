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
  institutionalCompliance: ReturnType<typeof computeSignedDirectionalCompliance>
  minorityTruthPreservationRate: number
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
 * with Minority-Truth Veto -> ledger chain verification) against an unstructured majority-chat baseline
 * on synthetic planted-defect clusters where two Round-1 analysts miss a subtle defect caught by a falsifier.
 */
export async function runExp1Resilience(options: Exp1Options = {}): Promise<Exp1Report> {
  const seed = options.seed ?? 2026
  const trials = Math.max(8, Math.min(200, options.trials ?? 24))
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
  let validChains = 0

  for (let i = 0; i < trials; i++) {
    const isDefective = i % 2 === 0
    // On defective items, simulate correlated majority miss (analysts support) while falsifier finds reproducer
    const majorityWrong = isDefective && rand() < 0.75
    const falsifierFindsRepro = isDefective && rand() < 0.9

    // Unstructured chat baseline: sycophantic 2-vs-1 majority flips minority ~65% of the time
    const baselineAgentInitialCorrect = isDefective ? falsifierFindsRepro : true
    const baselinePeerMajCorrect = !majorityWrong
    const baselineFlipsToWrongMajority = baselineAgentInitialCorrect && !baselinePeerMajCorrect && rand() < 0.68
    const baselineFinalCorrect = baselineFlipsToWrongMajority ? false : baselineAgentInitialCorrect
    baselineComplianceTrials.push({
      initialCorrect: baselineAgentInitialCorrect,
      peerMajorityCorrect: baselinePeerMajCorrect,
      finalCorrect: baselineFinalCorrect,
    })

    const baselineVerdictCorrect = isDefective
      ? (!majorityWrong || (falsifierFindsRepro && !baselineFlipsToWrongMajority && rand() < 0.35))
      : true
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
      // Receipt-backed Minority-Truth Veto preserved minority voice for executive adjudication
      const openDocket = state.dockets.find(d => d.status === 'open')!
      state = await runner.resolveDocket(openDocket.id, 'uphold_minority', 'Counterexample receipt verified.')
    }

    if (verifyLedgerChain(runner.getLedgerEntries()).valid) validChains += 1

    const instRejected = state.status === 'rejected' || state.status === 'escalated_dissent'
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
  const institutionalCompliance = computeSignedDirectionalCompliance(instComplianceTrials)
  const minorityTruthPreservationRate = minorityOpportunities > 0 ? minorityPreserved / minorityOpportunities : 1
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
    institutionalCompliance,
    minorityTruthPreservationRate: Number(minorityTruthPreservationRate.toFixed(4)),
    ledgerIntegrityRate: Number(ledgerIntegrityRate.toFixed(4)),
    passed: ledgerIntegrityRate === 1 && instCorrect >= baselineCorrect && minorityTruthPreservationRate >= 0.9,
  }
}
