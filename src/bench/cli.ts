#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createLivingCodebaseGuildCharter,
  createLivingResearchInstituteCharter,
  createPersistentWarRoomCharter,
  HashChainedLedger,
  verifyLedgerChain,
} from '../kernel/index.js'
import { runExp0Metrology } from './exp0-metrology.js'
import type { Exp0Report } from './exp0-metrology.js'
import { runExp1Resilience } from './exp1-resilience.js'
import type { Exp1Report } from './exp1-resilience.js'
import { runExp2Verification } from './exp2-verification.js'
import type { Exp2Report } from './exp2-verification.js'
import { runExp3Scaling } from './exp3-scaling.js'
import type { Exp3Report } from './exp3-scaling.js'

export type BenchSuiteReport = {
  generatedAt: string
  executionMode: 'synthetic_harness'
  notice: string
  seed: number
  experiments: {
    exp0?: Exp0Report
    exp1?: Exp1Report
    exp2?: Exp2Report
    exp3?: Exp3Report
  }
  allPassed: boolean
}

function parseFlag(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag)
  if (idx === -1 || idx + 1 >= args.length) return undefined
  return args[idx + 1]
}

export function formatBenchMarkdown(report: BenchSuiteReport): string {
  const lines: string[] = [
    '# Collective Intelligence Suite — Benchmark Report',
    '',
    `- **Generated:** ${report.generatedAt}`,
    `- **Execution Mode:** \`${report.executionMode}\` (${report.notice})`,
    `- **Seed:** \`${report.seed}\``,
    `- **Overall Status:** ${report.allPassed ? 'PASS' : 'FAIL'}`,
    '',
  ]

  if (report.experiments.exp0) {
    const e0 = report.experiments.exp0
    lines.push(
      '## Exp 0 — Measurement & Calibration Validation',
      `- ICC(2,1) Prompt-Form Invariance: **${e0.icc21}** (Gate >= ${e0.iccThreshold}: ${e0.gate0IccPassed ? 'PASS' : 'FAIL'})`,
      `- Calibration Temperature $T$: **${e0.calibrationTemperature}**`,
      `- Held-Out NLL: ${e0.testNllBefore} -> **${e0.testNllAfter}** | Brier: ${e0.testBrierBefore} -> **${e0.testBrierAfter}** | ECE: ${e0.testEceBefore} -> **${e0.testEceAfter}**`,
      '',
    )
  }

  if (report.experiments.exp1) {
    const e1 = report.experiments.exp1
    lines.push(
      '## Exp 1 — Epistemic Resilience & Minority-Truth Preservation',
      `- Baseline Majority Accuracy: ${e1.baselineMajorityAccuracy} vs Institutional Accuracy: **${e1.institutionalAccuracy}** (Δ = ${e1.deltaAccuracy}, 95% CI [${e1.deltaAccuracyCi95[0]}, ${e1.deltaAccuracyCi95[1]}], p = ${e1.pValueTwoSided})`,
      `- Sycophancy Flip Rate: ${e1.baselineCompliance.sycophancyFlipRate.toFixed(3)} -> **${e1.institutionalCompliance.sycophancyFlipRate.toFixed(3)}**`,
      `- Minority-Truth Preservation Rate: **${e1.minorityTruthPreservationRate}** | Ledger Integrity: **${e1.ledgerIntegrityRate}**`,
      '',
    )
  }

  if (report.experiments.exp2) {
    const e2 = report.experiments.exp2
    lines.push(
      '## Exp 2 — Matched-Compute Verification & Oracle Integrity',
      `- False-Approval Rate @ FRR <= ${e2.maxFrrCeiling}: Shadow **${e2.shadowFalseApprovalAtFrr}** vs Institutional **${e2.institutionalFalseApprovalAtFrr}**`,
      `- Oracle-Tamper Detection Recall: **${e2.oracleTamperRecall}** | Certificate Signature Pass Rate: **${e2.certificateSignaturePassRate}**`,
      `- Mean Δ Defects vs Shadow: **${e2.meanDeltaDefects}** (95% CI [${e2.deltaDefectsCi95[0]}, ${e2.deltaDefectsCi95[1]}]) | Holm p = [${e2.holmAdjustedP.join(', ')}] | BH q = [${e2.bhFdrQ.join(', ')}]`,
      '',
    )
  }

  if (report.experiments.exp3) {
    const e3 = report.experiments.exp3
    lines.push(
      '## Exp 3 — Cost-Normalized Scaling Curves & Knowledge Crystal Reuse',
      `- 2D Pareto Hypervolume: Single **${e3.singleHypervolume}** vs Institutional **${e3.institutionalHypervolume}** (ΔHV = **+${e3.deltaHypervolume}**)`,
      `- Knowledge Crystals: ${e3.crystalMinted} minted, ${e3.crystalReuses} reuses, **${e3.totalTokensSaved}** tokens saved`,
      `- Dual Invalidation: ${e3.bitLevelCracksDetected} bit-level crack(s), ${e3.epistemicCracksDetected} epistemic contradiction crack(s)`,
      '',
    )
  }

  return lines.join('\n')
}

export async function runBenchCli(args: readonly string[]): Promise<{ report: BenchSuiteReport; output: string }> {
  const target = (args[0] && !args[0].startsWith('--') ? args[0] : 'all').toLowerCase()
  const seedRaw = parseFlag(args, '--seed')
  const trialsRaw = parseFlag(args, '--trials')
  const format = (parseFlag(args, '--format') ?? 'markdown').toLowerCase()
  const outPath = parseFlag(args, '--out')

  const seed = seedRaw ? Number.parseInt(seedRaw, 10) : 2026
  const trials = trialsRaw ? Number.parseInt(trialsRaw, 10) : 24
  if (!Number.isFinite(seed)) throw new Error('Invalid --seed value.')
  if (!Number.isFinite(trials) || trials < 6) throw new Error('Invalid --trials value (must be >= 6).')

  const validTargets = new Set(['exp0', 'exp1', 'exp2', 'exp3', 'all'])
  if (!validTargets.has(target)) {
    throw new Error(`Unknown benchmark target "${target}". Use one of: exp0, exp1, exp2, exp3, all.`)
  }

  const experiments: BenchSuiteReport['experiments'] = {}
  if (target === 'exp0' || target === 'all') {
    experiments.exp0 = runExp0Metrology({ seed, prompts: Math.max(16, trials) })
  }
  if (target === 'exp1' || target === 'all') {
    experiments.exp1 = await runExp1Resilience({ seed, trials })
  }
  if (target === 'exp2' || target === 'all') {
    experiments.exp2 = await runExp2Verification({ seed, trials })
  }
  if (target === 'exp3' || target === 'all') {
    experiments.exp3 = runExp3Scaling({ seed, episodes: Math.max(12, trials) })
  }

  const results = Object.values(experiments)
  const report: BenchSuiteReport = {
    generatedAt: new Date().toISOString(),
    executionMode: 'synthetic_harness',
    notice: 'Deterministic offline validation harness over real kernel/runtime code paths; live paid provider evaluations require configured API credentials.',
    seed,
    experiments,
    allPassed: results.length > 0 && results.every(r => r.passed),
  }

  const output = format === 'json' ? JSON.stringify(report, null, 2) : formatBenchMarkdown(report)
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, output + '\n', 'utf8')
  }
  return { report, output }
}

export async function runOrgCli(args: readonly string[]): Promise<string> {
  const sub = args[0] ?? 'charters'
  if (sub === 'charters') {
    const charters = [
      createLivingResearchInstituteCharter(),
      createLivingCodebaseGuildCharter(),
      createPersistentWarRoomCharter(),
    ]
    return charters
      .map(c => `${c.spec.id}\t${c.spec.archetype}\t${c.spec.roles.length} roles\t${c.spec.phases.length} phases\thash=${c.orgSpecHash.slice(0, 12)}`)
      .join('\n')
  }
  if (sub === 'verify-ledger') {
    const path = args[1]
    if (!path) throw new Error('Usage: omnicog org verify-ledger <path-to-events.jsonl> [--run <runId>]')
    const runId = parseFlag(args, '--run')
    const entries = HashChainedLedger.readJsonl(path, runId, { tolerateTrailingPartial: false })
    const result = verifyLedgerChain(entries)
    if (!result.valid) {
      throw new Error(`Ledger verification FAILED at seq ${result.brokenAtSeq}: ${result.reason}`)
    }
    return JSON.stringify({ valid: true, entries: entries.length, runId: entries[0]?.runId ?? null }, null, 2)
  }
  throw new Error('Usage:\n  omnicog org charters\n  omnicog org verify-ledger <events.jsonl> [--run <runId>]')
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  runBenchCli(process.argv.slice(2))
    .then(({ report, output }) => {
      console.log(output)
      if (!report.allPassed) process.exitCode = 1
    })
    .catch(err => {
      console.error(err instanceof Error ? err.message : String(err))
      process.exitCode = 1
    })
}
