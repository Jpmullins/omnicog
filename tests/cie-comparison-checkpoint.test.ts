import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import test from 'node:test'
import { comparisonPlanSchema } from '../src/bench/comparison-runner.js'
import { replayJournal } from '../src/kernel/journal.js'
import { zeroUsage } from '../src/kernel/spec.js'

const cli = new URL('../src/daemon/cli.js', import.meta.url).pathname
const exec = promisify(execFile)

test('A paired study recovers interrupted verifier and institutional assignments without dispatching them twice', { timeout: 35_000 }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'omnicog-comparison-checkpoint-'))
  const dispatched: string[] = []
  const provider = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    const [system, data] = body.messages.map((message: { content: string }) => message.content)
    const input = JSON.parse(data)
    const stage = system.startsWith('Select the supported result') ? 'selection' : system.includes('explanation') ? 'candidate'
      : system.includes('kind "claim"') ? 'author' : 'reviewer'
    const name = input.artifactText.includes('8') ? 'clean' : 'flawed'
    const number = dispatched.push(`${name}.${stage}`)
    if (number === 2 || number === 5) return
    const verdict = name === 'clean' ? 'approved' : 'rejected'
    const output = stage === 'candidate' || stage === 'selection' ? { verdict, explanation: 'The checked total settles the claim.' }
      : stage === 'author' ? { kind: 'claim', text: 'Examined the source.', evidence: ['total'] }
        : { kind: 'assessment', verdict: name === 'clean' ? 'approve' : 'reject', text: 'Verified independently.', evidence: ['total'] }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'checkpoint-response-' + number, choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 15 },
    }))
  })
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    provider.closeAllConnections()
    await new Promise<void>(resolve => provider.close(() => resolve()))
    await rm(folder, { recursive: true, force: true })
  })
  const address = provider.address()
  assert.ok(address && typeof address !== 'string')
  const plan = comparisonPlanSchema.parse({
    version: 1, model: 'test-model', family: 'fixture', seed: 8, resamples: 100, caseConcurrency: 1,
    route: { id: 'local', endpoint: `http://127.0.0.1:${address.port}/v1`, kind: 'compatible',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 4096, maxOutputTokens: 64, temperature: 0 },
    totalBudget: { ...zeroUsage, inputTokens: 12 * 4096, outputTokens: 12 * 64, inferenceCalls: 12, toolCalls: 4 },
    scenarios: [{ id: 'checked', reviewers: 2, bestOf: 2, sharedVerification: true }],
    cases: [
      { id: 'clean', csv: 'id,value\na,8\nb,5\n', column: 'value', claimedTotal: '13', truth: 'clean' },
      { id: 'flawed', csv: 'id,value\na,12\nb,5\n', column: 'value', claimedTotal: '24', truth: 'flawed' },
    ],
  })
  await writeFile(join(folder, 'plan.json'), JSON.stringify(plan))
  const databasePath = join(folder, 'resume.sqlite')
  async function args(prefix: string) {
    await writeFile(join(folder, `${prefix}-manifest.json`), JSON.stringify({ version: 1, stages: [
      { id: 'comparison', kind: 'compare', input: 'plan.json', report: `${prefix}-run.json`, checkpoint: 'resume.sqlite' },
    ] }))
    return [cli, 'bench', '--manifest', `${prefix}-manifest.json`, '--report', `${prefix}-summary.json`]
  }
  async function interrupted(prefix: string, expectedCalls: number, expectedSettled: number, expectedJournalReceipts: number) {
    const child = spawn(process.execPath, await args(prefix), { cwd: folder, stdio: 'ignore' })
    const exited = once(child, 'exit')
    const counts = () => {
      const database = new DatabaseSync(databasePath, { readOnly: true })
      try {
        return [database.prepare('SELECT count(receipt) AS settled FROM memory_calls').get()?.settled,
          database.prepare("SELECT count(*) AS settled FROM org_events WHERE json_extract(record, '$.event.type') = 'inference.completed'").get()?.settled]
      } finally { database.close() }
    }
    try {
      for (let tries = 0; tries < 300; tries++) {
        assert.equal(child.exitCode, null, 'The runner exited before reaching the interrupted call.')
        if (dispatched.length === expectedCalls) {
          const [baseline, institution] = counts()
          if (baseline === expectedSettled && institution === expectedJournalReceipts) break
        }
        await delay(20)
      }
      assert.equal(dispatched.length, expectedCalls)
      assert.deepEqual(counts(), [expectedSettled, expectedJournalReceipts])
      assert.ok(child.kill('SIGKILL'))
      assert.equal((await exited)[1], 'SIGKILL')
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    const database = new DatabaseSync(databasePath)
    try {
      // Expire only the study lease. Its previous owner may still hold a journal sublease.
      assert.equal(database.prepare("UPDATE org_executors SET expires_at = 0 WHERE run_id = 'benchmark-checkpoint'").run().changes, 1)
    } finally { database.close() }
  }
  await interrupted('baseline-interrupted', 2, 1, 0)
  await interrupted('institution-interrupted', 6, 3, 2)
  assert.deepEqual(dispatched, ['clean.candidate', 'clean.candidate', 'clean.selection', 'clean.author', 'clean.reviewer', 'clean.reviewer'])

  await exec(process.execPath, await args('resumed'), { cwd: folder, timeout: 10_000 })
  const serialized = await readFile(join(folder, 'resumed-run.json'), 'utf8')
  const report = JSON.parse(serialized)
  const [clean] = report.reports[0].trials
  assert.equal(clean.baseline.candidates.filter((call: { failure?: { kind: string } }) => call.failure?.kind === 'unconfirmed-dispatch').length, 1)
  assert.ok(clean.baseline.candidates.some((call: { providerRequestId?: string }) => call.providerRequestId === 'checkpoint-response-1'))
  const institution = replayJournal(clean.institution.records, clean.institution.head)
  assert.equal(institution.state.decision?.verdict, 'inconclusive')
  const recovery = clean.institution.records.find(({ event }: { event: { receipt?: { failure?: { kind: string } } } }) =>
    event.receipt?.failure?.kind === 'unconfirmed-dispatch').event
  const reservation = clean.institution.records.find(({ event }: { event: { type: string; id?: string } }) =>
    event.type === 'budget.reserved' && event.id === recovery.id).event
  assert.equal(recovery.receipt.requestHash, reservation.requestHash)
  assert.deepEqual(recovery.usage, reservation.limit)
  assert.equal(recovery.accounting, 'conservative')
  assert.equal(report.used.inferenceCalls, 12)
  assert.equal(dispatched.length, 12)
  assert.equal(dispatched.filter(call => call === 'clean.author').length, 1)
  assert.equal(dispatched.filter(call => call === 'clean.reviewer').length, 2)
  await exec(process.execPath, await args('replay'), { cwd: folder, timeout: 10_000 })
  assert.equal(await readFile(join(folder, 'replay-run.json'), 'utf8'), serialized)
  assert.equal(dispatched.length, 12)

  const { stdout } = await exec(process.execPath, [cli, 'bench', '--status', databasePath], { cwd: folder, timeout: 5000 })
  assert.deepEqual(JSON.parse(stdout), { kind: 'compare', planHash: report.configHash, reserved: 12, settled: 12,
    unsettled: 0, leaseActive: false, budgetBreached: false })
})
