import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { JournalRecord } from '../src/kernel/journal.js'
import { readJournalLines, replayJournal } from '../src/kernel/journal.js'

test('Institutional MCP over stdio discloses only pinned closed journals and rejects a modified archive', { timeout: 15_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'omnicog-cie-mcp-'))
  const original = await readFile(new URL('../../research/experiments/csv-reproduction/clean.jsonl', import.meta.url), 'utf8')
  const records = [...readJournalLines(original)] as JournalRecord[]
  const { head } = replayJournal(records)
  await writeFile(join(root, 'run.jsonl'), original)
  await writeFile(join(root, 'grants.json'), JSON.stringify({ version: 1, runs: [{ id: head.run, head: head.hash, archive: 'run.jsonl' }] }))
  const client = new Client({ name: 'institution-consumer-test', version: '1.0.0' })
  t.after(async () => { await client.close(); await rm(root, { recursive: true, force: true }) })
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url)), 'org', 'mcp', '--manifest', join(root, 'grants.json')],
    stderr: 'ignore',
  }))
  const { tools } = await client.listTools()
  assert.equal(tools.length, 3)
  assert.ok(tools.every(tool => tool.annotations?.readOnlyHint))
  const shared = await client.callTool({ name: 'list_institutional_runs' })
  assert.deepEqual(shared.structuredContent, { runs: [{ id: head.run, head: head.hash }] })
  const read = (id = head.run, hash = head.hash) => client.callTool({ name: 'inspect_institutional_run', arguments: { id, head: hash } })
  const result = await read()
  assert.equal((result.structuredContent as { decision: { verdict: string } }).decision.verdict, 'approved')
  assert.equal((await read('qwen-flawed')).isError, true)
  assert.equal((await read(head.run, 'f'.repeat(64))).isError, true)
  const scanned = []
  let cursor: number | null = 0
  while (cursor !== null) {
    const page = await client.callTool({ name: 'read_institutional_events', arguments: { id: head.run, head: head.hash, after: cursor, limit: 2 } })
    assert.equal(Boolean(page.isError), false)
    const { events, next } = page.structuredContent as { events: JournalRecord[]; next: number | null }
    scanned.push(...events)
    assert.ok(next === null || next > cursor)
    cursor = next
  }
  assert.equal(replayJournal(scanned, head.hash).state.decision?.verdict, 'approved')
  await writeFile(join(root, 'run.jsonl'), original.replace('"at":', '"changedAt":'))
  assert.equal((await read()).isError, true)
})
