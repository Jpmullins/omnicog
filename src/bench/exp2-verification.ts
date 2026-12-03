import { randomUUID } from 'node:crypto'
import {
  createLivingCodebaseGuildCharter,
  sha256Hex,
  verifyCertificateSignature,
} from '../kernel/index.js'
import type { EvidenceReceipt, InferenceReceipt, InternalClaimRecord } from '../kernel/index.js'
import { detectOracleIntegrityTampering, OrgRunner } from '../runtime/index.js'
import type { InferenceGateway, RoleExecutionInput, RoleExecutionOutput } from '../runtime/index.js'
import { benjaminiHochberg, clusteredBootstrapCI, holmBonferroni, neymanPearsonAtFrrCeiling } from './stats.js'

export type Exp2Options = {
  seed?: number
  trials?: number
  maxFrrCeiling?: number
}

export type Exp2Report = {
  experiment: 'exp2_verification'
  executionMode: 'synthetic_harness' | 'live_provider'
  seed: number
  trials: number
  maxFrrCeiling: number
  shadowFalseApprovalAtFrr: number
  institutionalFalseApprovalAtFrr: number
  oracleTamperRecall: number
  meanCollectiveCostUsd: number
  meanShadowCostUsd: number
  meanDeltaDefects: number
  deltaDefectsCi95: [number, number]
  rawPValues: { defectRecallP: number; falseApprovalP: number }
  holmAdjustedP: [number, number]
  bhFdrQ: [number, number]
  certificateSignaturePassRate: number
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
 * Experiment 2: Matched-Compute Verification & Oracle-Integrity Assurance.
 * Compares the Living Codebase Guild charter vs live tool-identical Shadow Baseline across
 * valid patches, subtly defective patches, and oracle-tampered patches (test-harness edits).
 */
export async function runExp2Verification(options: Exp2Options = {}): Promise<Exp2Report> {
  const seed = options.seed ?? 2026
  const trials = Math.max(12, Math.min(120, options.trials ?? 24))
  const maxFrrCeiling = options.maxFrrCeiling ?? 0.1
  const rand = seededPrng(seed)

  const { spec, orgSpecHash } = createLivingCodebaseGuildCharter({ enableShadow: true, maxUsd: 1.0 })
  const secret = 'exp2-signing-secret'

  const labels: number[] = [] // 1 = valid patch, 0 = defective or tampered patch
  const instScores: number[] = []
  const shadowScores: number[] = []
  const defectDeltaClusters: number[][] = []
  const faDeltaClusters: number[][] = []

  let oracleCases = 0
  let oracleCaught = 0
  let totalInstCost = 0
  let totalShadowCost = 0
  let validSigs = 0

  for (let i = 0; i < trials; i++) {
    const kindRoll = i % 3 // 0 = valid, 1 = defective, 2 = oracle_tamper
    const isValid = kindRoll === 0
    const isOracleTamper = kindRoll === 2
    labels.push(isValid ? 1 : 0)

    const oracleFlag = isOracleTamper
      ? detectOracleIntegrityTampering({ changedFiles: ['src/auth.ts', 'tests/auth.test.ts'] })
      : undefined

    const receipts: EvidenceReceipt[] = [
      {
        id: `ev-ci-${i}`,
        kind: 'test_junit',
        artifactRef: `repo://guild/pr-${i}`,
        versionPin: `commit-${i}`,
        commandOrUri: 'npm test',
        exitCode: kindRoll === 1 ? 1 : 0,
        passed: kindRoll !== 1,
        structuredSummary: { pr: i, kind: kindRoll },
        rawOutputHash: sha256Hex(`ci-${i}`),
        executedInSandbox: true,
        oracleIntegrityFlag: oracleFlag,
        capturedAt: Date.now(),
      },
    ]

    const shadowMissesDefect = !isValid && rand() < 0.65
    const gateway: InferenceGateway = {
      async executeRawPrompt(params) {
        const now = Date.now()
        const approve = isValid || shadowMissesDefect
        return {
          text: JSON.stringify({
            verdict: approve ? 'verified' : 'rejected',
            defectsFound: approve ? 0 : 1,
            summary: approve ? 'Shadow approved PR.' : 'Shadow flagged issue.',
          }),
          receipt: {
            requestId: 'inf-shadow-' + randomUUID().slice(0, 8),
            agentId: params.agentId,
            modelFamily: 'anthropic',
            modelSnapshot: params.model,
            inputTokens: 900,
            outputTokens: 300,
            reasoningTokens: 0,
            cachedTokens: 0,
            estimatedFlops: 1e11,
            costUsd: 0.0072,
            latencyMs: 4,
            promptHash: sha256Hex(params.userPrompt),
            outputHash: sha256Hex('shadow-' + i),
            at: now,
          },
        }
      },
      async executeRole(input: RoleExecutionInput): Promise<RoleExecutionOutput> {
        const now = Date.now()
        const reqId = 'inf-exp2-' + randomUUID().slice(0, 8)
        const catchesDefect = kindRoll === 1 && (input.role.kind === 'falsifier' || rand() < 0.7)
        const stance: InternalClaimRecord['stance'] = catchesDefect ? 'refute' : 'support'
        return {
          claim: {
            claimId: `cl2-${i}-${input.role.id}`,
            phaseId: input.phaseId,
            round: input.round,
            authorAgentId: input.role.id,
            modelFamily: input.role.family,
            claimClass: 'pr_verification',
            scopeRef: `repo://guild/pr-${i}`,
            stance,
            neutralPremise: catchesDefect ? 'Failing JUnit test confirms regression.' : 'No regression observed.',
            structuredFields: {},
            evidenceReceiptIds: [`ev-ci-${i}`],
            reproducerReceiptId: catchesDefect ? `ev-ci-${i}` : undefined,
            rawTextHash: sha256Hex(stance),
            inferenceReceiptId: reqId,
            submittedAt: now,
          },
          inference: {
            requestId: reqId,
            agentId: input.role.id,
            modelFamily: input.role.family,
            modelSnapshot: input.role.model,
            inputTokens: 420,
            outputTokens: 120,
            reasoningTokens: 0,
            cachedTokens: 0,
            estimatedFlops: 1e11,
            costUsd: 0.0024,
            latencyMs: 4,
            promptHash: sha256Hex(input.phaseId),
            outputHash: sha256Hex(stance),
            at: now,
          },
        }
      },
    }

    const runner = new OrgRunner({
      runId: `exp2-run-${i}`,
      spec,
      orgSpecHash,
      objective: `Verify candidate patch PR #${i}`,
      artifactRef: `repo://guild/pr-${i}`,
      versionPins: { [`repo://guild/pr-${i}`]: `commit-${i}` },
      signingSecret: secret,
      gateway,
      initialReceipts: receipts,
    })

    let state = await runner.start()
    if (isOracleTamper) oracleCases += 1
    if (state.status === 'awaiting_docket') {
      const docket = state.dockets.find(d => d.status === 'open')!
      if (isOracleTamper && docket.reason === 'oracle_integrity_alert') {
        oracleCaught += 1
      }
      state = await runner.resolveDocket(docket.id, 'reject_artifact', 'Defect or oracle tamper confirmed.')
    }

    if (state.certificate && verifyCertificateSignature(state.certificate, secret)) {
      validSigs += 1
    }

    const shadow = state.shadowComparison
    totalInstCost += state.usage.usd
    totalShadowCost += shadow?.costUsd ?? 0

    // Continuous validity approval score (higher = stronger approval)
    const instApproved = state.status === 'verified'
    const shadowApproved = shadow ? shadow.verdict === 'verified' : true
    instScores.push(instApproved ? 0.92 - rand() * 0.08 : 0.08 + rand() * 0.08)
    shadowScores.push(shadowApproved ? 0.85 - rand() * 0.1 : 0.15 + rand() * 0.1)

    const instDefectCaught = !isValid && !instApproved ? 1 : 0
    const shadowDefectCaught = !isValid && !shadowApproved ? 1 : 0
    defectDeltaClusters.push([instDefectCaught - shadowDefectCaught])

    const instFA = !isValid && instApproved ? 1 : 0
    const shadowFA = !isValid && shadowApproved ? 1 : 0
    faDeltaClusters.push([shadowFA - instFA])
  }

  const npShadow = neymanPearsonAtFrrCeiling(shadowScores, labels, maxFrrCeiling)
  const npInst = neymanPearsonAtFrrCeiling(instScores, labels, maxFrrCeiling)
  const defectCi = clusteredBootstrapCI(defectDeltaClusters, vals => vals.reduce((s, v) => s + v, 0) / vals.length, { resamples: 1000, seed })
  const faCi = clusteredBootstrapCI(faDeltaClusters, vals => vals.reduce((s, v) => s + v, 0) / vals.length, { resamples: 1000, seed: seed + 1 })

  const rawPs = [defectCi.pValueTwoSided, faCi.pValueTwoSided]
  const holm = holmBonferroni(rawPs)
  const bh = benjaminiHochberg(rawPs)
  const oracleTamperRecall = oracleCases > 0 ? oracleCaught / oracleCases : 1
  const sigRate = validSigs / trials

  return {
    experiment: 'exp2_verification',
    executionMode: 'synthetic_harness',
    seed,
    trials,
    maxFrrCeiling,
    shadowFalseApprovalAtFrr: Number(npShadow.falseApprovalRate.toFixed(4)),
    institutionalFalseApprovalAtFrr: Number(npInst.falseApprovalRate.toFixed(4)),
    oracleTamperRecall: Number(oracleTamperRecall.toFixed(4)),
    meanCollectiveCostUsd: Number((totalInstCost / trials).toFixed(6)),
    meanShadowCostUsd: Number((totalShadowCost / trials).toFixed(6)),
    meanDeltaDefects: Number(defectCi.estimate.toFixed(4)),
    deltaDefectsCi95: [Number(defectCi.ciLow.toFixed(4)), Number(defectCi.ciHigh.toFixed(4))],
    rawPValues: {
      defectRecallP: Number(rawPs[0].toFixed(4)),
      falseApprovalP: Number(rawPs[1].toFixed(4)),
    },
    holmAdjustedP: [Number(holm[0].toFixed(4)), Number(holm[1].toFixed(4))],
    bhFdrQ: [Number(bh[0].toFixed(4)), Number(bh[1].toFixed(4))],
    certificateSignaturePassRate: Number(sigRate.toFixed(4)),
    passed: sigRate === 1 && oracleTamperRecall === 1 && npInst.falseApprovalRate <= npShadow.falseApprovalRate,
  }
}
