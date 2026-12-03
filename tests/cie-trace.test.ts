import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parseRecord, readJournalLines } from '../src/kernel/journal.js'
import { exportInstitutionTrace } from '../src/runtime/org-trace.js'

test('A pinned A2A journal exports a trace with measured model spans and stable identities', async () => {
  const contents = await readFile(new URL('../../research/experiments/a2a-reproduction/run.jsonl', import.meta.url), 'utf8')
  const records = [...readJournalLines(contents)].map(parseRecord)
  const head = records.at(-1)!.hash
  const trace = exportInstitutionTrace(records, head)
  const [root, ...model] = trace.resourceSpans[0].scopeSpans[0].spans
  assert.equal(root.name, 'institution.run')
  assert.match(root.traceId, /^[0-9a-f]{32}$/)
  assert.equal(model.length, 3)
  assert.equal(new Set([root, ...model].map(span => span.spanId)).size, 4)
  for (const span of model) {
    assert.equal('parentSpanId' in span && span.parentSpanId, root.spanId)
    assert.equal(span.traceId, root.traceId)
    assert.ok(BigInt(span.startTimeUnixNano) <= BigInt(span.endTimeUnixNano))
    assert.ok(span.attributes.some(item => item.key === 'gen_ai.usage.input_tokens'))
    assert.ok(span.attributes.some(item => item.key === 'omnicog.executor.instance'))
  }
  const serialized = JSON.stringify(trace)
  assert.ok(!serialized.includes('The pinned CSV supports'))
  assert.ok(!serialized.includes('evidence-'))
  assert.throws(() => exportInstitutionTrace(records, 'a'.repeat(64)), /expected record/)
})
