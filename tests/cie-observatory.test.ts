import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { WorkbenchSession } from '../src/desktop/workbench-session.js'
import { observationAt } from '../src/shared/observation.js'
import { readSwarmRecording } from '../src/shared/recording.js'

const followup = readFileSync(new URL('../../research/experiments/verified-memory/followup.jsonl', import.meta.url), 'utf8')

test('The desktop validates and persists institutional journal imports with replay-safe governance state', t => {
  const session = new WorkbenchSession()
  t.after(() => session.close())
  const imported = session.command({ type: 'importJournal', text: followup })
  assert.ok(imported.recording && imported.text)
  const recording = readSwarmRecording(session.command({ type: 'read', id: imported.recording.id }).text!)
  const completed = recording.observation.institution!
  assert.equal(completed.decision?.verdict, 'approved')
  assert.equal(completed.memory[0].value, '42')
  assert.equal(completed.evidence[0].finding, 'supports')
  assert.equal(completed.spending.at(-1)?.total.inferenceCalls, 3)
  assert.ok(completed.phases.every(phase => phase.closedAt !== undefined))
  const earlier = observationAt(recording.observation, completed.startedAt).institution!
  assert.equal(earlier.decision, undefined)
  assert.equal(earlier.phases[1].openedAt, undefined)
  assert.equal(earlier.spending.at(-1)?.total.inferenceCalls, 0)
  assert.equal(earlier.memory[0].value, '42')
  session.command({ type: 'location', location: {
    page: 'swarms', selected: imported.recording.id, tab: 'institution', cursor: completed.startedAt,
    lane: '', board: false, conversation: false, browser: false,
  } })
  assert.equal(session.command({ type: 'status' }).session?.location?.tab, 'institution')
})

test('The desktop refuses to import an altered institutional journal', t => {
  const session = new WorkbenchSession()
  t.after(() => session.close())
  const tampered = followup.replace('the total of value is 43', 'the total of value is 44')
  assert.notEqual(tampered, followup)
  assert.throws(() => session.command({ type: 'importJournal', text: tampered }), /hash does not match/)
  assert.equal(session.command({ type: 'status' }).session?.recordings.length, 0)
})
