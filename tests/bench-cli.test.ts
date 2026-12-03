import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBenchCli, runOrgCli } from '../src/bench/cli.js'
import { HashChainedLedger } from '../src/kernel/index.js'

test('Benchmark CLI runs Exp 0-3 deterministically, writes JSON/Markdown artifacts, and stamps executionMode honestly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-bench-'))
  try {
    const jsonPath = join(dir, 'report.json')
    const { report, output } = await runBenchCli(['all', '--seed', '2026', '--trials', '18', '--format', 'json', '--out', jsonPath])

    assert.equal(report.executionMode, 'synthetic_harness')
    assert.equal(report.allPassed, true)
    assert.ok(report.experiments.exp0?.passed)
    assert.ok(report.experiments.exp0.icc21 >= 0.75)
    assert.ok(report.experiments.exp1?.passed)
    assert.equal(report.experiments.exp1.ledgerIntegrityRate, 1)
    assert.ok(report.experiments.exp2?.passed)
    assert.equal(report.experiments.exp2.oracleTamperRecall, 1)
    assert.equal(report.experiments.exp2.certificateSignaturePassRate, 1)
    assert.ok(report.experiments.exp3?.passed)
    assert.ok(report.experiments.exp3.deltaHypervolume > 0)
    assert.ok(report.experiments.exp3.bitLevelCracksDetected >= 1)
    assert.ok(report.experiments.exp3.epistemicCracksDetected >= 1)

    const written = JSON.parse(readFileSync(jsonPath, 'utf8')) as typeof report
    assert.equal(written.seed, 2026)
    assert.equal(JSON.parse(output).allPassed, true)

    // Markdown formatting check
    const mdRes = await runBenchCli(['exp0', '--seed', '2026', '--trials', '16', '--format', 'markdown'])
    assert.match(mdRes.output, /Collective Intelligence Suite — Benchmark Report/)
    assert.match(mdRes.output, /synthetic_harness/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Org CLI lists canonical charters and verifies hash-chained JSONL ledgers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-orgcli-'))
  try {
    const charterOut = await runOrgCli(['charters'])
    assert.match(charterOut, /org\.living-research-institute/)
    assert.match(charterOut, /org\.living-codebase-guild/)
    assert.match(charterOut, /org\.persistent-war-room/)

    const jsonlPath = join(dir, 'events.jsonl')
    const ledger = new HashChainedLedger({ jsonlPath })
    ledger.append('run-cli-1', { type: 'run_started', at: 1000, objective: 'Verify', artifactRef: 'repo://a', versionPins: { a: '1' } })
    ledger.append('run-cli-1', { type: 'run_canceled', at: 2000, reason: 'Done' })

    const verified = JSON.parse(await runOrgCli(['verify-ledger', jsonlPath, '--run', 'run-cli-1'])) as { valid: boolean; entries: number }
    assert.equal(verified.valid, true)
    assert.equal(verified.entries, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
