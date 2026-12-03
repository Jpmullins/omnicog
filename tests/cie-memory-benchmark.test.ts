import assert from 'node:assert/strict'
import test from 'node:test'
import { assessMemoryAction, createMemoryEpisode, memoryWorld } from '../src/bench/memory-environment.js'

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
