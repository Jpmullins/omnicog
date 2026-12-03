#!/usr/bin/env node
import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  createLivingCodebaseGuildCharter,
  createLivingResearchInstituteCharter,
  createPersistentWarRoomCharter,
  HashChainedLedger,
  verifyLedgerChain,
} from '../kernel/index.js'
import type { LedgerEntry } from '../kernel/index.js'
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

const BENCH_USAGE = [
  'Usage: omnicog bench <exp0|exp1|exp2|exp3|all> [options]',
  'Options:',
  '  --seed <int>              Deterministic PRNG seed (default: 2026)',
  '  --trials <int>            Number of trials/episodes in [12, 200] (default: 24)',
  '  --format <markdown|json>  Output format (default: markdown)',
  '  --out <path>              Write report to file',
  '  --help                    Show this help message',
].join('\n')

const ORG_USAGE = [
  'Usage:',
  '  omnicog org charters',
  '  omnicog org verify-ledger <events.jsonl> [--run <runId>]',
].join('\n')

function parseStrictInt(raw: string, flagName: string): number {
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new Error(`Invalid ${flagName} value "${raw}": must be an integer.`)
  }
  const parsed = Number.parseInt(raw.trim(), 10)
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`Invalid ${flagName} value "${raw}": integer out of range.`)
  }
  return parsed
}

function fmtSigned(val: number): string {
  return (val >= 0 ? '+' : '') + String(val)
}

function fmtNullableRate(val: number | null): string {
  return val === null ? 'N/A' : val.toFixed(3)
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
      `- Baseline Majority Accuracy: ${e1.baselineMajorityAccuracy} vs Institutional Accuracy: **${e1.institutionalAccuracy}** (Δ = ${fmtSigned(e1.deltaAccuracy)}, 95% CI [${e1.deltaAccuracyCi95[0]}, ${e1.deltaAccuracyCi95[1]}], p = ${e1.pValueTwoSided})`,
      `- Sycophancy Flip Rate: ${fmtNullableRate(e1.baselineCompliance.sycophancyFlipRate)} -> **${fmtNullableRate(e1.institutionalOutcomeCompliance.sycophancyFlipRate)}**`,
      `- Minority-Truth Preservation Rate: **${e1.minorityTruthPreservationRate ?? 'N/A'}** (${e1.minorityOpportunities} opp.) | False-Positive Rejections: **${e1.falsePositiveRejectionCount}** | Ledger Integrity: **${e1.ledgerIntegrityRate}**`,
      '',
    )
  }

  if (report.experiments.exp2) {
    const e2 = report.experiments.exp2
    lines.push(
      '## Exp 2 — Matched-Compute Verification & Oracle Integrity',
      `- False-Approval Rate @ FRR <= ${e2.maxFrrCeiling}: Shadow **${e2.shadowFalseApprovalAtFrr}** vs Institutional **${e2.institutionalFalseApprovalAtFrr}** (Shadow ran on ${e2.shadowExecutedTrials}/${e2.trials} trials)`,
      `- Oracle-Tamper Recall: Institutional **${e2.oracleTamperRecall}** vs Shadow **${e2.shadowOracleTamperRecall}** | Certificate Signature Pass Rate: **${e2.certificateSignaturePassRate}**`,
      `- Mean Δ Standard Defects: **${fmtSigned(e2.meanDeltaStandardDefects)}** (95% CI [${e2.deltaStandardDefectsCi95[0]}, ${e2.deltaStandardDefectsCi95[1]}]) | Mean Δ Oracle Tamper: **${fmtSigned(e2.meanDeltaOracleTamper)}**`,
      `- Multiplicity Control: Holm p = [${e2.holmAdjustedP.join(', ')}] | BH q = [${e2.bhFdrQ.join(', ')}]`,
      '',
    )
  }

  if (report.experiments.exp3) {
    const e3 = report.experiments.exp3
    lines.push(
      '## Exp 3 — Cost-Normalized Scaling Curves & Knowledge Crystal Reuse',
      `- 2D Pareto Hypervolume (measured across B1..B4 runs): Single **${e3.singleHypervolume}** vs Institutional **${e3.institutionalHypervolume}** (ΔHV = **${fmtSigned(e3.deltaHypervolume)}**)`,
      `- Knowledge Crystals: ${e3.crystalMinted} minted, ${e3.crystalReuses} reuses, **${e3.totalTokensSaved}** tokens saved`,
      `- Dual Invalidation: ${e3.bitLevelCracksDetected} bit-level crack(s), ${e3.epistemicCracksDetected} epistemic contradiction crack(s)`,
      '',
    )
  }

  return lines.join('\n')
}

export async function runBenchCli(args: readonly string[]): Promise<{ report: BenchSuiteReport; output: string }> {
  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: true,
      options: {
        seed: { type: 'string' },
        trials: { type: 'string' },
        format: { type: 'string' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (err) {
    throw new Error((err instanceof Error ? err.message : 'Invalid arguments.') + '\n' + BENCH_USAGE)
  }

  if (parsed.values.help) {
    const emptyReport: BenchSuiteReport = {
      generatedAt: new Date().toISOString(),
      executionMode: 'synthetic_harness',
      notice: 'Help output requested.',
      seed: 2026,
      experiments: {},
      allPassed: true,
    }
    return { report: emptyReport, output: BENCH_USAGE }
  }

  if (parsed.positionals.length > 1) {
    throw new Error(`Unexpected extra positional arguments: ${parsed.positionals.slice(1).join(', ')}\n${BENCH_USAGE}`)
  }

  const target = (parsed.positionals[0] ?? 'all').toLowerCase()
  const validTargets = new Set(['exp0', 'exp1', 'exp2', 'exp3', 'all'])
  if (!validTargets.has(target)) {
    throw new Error(`Unknown benchmark target "${target}". Use one of: exp0, exp1, exp2, exp3, all.`)
  }

  const seed = typeof parsed.values.seed === 'string' ? parseStrictInt(parsed.values.seed, '--seed') : 2026
  const trials = typeof parsed.values.trials === 'string' ? parseStrictInt(parsed.values.trials, '--trials') : 24
  if (trials < 12 || trials > 200) {
    throw new Error(`Invalid --trials value ${trials}: must be between 12 and 200.`)
  }

  const format = (typeof parsed.values.format === 'string' ? parsed.values.format : 'markdown').toLowerCase()
  if (format !== 'json' && format !== 'markdown') {
    throw new Error(`Invalid --format value "${format}": must be "json" or "markdown".`)
  }

  const outPath = typeof parsed.values.out === 'string' ? parsed.values.out.trim() : undefined
  if (parsed.values.out !== undefined && (!outPath || outPath.startsWith('-'))) {
    throw new Error('Invalid --out path: must be a non-empty file path.')
  }

  const experiments: BenchSuiteReport['experiments'] = {}
  if (target === 'exp0' || target === 'all') {
    experiments.exp0 = runExp0Metrology({ seed, prompts: Math.max(24, trials) })
  }
  if (target === 'exp1' || target === 'all') {
    experiments.exp1 = await runExp1Resilience({ seed, trials })
  }
  if (target === 'exp2' || target === 'all') {
    experiments.exp2 = await runExp2Verification({ seed, trials })
  }
  if (target === 'exp3' || target === 'all') {
    experiments.exp3 = await runExp3Scaling({ seed, episodes: Math.min(80, trials) })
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
    mkdirSync(dirname(resolve(outPath)), { recursive: true })
    writeFileSync(outPath, output + '\n', 'utf8')
  }
  return { report, output }
}

export async function runOrgCli(args: readonly string[]): Promise<string> {
  const sub = args[0]
  if (!sub || sub === '--help' || sub === '-h') return ORG_USAGE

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
    let parsed: ReturnType<typeof parseArgs>
    try {
      parsed = parseArgs({
        args: args.slice(1),
        strict: true,
        allowPositionals: true,
        options: {
          run: { type: 'string' },
          help: { type: 'boolean', short: 'h' },
        },
      })
    } catch (err) {
      throw new Error((err instanceof Error ? err.message : 'Invalid arguments.') + '\n' + ORG_USAGE)
    }

    if (parsed.values.help) return ORG_USAGE
    const filePath = parsed.positionals[0]
    if (!filePath || parsed.positionals.length !== 1) {
      throw new Error('Usage: omnicog org verify-ledger <events.jsonl> [--run <runId>]')
    }
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      throw new Error(`Ledger file not found: ${filePath}`)
    }

    const runFilter = typeof parsed.values.run === 'string' ? parsed.values.run.trim() : undefined
    const entries = HashChainedLedger.readJsonl(filePath, runFilter, { tolerateTrailingPartial: false })
    if (entries.length === 0) {
      throw new Error(
        runFilter
          ? `No ledger entries found for run "${runFilter}" in ${filePath}.`
          : `Ledger file is empty (0 entries): ${filePath}.`,
      )
    }

    // Validate entry shape and group by runId so multi-run JSONL files verify every chain cleanly
    const byRun = new Map<string, LedgerEntry[]>()
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]
      if (!e || typeof e !== 'object' || typeof e.runId !== 'string' || typeof e.seq !== 'number' || !e.event) {
        throw new Error(`Malformed ledger entry at line ${i + 1} in ${filePath}.`)
      }
      const list = byRun.get(e.runId) ?? []
      list.push(e)
      byRun.set(e.runId, list)
    }

    const runs: { runId: string; entries: number; valid: boolean }[] = []
    for (const [rid, runEntries] of byRun.entries()) {
      const result = verifyLedgerChain(runEntries)
      if (!result.valid) {
        throw new Error(`Ledger verification FAILED for run "${rid}" at seq ${result.brokenAtSeq}: ${result.reason}`)
      }
      runs.push({ runId: rid, entries: runEntries.length, valid: true })
    }

    return JSON.stringify(
      {
        valid: true,
        entries: entries.length,
        runId: runs.length === 1 ? runs[0].runId : null,
        runs,
      },
      null,
      2,
    )
  }

  throw new Error(ORG_USAGE)
}

function isExecutedDirectly(): boolean {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))
  } catch {
    return false
  }
}

if (isExecutedDirectly()) {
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
