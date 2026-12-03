import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'
import type { OrgEvent } from '../src/kernel/events.js'
import { makeRecord } from '../src/kernel/journal.js'
import { defineOrg, zeroUsage } from '../src/kernel/spec.js'
import { measureOrganizationRecovery } from '../src/runtime/org-recovery.js'

test('Recovery measurements group failed resume attempts and verify the exact journal head', async t => {
  const spec = defineOrg({
    version: 1, id: 'recovery', name: 'Recovery fixture',
    roles: ['draft-a', 'draft-b', 'judge'].map(id => ({ id, name: id, kind: id === 'judge' ? 'reviewer' : 'author',
      family: id, route: 'fixture', model: 'test', instruction: 'Check the evidence.' })),
    phases: [
      { id: 'draft', kind: 'draft', visibility: 'self-only', participants: ['draft-a', 'draft-b'] },
      { id: 'review', kind: 'review', visibility: 'evidence-only', participants: ['judge'] },
    ],
    budget: zeroUsage, adjudication: { minimumApprovals: 1, minimumFamilies: 1, requireSupportingEvidence: true },
  })
  const opened: OrgEvent = { type: 'run.opened', spec, artifact: { ref: 'source', sha256: 'a'.repeat(64) }, objective: 'Verify the source.' }
  const events: [number, OrgEvent][] = [
    [0, opened], [10, { type: 'run.paused', reason: 'First interruption.' }],
    [20, { type: 'run.resumed' }], [30, { type: 'role.failed', role: 'draft-a', reason: 'Provider result failed.' }],
    [40, { type: 'run.paused', reason: 'Retry interrupted.' }], [70, { type: 'run.resumed' }],
    [90, { type: 'role.submitted', role: 'draft-b', submission: { kind: 'claim', text: 'Ready to review.', evidence: [] } }],
    [95, { type: 'phase.closed', phase: 'draft' }], [110, { type: 'run.paused', reason: 'Later interruption.' }],
    [150, { type: 'run.canceled', reason: 'Operator canceled.' }],
  ]
  let previous: string | null = null
  const records = events.map(([at, event], index) => {
    const record = makeRecord({ version: 1, run: 'recovery-example', id: 'record-' + index, sequence: index + 1, at, previous, event })
    previous = record.hash
    return record
  })
  const prefix = records.slice(0, 5)
  const prefixHead = prefix.at(-1)!.hash
  assert.deepEqual(measureOrganizationRecovery(prefix, prefixHead, 100).counts, { met: 0, missed: 0, pending: 1 })
  assert.deepEqual(measureOrganizationRecovery(prefix, prefixHead, 25).counts, { met: 0, missed: 1, pending: 0 })
  const head = records.at(-1)!.hash
  const report = measureOrganizationRecovery(records, head, 80)
  assert.deepEqual(report.counts, { met: 1, missed: 1, pending: 0 })
  assert.deepEqual(report.interruptions.map(({ outcome, phase, elapsedMs, pauseCount, resumeAttempts }) => ({ outcome, phase, elapsedMs, pauseCount, resumeAttempts })), [
    { outcome: 'recovered', phase: 'draft', elapsedMs: 80, pauseCount: 2, resumeAttempts: 2 },
    { outcome: 'canceled', phase: 'review', elapsedMs: 40, pauseCount: 1, resumeAttempts: 0 },
  ])
  assert.throws(() => measureOrganizationRecovery(prefix, head, 80), /expected record/)
  const directory = await mkdtemp(join(tmpdir(), 'omnicog-recovery-report-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const archive = join(directory, 'journal.jsonl')
  await writeFile(archive, records.map(record => JSON.stringify(record)).join('\n') + '\n')
  const cli = fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url))
  const { stdout } = await promisify(execFile)(process.execPath, [cli, 'org', 'recovery', '--archive', archive, '--head', head, '--within-ms', '80'])
  assert.deepEqual(JSON.parse(stdout), JSON.parse(JSON.stringify(report)))
})
