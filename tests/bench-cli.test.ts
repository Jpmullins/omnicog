import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { runBenchCli, runOrgCli } from '../src/bench/cli.js'
import { HashChainedLedger } from '../src/kernel/index.js'

const exec = promisify(execFile)

test('Benchmark CLI runs Exp 0-3 deterministically across repeated runs, writes artifacts, and rejects invalid flags', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-bench-'))
  try {
    const jsonPath = join(dir, 'report.json')
    const run1 = await runBenchCli(['all', '--seed', '2026', '--trials', '18', '--format', 'json', '--out', jsonPath])
    const run2 = await runBenchCli(['all', '--seed=2026', '--trials=18', '--format=json'])

    assert.equal(run1.report.executionMode, 'synthetic_harness')
    assert.equal(run1.report.allPassed, true)
    assert.deepEqual(run1.report.experiments, run2.report.experiments, 'Same seed must produce identical benchmark results')

    assert.ok(run1.report.experiments.exp0?.passed)
    assert.ok(run1.report.experiments.exp1?.passed)
    assert.equal(run1.report.experiments.exp1.falsePositiveRejectionCount, 0)
    assert.ok(run1.report.experiments.exp2?.passed)
    assert.equal(run1.report.experiments.exp2.shadowExecutedTrials, 18, 'Shadow must execute on 100% of Exp 2 trials')
    assert.equal(run1.report.experiments.exp2.oracleTamperRecall, 1)
    assert.ok(run1.report.experiments.exp3?.passed)
    assert.ok(run1.report.experiments.exp3.crystalMinted >= 1)
    assert.ok(run1.report.experiments.exp3.bitLevelCracksDetected >= 1)
    assert.ok(run1.report.experiments.exp3.epistemicCracksDetected >= 1)

    const written = JSON.parse(readFileSync(jsonPath, 'utf8')) as typeof run1.report
    assert.equal(written.seed, 2026)

    // Flag validation rejects unknown flags, missing values, bad formats, out-of-range trials
    await assert.rejects(() => runBenchCli(['all', '--unknown-flag']), /Unknown option/)
    await assert.rejects(() => runBenchCli(['all', '--format', 'csv']), /Invalid --format/)
    await assert.rejects(() => runBenchCli(['all', '--trials', '6']), /between 12 and 200/)
    await assert.rejects(() => runBenchCli(['all', '--seed', '12abc']), /integer/)
    await assert.rejects(() => runBenchCli(['all', '--out', '--format']), /--out.*ambiguous|Invalid --out/)

    const helpRes = await runBenchCli(['--help'])
    assert.match(helpRes.output, /Usage: omnicog bench/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Org CLI verifies multi-run JSONL ledgers and fails cleanly (exit 1) on missing, empty, or tampered ledgers via real CLI subprocess', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-orgcli-'))
  const daemonCliPath = join(process.cwd(), 'build', 'src', 'daemon', 'cli.js')
  try {
    const charterOut = await runOrgCli(['charters'])
    assert.match(charterOut, /org\.living-research-institute/)
    assert.match(charterOut, /org\.living-codebase-guild/)
    assert.match(charterOut, /org\.persistent-war-room/)

    // Multi-run JSONL ledger verification
    const jsonlPath = join(dir, 'events.jsonl')
    const ledger = new HashChainedLedger({ jsonlPath })
    ledger.append('run-cli-1', { type: 'run_started', at: 1000, objective: 'Verify 1', artifactRef: 'repo://a', versionPins: { a: '1' } })
    ledger.append('run-cli-1', { type: 'run_canceled', at: 2000, reason: 'Done' })
    ledger.append('run-cli-2', { type: 'run_started', at: 3000, objective: 'Verify 2', artifactRef: 'repo://b', versionPins: { b: '1' } })

    const allVerified = JSON.parse(await runOrgCli(['verify-ledger', jsonlPath])) as { valid: boolean; entries: number; runs: { runId: string }[] }
    assert.equal(allVerified.valid, true)
    assert.equal(allVerified.entries, 3)
    assert.equal(allVerified.runs.length, 2)

    // Flag before positional path works too
    const oneVerified = JSON.parse(await runOrgCli(['verify-ledger', '--run', 'run-cli-1', jsonlPath])) as { valid: boolean; entries: number; runId: string }
    assert.equal(oneVerified.valid, true)
    assert.equal(oneVerified.entries, 2)
    assert.equal(oneVerified.runId, 'run-cli-1')

    // Missing file, empty file, wrong --run, and tampered ledger MUST fail!
    const emptyPath = join(dir, 'empty.jsonl')
    writeFileSync(emptyPath, '', 'utf8')
    await assert.rejects(() => runOrgCli(['verify-ledger', join(dir, 'does-not-exist.jsonl')]), /not found/)
    await assert.rejects(() => runOrgCli(['verify-ledger', emptyPath]), /empty/)
    await assert.rejects(() => runOrgCli(['verify-ledger', jsonlPath, '--run', 'nonexistent-run']), /No ledger entries/)

    const tamperedPath = join(dir, 'tampered.jsonl')
    const raw = readFileSync(jsonlPath, 'utf8').replace('Verify 1', 'TAMPERED')
    writeFileSync(tamperedPath, raw, 'utf8')
    await assert.rejects(() => runOrgCli(['verify-ledger', tamperedPath]), /FAILED/)

    // Subprocess check on compiled daemon CLI: missing ledger must exit 1 with file error (NOT desktop app message!)
    await assert.rejects(
      () => exec(process.execPath, [daemonCliPath, 'org', 'verify-ledger', join(dir, 'nope.jsonl')]),
      (err: { code?: number; stderr?: string }) => {
        assert.equal(err.code, 1)
        assert.match(err.stderr ?? '', /Ledger file not found/)
        assert.ok(!(err.stderr ?? '').includes('Start the Omnicog desktop app'))
        return true
      },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
