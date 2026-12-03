import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import test from 'node:test'
import { assessMemoryAction, createMemoryEpisode, memoryWorld } from '../src/bench/memory-environment.js'
import { memoryExperimentSchema, memorySchedule, runMemoryExperiment } from '../src/bench/memory-runner.js'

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
  const report = await runMemoryExperiment(plan, {}, new AbortController().signal)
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
})
