import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { parseRecord, readJournalLines } from '../src/kernel/journal.js'
import { OrgLedger } from '../src/runtime/org-ledger.js'
import { institutionAt } from '../src/shared/institution-observation.js'

test('A fork inherits the head-pinned draft once and executes only the counterfactual review', { timeout: 15_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'cie-fork-'))
  const urls = new URL('../../research/experiments/csv-reproduction/', import.meta.url)
  const parentPath = fileURLToPath(new URL('clean.jsonl', urls))
  const artifact = fileURLToPath(new URL('measurements.csv', urls))
  const parent = [...readJournalLines(await readFile(parentPath, 'utf8'))].map(parseRecord)
  const draftClose = parent[4]
  assert.equal(draftClose.event.type, 'phase.closed')
  const seen: string[] = []
  const server = createServer(async (request, response) => {
    const bytes = []
    for await (const chunk of request) bytes.push(chunk)
    const { messages } = JSON.parse(Buffer.concat(bytes).toString())
    seen.push(messages[0].content)
    const content = JSON.stringify({ kind: 'assessment', text: 'The independent total verifies the claim.', verdict: 'approve', evidence: ['independent-total'] })
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'fork-review-request', choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 60, completion_tokens: 20 },
    }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }) })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const config = JSON.parse(await readFile(new URL('organization.json', urls), 'utf8'))
  config.routes[0].endpoint = 'http://127.0.0.1:' + address.port + '/v1'
  config.spec.roles.find((role: { id: string }) => role.id === 'reader').instruction = 'Review the report and cite the exact check.'
  const configuration = join(root, 'run.json')
  const ledgerPath = join(root, 'ledger.sqlite')
  await writeFile(configuration, JSON.stringify(config))
  const cli = fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url))
  const run = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [cli, 'org', ...args])).stdout)
  const destination = ['--run', 'counterfactual', '--input', configuration, '--artifact', artifact, '--ledger', ledgerPath]
  const fork = (...args: string[]) => run('fork', '--parent', parentPath, '--head', draftClose.hash, ...destination, '--reason', 'Change the review prompt.', ...args)
  await assert.rejects(run('fork', '--parent', parentPath, '--head', parent[3].hash, ...destination, '--reason', 'Too early.'), /phase boundary/)
  const created = await fork()
  assert.equal(created.forkedFrom.head, draftClose.hash)
  assert.equal(created.spent.inferenceCalls, 1)
  assert.equal(seen.length, 0)
  assert.equal((await fork()).head, created.head)

  const archive = join(root, 'fork.jsonl')
  const recording = join(root, 'fork-recording.json')
  const finished = await run('run', ...destination, '--resume', '--archive', archive, '--recording', recording)
  assert.equal(finished.decision.verdict, 'approved')
  assert.equal(finished.spent.inferenceCalls, 3)
  assert.equal(seen.length, 2)
  assert.ok(seen.every(message => message.includes('kind "assessment"')))
  assert.ok(seen.some(message => message.includes('cite the exact check')))
  assert.equal((await run('verify', '--archive', archive, '--head', finished.head, '--parent', parentPath)).forkedFrom.run, draftClose.run)
  const ledger = new OrgLedger(ledgerPath)
  try {
    assert.equal(ledger.records('counterfactual')[1].event.type, 'input.checked')
    assert.equal(ledger.load('counterfactual')?.head.hash, finished.head)
  } finally { ledger.close() }
  const { observation } = JSON.parse(await readFile(recording, 'utf8'))
  assert.equal(institutionAt(observation.institution, observation.institution.startedAt).forkedFrom?.head, draftClose.hash)
  config.spec.roles.find((role: { id: string }) => role.id === 'analyst').instruction = 'Rewrite the past.'
  await writeFile(configuration, JSON.stringify(config))
  await assert.rejects(fork(), /cannot change roles whose work it inherits/)
})
