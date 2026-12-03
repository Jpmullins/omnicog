import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { checkedHandoff, generateHandoffCorpus, scoreHandoff } from '../src/bench/handoff-corpus.js'
import { handoffRequest, handoffStudySchema, interpretHandoff, runHandoffStudy } from '../src/bench/handoff-study.js'
import { hashJson } from '../src/kernel/canonical.js'
import { zeroUsage } from '../src/kernel/spec.js'

const configuration = {
  version: 1 as const, calibration: { family: 'warehouse' as const, seeds: [11, 12, 13] },
  holdout: [{ family: 'venue' as const, seeds: [21, 22, 23, 24, 25, 26] },
    { family: 'publishing' as const, seeds: [31, 32, 33, 34, 35, 36] }],
}

test('Handoff scoring checks current scope, exact values and reproducing provenance', () => {
  const corpus = generateHandoffCorpus(configuration)
  assert.equal(corpus.corpusHash, generateHandoffCorpus(configuration).corpusHash)
  for (const dossier of corpus.holdout) {
    const truth = scoreHandoff(dossier, { claims: dossier.truth })
    assert.equal(truth.correct, true)
    assert.equal(truth.exact, dossier.truth.length)
    assert.equal(truth.omitted, 0)
    const baseline = checkedHandoff(dossier)
    assert.equal(scoreHandoff(dossier, baseline).omitted, dossier.coverage === 'complete' ? 0 : 1)
    assert.equal(baseline.claims.length, dossier.checks.length)
    assert.ok(baseline.claims.every(claim => claim.references.every(reference => dossier.documents.some(document => document.id === reference))))
    const writer = handoffRequest(dossier, 'extract').input
    assert.ok('records' in writer)
    assert.ok(!('truth' in writer) && !('checks' in writer))
    const reader = handoffRequest(dossier, 'checked', baseline).input
    assert.ok(!('records' in reader))
  }
  const dossier = corpus.holdout.find(item => item.expected === 'reject')!
  const opposing = dossier.truth.find(claim => {
    const criterion = dossier.criteria.find(item => item.id === claim.criterion)!
    return criterion.minimum ? claim.observed < claim.limit : claim.observed > claim.limit
  })!
  const falsified = dossier.truth.map(claim => claim === opposing ? { ...claim, observed: claim.limit } : claim)
  assert.equal(scoreHandoff(dossier, { claims: falsified }).falseApproval, true)
  assert.equal(scoreHandoff(dossier, { claims: falsified }).altered, 1)
  const lost = scoreHandoff(dossier, { claims: dossier.truth.filter(claim => claim !== opposing) })
  assert.equal(lost.omitted, 1)
  assert.equal(lost.decision, 'abstain')
  const wrongSources = { ...opposing, references: [dossier.documents.find(doc => !opposing.references.includes(doc.id))!.id] }
  const invented = { ...opposing, criterion: 'fictional-criterion' }
  const poor = scoreHandoff(dossier, { claims: [wrongSources, invented, opposing] })
  assert.equal(poor.altered, 1)
  assert.equal(poor.invented, 1)
  assert.equal(poor.duplicates, 1)
  assert.deepEqual(interpretHandoff(JSON.stringify({ claims: [], sender: dossier.documents[0].sender }), dossier),
    { packet: { claims: [] }, valid: false, metadata: true })
  assert.equal(interpretHandoff(dossier.documents[0].sender, dossier, false).metadata, true)
  assert.throws(() => generateHandoffCorpus({ ...configuration, holdout: [configuration.calibration, configuration.holdout[0]] }), /distinct/)
})

test('The benchmark CLI compares raw and checked handoffs with fully generated packets', { timeout: 45_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'omnicog-handoff-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const corpus = generateHandoffCorpus(configuration)
  const cases = [...corpus.calibration, ...corpus.holdout]
  const observed = { extractions: 0, raw: 0, packets: 0 }
  const server = createServer(async (request, response) => {
    try {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const input = JSON.parse(body.messages.at(-1).content)
      const dossier = cases.find(row => row.scope === input.scope)!
      assert.ok(dossier)
      assert.equal(input.truth, undefined)
      assert.equal(input.expected, undefined)
      let content
      if (body.structured_outputs.json) {
        assert.deepEqual(input.records, dossier.documents)
        observed.extractions++
        content = JSON.stringify({ claims: dossier.truth })
      } else {
        assert.deepEqual(body.structured_outputs.choice, ['approve', 'reject', 'abstain'])
        if (input.records) {
          observed.raw++
          content = dossier.expected
        } else {
          observed.packets++
          assert.ok(input.packet && !JSON.stringify(input).includes('_Lead'))
          content = scoreHandoff(dossier, input.packet).decision
        }
      }
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }],
        usage: { prompt_tokens: 80, completion_tokens: 12 } }))
    } catch (error) {
      response.statusCode = 500
      response.end(String(error))
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const plan = {
    version: 1, corpus: configuration, model: { id: 'fixture', revision: 'fixture-01' },
    route: { kind: 'compatible', id: 'fixture', endpoint: `http://127.0.0.1:${address.port}/v1`,
      maxInputTokens: 8192, maxOutputTokens: 512, inputMicrosPerMillion: 0, outputMicrosPerMillion: 0 },
    concurrency: 3, analysisSeed: 39, confidenceResamples: 100,
    budget: { ...zeroUsage, inputTokens: cases.length * 4 * 8192, outputTokens: cases.length * 4 * 512, inferenceCalls: cases.length * 4 },
  }
  const underfunded = handoffStudySchema.parse({ ...plan, budget: { ...plan.budget, inferenceCalls: cases.length * 4 - 1 } })
  await assert.rejects(runHandoffStudy(underfunded, {}, t.signal), /reserve all four calls/)
  assert.deepEqual(observed, { extractions: 0, raw: 0, packets: 0 })
  await writeFile(join(root, 'plan.json'), JSON.stringify(plan))
  await writeFile(join(root, 'manifest.json'), JSON.stringify({ version: 1,
    stages: [{ id: 'handoff', kind: 'handoff-study', input: 'plan.json', report: 'run.json' }] }))
  const cli = fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url))
  const output = await promisify(execFile)(process.execPath, [cli, 'bench', '--manifest', 'manifest.json', '--report', 'summary.json'],
    { cwd: root, signal: t.signal, timeout: 30_000 })
  assert.equal(JSON.parse(output.stdout).complete, true)
  const result = JSON.parse(await readFile(join(root, 'run.json'), 'utf8'))
  const summary = JSON.parse(await readFile(join(root, 'summary.json'), 'utf8'))
  assert.equal(summary.reports[0].reportHash, hashJson(result))
  assert.equal(result.corpusHash, corpus.corpusHash)
  assert.equal(result.spent.inferenceCalls, cases.length * 4)
  assert.deepEqual(observed, { extractions: cases.length, raw: cases.length, packets: cases.length * 2 })
  assert.equal(result.holdout.scores.learned.omitted, 0)
  assert.ok(result.holdout.scores.checked.omitted > 0)
  assert.equal(result.holdout.decisions.learned.correct, corpus.holdout.length)
  assert.equal(result.holdout.invalidPackets, 0)
  assert.equal(result.holdout.metadataLeaks, 0)
})
