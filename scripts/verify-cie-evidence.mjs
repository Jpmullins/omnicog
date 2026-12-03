import assert from 'node:assert/strict'
import { createPublicKey } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { comparisonPlanSchema } from '../build/src/bench/comparison-runner.js'
import { continuingExperimentSchema } from '../build/src/bench/continuing-runner.js'
import {
  compareWithInformedControl, initialControlState, observeEnvironment, stepEnvironment, summarizeTrajectory,
} from '../build/src/bench/continuing-environments.js'
import { assessMemoryAction, createMemoryEpisode, memoryArms, memoryWorld } from '../build/src/bench/memory-environment.js'
import { memoryExperimentSchema, memoryStudySummary } from '../build/src/bench/memory-runner.js'
import { assessMetrology } from '../build/src/bench/metrology.js'
import { probeExperimentSchema } from '../build/src/bench/probe-runner.js'
import { bootstrapMean } from '../build/src/bench/statistics.js'
import { compareVerification } from '../build/src/bench/verification.js'
import { hashJson } from '../build/src/kernel/canonical.js'
import { readJournalLines, replayJournal } from '../build/src/kernel/journal.js'
import { usageKeys, zeroUsage } from '../build/src/kernel/spec.js'
import { verifyOrganizationCertificate } from '../build/src/runtime/org-certificate.js'
import { verifyOrganizationFork } from '../build/src/runtime/org-fork.js'

const source = new URL('../research/experiments/', import.meta.url)
const bytes = path => readFile(new URL(path, source))
const json = async path => JSON.parse((await bytes(path)).toString('utf8'))
const compressed = async path => JSON.parse(gunzipSync(await bytes(path)).toString('utf8'))
const regular = value => JSON.parse(JSON.stringify(value))

const probe = await json('behavioral-metrology/probe-run.json')
const plan0 = probeExperimentSchema.parse(await json('behavioral-metrology/probe-plan.json'))
assert.equal(hashJson(plan0), probe.configHash)
assert.equal(probe.trials.length, probe.expected)
assert.deepEqual(regular(assessMetrology(probe.dataset, plan0)), probe.report)

const comparison = await compressed('paired-verification/comparison-run.json.gz')
const plan123 = comparisonPlanSchema.parse(await json('paired-verification/comparison-plan.json'))
assert.equal(hashJson(plan123), comparison.configHash)
for (const scenario of comparison.reports) {
  assert.deepEqual(regular(compareVerification(scenario.dataset, { ...plan123, maxFalseRejection: 0.05 })), scenario.report)
  for (const trial of scenario.trials) {
    const verified = replayJournal(trial.institution.records, trial.institution.head).state
    assert.equal(verified.decision.verdict, trial.institution.verdict)
    const { head, ...record } = trial.baseline
    assert.equal(hashJson(record), head)
  }
}

const certificate = await json('verified-memory/decision.sample.json')
const publicKey = createPublicKey(await bytes('verified-memory/public.pem'))
assert.equal(verifyOrganizationCertificate(certificate, { key: publicKey, now: certificate.payload.issuedAt }).decision.verdict, 'approved')
const followup = replayJournal(readJournalLines((await bytes('verified-memory/followup.jsonl')).toString('utf8'))).state
assert.equal(followup.memory[0].value, '42')
assert.equal(followup.decision.verdict, 'approved')
let previous = null
for (const { hash, ...event } of await json('verified-memory/memory-audit.json')) {
  assert.equal(event.previous, previous)
  assert.equal(hashJson(event), hash)
  previous = hash
}

const a2aRecords = [...readJournalLines((await bytes('a2a-reproduction/run.jsonl')).toString('utf8'))]
const a2aHead = 'b609dad8f3683d129de409af6bcd74ce7af1de259b8cb1dade0f20befab9777f'
const a2aRun = replayJournal(a2aRecords, a2aHead)
const a2aCalls = a2aRecords.filter(record => record.event.type === 'inference.completed').map(record => record.event)
assert.equal(a2aCalls.length, 3)
assert.ok(a2aCalls.every(call => call.accounting === 'measured' && call.receipt.executor.taskId))
assert.equal(new Set(a2aCalls.map(call => call.receipt.executor.instanceId)).size, 2)
assert.equal(a2aRun.state.decision.reason, 'insufficient-quorum')
assert.equal(a2aRun.state.spent.inputTokens, 1356)
assert.equal(a2aRun.state.spent.outputTokens, 238)

const fork = [...readJournalLines((await bytes('counterfactual-fork/fork.jsonl')).toString('utf8'))]
const forkParent = [...readJournalLines((await bytes('csv-reproduction/clean.jsonl')).toString('utf8'))]
const forkResult = verifyOrganizationFork(forkParent, fork, 'b1aecba9b62a65faec8244e35114ba310b1fd996b362b73a6e67592c087aead0')
assert.equal(forkResult.state.forkedFrom.sequence, 5)
assert.equal(forkResult.state.spent.inferenceCalls, 3)
assert.equal(forkResult.state.decision.verdict, 'approved')

const viability = await compressed('continuing-viability/viability-run.json.gz')
const plan = continuingExperimentSchema.parse(await json('continuing-viability/plan.json'))
assert.equal(hashJson(plan), viability.configHash)
assert.equal(viability.noSureWin.finiteHorizonZeroShockUpperBound, (1 - plan.shockProbability) ** plan.rounds)
const measured = { ...zeroUsage }
function verifyTrajectory(world, trajectory) {
  let state = initialControlState()
  for (const receipt of trajectory.receipts) {
    assert.deepEqual(regular(observeEnvironment(world, state)), receipt.observation)
    for (const call of [...receipt.drafts, receipt.decision]) {
      for (const unit of usageKeys) measured[unit] += call.usage[unit]
    }
    state = stepEnvironment(world, state, receipt.decision.judgment?.action ?? 'hedge')
    assert.deepEqual(state.history.at(-1), receipt.outcome)
  }
  const stats = summarizeTrajectory(state.history)
  const oracle = summarizeTrajectory(compareWithInformedControl(world, stats.rounds).history)
  assert.equal(stats.cumulativeLoss, trajectory.cumulativeLoss)
  assert.equal(stats.cumulativeLoss - oracle.cumulativeLoss, trajectory.regretAgainstInformedControl)
}
for (const report of viability.reports) {
  const world = seed => ({ kind: report.kind, seed, shockProbability: plan.shockProbability, feedbackDelay: plan.feedbackDelay })
  assert.deepEqual(report.calibration.map(item => item.seed), plan.calibrationSeeds)
  for (const item of report.calibration) verifyTrajectory(world(item.seed), item.baseline)
  assert.ok(report.eligible)
  assert.deepEqual(report.holdout.map(item => item.seed), plan.holdoutSeeds)
  for (const item of report.holdout) {
    verifyTrajectory(world(item.seed), item.baseline)
    verifyTrajectory(world(item.seed), item.institution)
  }
  assert.deepEqual(bootstrapMean(report.holdout.map(item => item.institution.cumulativeLoss - item.baseline.cumulativeLoss), {
    seed: plan.analysisSeed, resamples: plan.confidenceResamples,
  }), report.summary.pairedLossDifference)
}
assert.deepEqual(measured, viability.used)

const memory = await compressed('diachronic-memory/memory-run.json.gz')
const memoryPlan = memoryExperimentSchema.parse(await json('diachronic-memory/plan.json'))
assert.equal(hashJson(memoryPlan), memory.configHash)
assert.equal(memory.complete, true)
assert.equal(memory.eligible, true)
assert.equal(memory.budgetBreach, false)
const memoryUsage = { ...zeroUsage }
function measureMemoryCall(call) {
  assert.equal(call.measured, true)
  assert.match(call.requestHash, /^[0-9a-f]{64}$/)
  assert.match(call.responseHash, /^[0-9a-f]{64}$/)
  assert.equal(call.usage.inferenceCalls, 1)
  for (const unit of usageKeys) memoryUsage[unit] += call.usage[unit]
}
assert.deepEqual(memory.calibration.map(episode => episode.seed), memoryPlan.calibrationSeeds)
for (const episode of memory.calibration) {
  assert.equal(episode.decisions.length, 2)
  for (const [index, entry] of episode.decisions.entries()) {
    measureMemoryCall(entry.decision)
    assert.ok(entry.decision.judgment)
    assert.deepEqual(assessMemoryAction(memoryWorld(episode.seed, index + 1), entry.decision.judgment.action), entry.score)
  }
}
const earlyAccuracy = [0, 1].map(index => memory.calibration.filter(episode => episode.decisions[index].score.correct).length / memory.calibration.length)
assert.deepEqual(earlyAccuracy, memory.earlyAccuracy)
assert.ok(earlyAccuracy.every(value => value <= memoryPlan.earlyAccuracyCeiling))
assert.deepEqual(memory.holdout.map(episode => episode.seed), memoryPlan.holdoutSeeds)
for (const episode of memory.holdout) {
  const environment = createMemoryEpisode(episode.seed)
  try {
    assert.equal(episode.cycles.length, memoryPlan.cycles)
    for (const [index, cycle] of episode.cycles.entries()) {
      const context = environment.next(index + 1)
      assert.deepEqual(regular(context), cycle.context)
      for (const arm of memoryArms) {
        const { drafts, decision, score } = cycle.arms[arm]
        assert.equal(drafts.length, 2)
        for (const call of [...drafts, decision]) measureMemoryCall(call)
        assert.deepEqual(assessMemoryAction(context.world, decision.judgment?.action ?? 'defer'), score)
      }
    }
    const { proofs, audit } = environment.records()
    assert.deepEqual(regular(proofs), episode.proofs)
    assert.deepEqual(regular(audit), episode.audit)
    for (const claim of episode.proofs) assert.equal(replayJournal(claim.records, claim.expectedHead).state.decision.verdict, 'approved')
  } finally { environment.close() }
}
assert.deepEqual(memoryStudySummary(memory.holdout, memoryPlan), memory.summary)
assert.deepEqual(memoryUsage, memory.used)
console.log(JSON.stringify({ metrologyTrials: probe.usable, verificationPairs: comparison.reports.reduce((sum, item) => sum + item.trials.length, 0),
  signedDecisions: 1, a2aCalls: a2aCalls.length, continuingEnvironments: viability.acceptedEnvironments, continuingCalls: measured.inferenceCalls,
  memoryEpisodes: memory.holdout.length, memoryCalls: memoryUsage.inferenceCalls }))
