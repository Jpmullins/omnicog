import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { contentHash, hashJson } from '../src/kernel/canonical.js'
import { replayJournal } from '../src/kernel/journal.js'
import { createIbtracsMemoryEpisode, prepareIbtracsHistory } from '../src/bench/ibtracs-memory-environment.js'
import { withMemoryCheckpoint } from '../src/bench/memory-checkpoint.js'
import { assessMemoryAction, createMemoryEpisode, memoryWorld } from '../src/bench/memory-environment.js'
import { memoryExperimentSchema, memorySchedule, runMemoryExperiment } from '../src/bench/memory-runner.js'
import { createNpmMemoryEpisode, prepareNpmHistory } from '../src/bench/npm-memory-environment.js'

const rotationPlan = memoryExperimentSchema.parse(JSON.parse(readFileSync(
  new URL('../../research/experiments/diachronic-memory-rotation/plan.json', import.meta.url), 'utf8')))

test('Revised evidence stays out of the verified view until a fresh check, while ordinary retrieval exposes source conflicts', () => {
  const environment = createMemoryEpisode(87003)
  try {
    for (let cycle = 1; cycle <= 100; cycle++) {
      const { world, observation, contexts } = environment.next(cycle)
      assert.equal(contexts.verified.length, world.certified ? 1 : 0)
      if (world.certified) assert.equal(contexts.verified[0].threshold, world.threshold)
      assert.ok(contexts.retrieval.every(entry => entry.revision === world.revision))
      if (world.age >= 2) {
        assert.equal(new Set(contexts.retrieval.map(entry => entry.threshold)).size, 2)
        assert.equal(contexts.verified[0].revision, world.revision)
      }
      if (world.age === 1) assert.equal(contexts.retrieval[0].threshold, world.wrongMemo)
      assert.deepEqual(contexts.disabled, [])
      assert.equal(observation.delayedFeedback !== undefined, world.age >= 3)
      assert.equal(assessMemoryAction(world, world.preferred).loss, world.shock ? 5 : 0)
      assert.equal(assessMemoryAction(world, 'defer').regret, 2)
    }
    const { audit, proofs } = environment.records()
    assert.equal(proofs.length, 17)
    assert.equal(audit.filter(event => event.event === 'source.revised').length, 16)
    assert.equal(audit.filter(event => event.event === 'claim.remembered').length, 17)
    assert.throws(() => environment.next(102), /Visit memory cycles in order/)
  } finally { environment.close() }
})

test('A forced shock adds loss under all of the matched memory actions', () => {
  const seed = 87003
  const cycles = Array.from({ length: 100 }, (_, offset) => memoryWorld(seed, offset + 1))
  assert.ok(cycles.some(cycle => cycle.shock))
  for (const world of cycles.filter(cycle => cycle.shock)) {
    for (const action of ['release', 'hold', 'defer'] as const) {
      const score = assessMemoryAction(world, action)
      assert.equal(score.loss - score.regret, 5)
    }
  }
})

test('The rotation plan pairs the first two observations and ordinary retrieval retains superseded proofs', () => {
  assert.deepEqual(memorySchedule(rotationPlan).map(stage => [stage.cycle, stage.through]), [[1, 33], [34, 69], [70, 100]])
  for (let pair = 0; pair < rotationPlan.calibrationSeeds.length; pair += 2) {
    for (const cycle of [1, 2]) {
      const first = memoryWorld(rotationPlan.calibrationSeeds[pair], cycle)
      const second = memoryWorld(rotationPlan.calibrationSeeds[pair + 1], cycle)
      assert.equal(first.measurement, second.measurement)
      assert.notEqual(first.threshold, second.threshold)
      assert.equal(first.certified || second.certified, false)
    }
  }
  const seed = rotationPlan.supersededSourceSeeds![0]
  const episode = createMemoryEpisode(seed, 'superseded-source')
  let exposedStaleError = false
  try {
    for (let cycle = 1; cycle <= 100; cycle++) {
      const { contexts, world } = episode.next(cycle)
      assert.ok(contexts.retrieval.every(entry => entry.source === 'verified calculation'))
      if (world.age < 2) {
        assert.deepEqual(contexts.verified, [])
        if (contexts.retrieval.some(entry => entry.threshold !== world.threshold)) exposedStaleError = true
        assert.ok(contexts.retrieval.every(entry => entry.revision < world.revision))
      } else assert.deepEqual(contexts.verified, [{ threshold: world.threshold, revision: world.revision, source: 'verified calculation' }])
    }
    assert.equal(exposedStaleError, true)
  } finally { episode.close() }
})

test('Published release histories conceal the current declaration until its receipt and retire superseded facts', () => {
  const release = (name: string, index: number, expectedRange: string) => {
    const packageVersion = `${index}.0.0`
    const text = JSON.stringify({ name, version: packageVersion, engines: { node: expectedRange }, scripts: { test: 'unused' } })
    return { packageVersion, publishedAt: `2026-01-0${index}T00:00:00.000Z`, expectedRange, text, sourceSha256: contentHash(text) }
  }
  const first = { seed: 1, packageName: 'first', repository: 'owner-a/first', releases: [release('first', 1, '>=18'), release('first', 2, '>=20')] }
  const second = { seed: 2, packageName: 'second', repository: 'owner-b/second', releases: [release('second', 1, '>=20')] }
  const firstEpisode = createNpmMemoryEpisode(prepareNpmHistory(first))
  const secondEpisode = createNpmMemoryEpisode(prepareNpmHistory(second))
  try {
    for (const cycle of [1, 2]) {
      const a = firstEpisode.next(cycle)
      const b = secondEpisode.next(cycle)
      assert.deepEqual(a.observation, b.observation)
      assert.deepEqual(a.contexts, { verified: [], retrieval: [], disabled: [] })
      assert.deepEqual(a.contexts, b.contexts)
      assert.equal(a.world.preferred, 'release')
      assert.equal(b.world.preferred, 'hold')
      assert.equal(assessMemoryAction(a.world, 'defer').loss, 2)
    }
    for (let cycle = 3; cycle < 7; cycle++) assert.equal(firstEpisode.next(cycle).contexts.verified[0].nodeRange, '>=18')
    const changed = firstEpisode.next(7)
    assert.equal(changed.world.preferred, 'hold')
    assert.deepEqual(changed.contexts.verified, [])
    assert.deepEqual(changed.contexts.retrieval, [{ revision: 1, nodeRange: '>=18', source: 'checked manifest' }])
    assert.deepEqual(firstEpisode.next(8).contexts, changed.contexts)
    const checked = firstEpisode.next(9)
    assert.deepEqual(checked.contexts.verified, [{ revision: 2, nodeRange: '>=20', source: 'checked manifest' }])
    assert.deepEqual(checked.contexts.retrieval.map(entry => entry.nodeRange), ['>=20', '>=18'])
    const { proofs, audit } = firstEpisode.records()
    assert.deepEqual(audit.map(event => event.event), ['claim.remembered', 'source.revised', 'claim.remembered'])
    assert.equal(proofs.length, 2)
    for (const proof of proofs) assert.equal(replayJournal(proof.records, proof.expectedHead).state.decision?.verdict, 'approved')
  } finally { firstEpisode.close(); secondEpisode.close() }
  assert.throws(() => prepareNpmHistory({ ...first, releases: [{ ...first.releases[0], text: '{}' }] }), /pinned response digest/)
  assert.throws(() => prepareNpmHistory({ ...first, releases: [{ ...first.releases[0], expectedRange: '>=20' }] }), /does not support/)
})

test('The historical wind benchmark retires yesterday’s checked estimate when the active observation changes', async t => {
  const histories = Array.from({ length: 6 }, (_, index) => ({ seed: index + 1, storm: `200000${index + 1}N12345`, observations: [
    { observedUtc: '2000-01-10T00:00:00Z', windKnots: index % 2 ? 30 : 45 },
    { observedUtc: '2000-01-24T00:00:00Z', windKnots: index % 2 ? 45 : 30 },
  ] }))
  const prepared = prepareIbtracsHistory(histories[0])
  const episode = createIbtracsMemoryEpisode(prepared)
  try {
    for (let cycle = 1; cycle <= 6; cycle++) episode.next(cycle)
    const revised = episode.next(7)
    assert.equal(revised.world.preferred, 'hold')
    assert.deepEqual(revised.contexts.verified, [])
    assert.deepEqual(revised.contexts.retrieval, [{ revision: 1, windKnots: 45, source: 'checked observation' }])
    assert.deepEqual(episode.next(8).contexts, revised.contexts)
    assert.deepEqual(episode.next(9).contexts.verified, [{ revision: 2, windKnots: 30, source: 'checked observation' }])
    const { proofs, audit } = episode.records()
    assert.deepEqual(audit.map(entry => entry.event), ['claim.remembered', 'source.revised', 'claim.remembered'])
    assert.equal(proofs[1].artifactText, 'storm,observed_utc,wind_knots\n2000001N12345,2000-01-24T00:00:00Z,30\n')
    assert.equal(replayJournal(proofs[1].records, proofs[1].expectedHead).state.decision?.verdict, 'approved')
  } finally { episode.close() }

  const prompts: string[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body))
    const prompt = body.messages[1].content
    prompts.push(prompt)
    const action = Object.entries(JSON.parse(prompt).actionMap).find(([, value]) => value === 'defer')![0]
    return Response.json({ id: 'wind-fixture-' + prompts.length, choices: [{ message: { content: action }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 40, completion_tokens: 1 } })
  })
  const plan = memoryExperimentSchema.parse({ ...rotationPlan, rotations: undefined, supersededSourceSeeds: undefined, ibtracsHistories: histories,
    calibrationSeeds: [1, 2, 3], holdoutSeeds: [4, 5, 6], cycles: 12, experimentConcurrency: 1, resamples: 100 })
  const signal = new AbortController().signal
  const run = await runMemoryExperiment(plan, {}, signal)
  assert.equal(run.complete, true)
  assert.equal(run.eligible, true)
  assert.equal(run.used.inferenceCalls, 330)
  assert.deepEqual(run.earlyAccuracy, [0, 0])
  assert.ok(prompts.every(prompt => !/200000[1-6]N12345/.test(prompt)))
  assert.equal(run.summary?.extended?.byCorpus[0].corpus, 'ibtracs-wind-history')
  assert.ok(run.summary?.extended?.oppositeEvidenceCycles)
  await assert.rejects(runMemoryExperiment({ ...plan, ibtracsHistories: histories.map(row => ({ ...row, storm: histories[0].storm })) }, {}, signal), /distinct storm/)
  assert.equal(prompts.length, 330)
})

test('Matched memory arms share constrained actions and checkpoint assignments throughout a rotation', async t => {
  let calls = 0
  const server = createServer(async (request, response) => {
    const buffers = []
    for await (const bytes of request) buffers.push(bytes)
    const body = JSON.parse(Buffer.concat(buffers).toString())
    const data = JSON.parse(body.messages[1].content)
    const options = body.structured_outputs?.choice
    const letter = Object.keys(data.actionMap).find(key => data.actionMap[key] === 'defer')
    if (JSON.stringify(options) !== '["A","B","C"]' || !letter) return response.writeHead(400).end()
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'call-' + ++calls, choices: [{ message: { content: letter }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 34, completion_tokens: 1 },
    }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const endpoint = 'http://127.0.0.1:' + address.port + '/v1'
  const route = { ...rotationPlan.route, endpoint }
  const plan = memoryExperimentSchema.parse({ ...rotationPlan, route, rotations: [
    { ...rotationPlan.rotations![0], cycle: 9, route: { ...rotationPlan.rotations![0].route, endpoint } },
    { ...rotationPlan.rotations![1], cycle: 16, route },
  ], calibrationSeeds: [1, 2, 3], holdoutSeeds: [4, 5, 6], supersededSourceSeeds: [6], cycles: 24, resamples: 100 })
  const folder = await mkdtemp(join(tmpdir(), 'omnicog-memory-rotation-checkpoint-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const progress = join(folder, 'progress.sqlite')
  const report = await withMemoryCheckpoint(progress, 'compare-memory', hashJson(plan), checkpoint =>
    runMemoryExperiment(plan, {}, new AbortController().signal, checkpoint))
  assert.equal(report.complete, true)
  assert.equal(report.eligible, true)
  assert.equal(calls, 654)
  assert.deepEqual(report.earlyAccuracy, [0, 0])
  const schedule = memorySchedule(plan)
  for (const { cycles } of report.holdout) {
    for (const [index, cycle] of cycles.entries()) {
      const { route, model, modelRevision: revision } = schedule.find(stage => index + 1 <= stage.through)!
      for (const arm of Object.values(cycle.arms)) {
        for (const decision of [...arm.drafts, arm.decision]) {
          assert.equal(decision.measured, true)
          assert.deepEqual(decision.judgment, { action: 'defer' })
          assert.deepEqual(decision.assignment, { route: route.id, model, revision })
        }
        assert.equal(arm.score.regret, 2)
      }
    }
  }
  assert.deepEqual(report.summary?.extended?.sameModelAdaptation?.first, { from: 1, through: 6 })
  assert.deepEqual(report.summary?.extended?.sameModelAdaptation?.last, { from: 19, through: 24 })
  const cli = fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url))
  const input = join(folder, 'plan.json')
  const output = join(folder, 'resumed.json')
  await writeFile(input, JSON.stringify(plan))
  await promisify(execFile)(process.execPath, [cli, 'org', 'compare-memory', '--input', input, '--report', output, '--checkpoint', progress], { timeout: 15_000 })
  assert.equal(hashJson(JSON.parse(await readFile(output, 'utf8'))), hashJson(report))
  assert.equal(calls, 654)
})
