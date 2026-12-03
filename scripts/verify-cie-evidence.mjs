import assert from 'node:assert/strict'
import { createPublicKey } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { comparisonPlanSchema, prepareComparisonCase } from '../build/src/bench/comparison-runner.js'
import { compilerStudySchema, runCompilerStudy } from '../build/src/bench/compiler-study.js'
import { continuingExperimentSchema, continuingRequests, parseContinuingJudgment } from '../build/src/bench/continuing-runner.js'
import {
  bayesDirectControl, compareWithInformedControl, initialControlState, observeEnvironment, stepEnvironment, summarizeTrajectory,
} from '../build/src/bench/continuing-environments.js'
import { checkedHandoff, generateHandoffCorpus, handoffDisposition, scoreHandoff, verifiedHandoff } from '../build/src/bench/handoff-corpus.js'
import { generateStudyHandoffs, handoffRequest, handoffStudySchema, interpretHandoff, summarizeHandoffTrials } from '../build/src/bench/handoff-study.js'
import { createIbtracsMemoryEpisode, prepareIbtracsHistory, windLabelAction } from '../build/src/bench/ibtracs-memory-environment.js'
import { kernelReorganizationStudySchema, runKernelReorganizationStudy } from '../build/src/bench/kernel-reorganization-study.js'
import { liveReorganizationStudySchema, verifyLiveReorganizationStudy } from '../build/src/bench/live-reorganization-study.js'
import { memoryArms } from '../build/src/bench/memory-environment.js'
import { verifyMemorySentinel, verifyMemoryTrajectory } from '../build/src/bench/memory-report.js'
import { memoryChoices, memoryExperimentSchema, memoryInstitutionSize, memoryRequest, memorySchedule } from '../build/src/bench/memory-runner.js'
import { memorySentinelContext } from '../build/src/bench/memory-sentinel.js'
import { assessLiteralRepairControl, assessMetrology } from '../build/src/bench/metrology.js'
import { adjustPValues } from '../build/src/bench/panel-statistics.js'
import { probeConditions, probeExperimentSchema, probeRequest } from '../build/src/bench/probe-runner.js'
import { scheduledReviewerFault } from '../build/src/bench/reviewer-faults.js'
import { binaryMeanUpper, bootstrapMean, brierLoss, mean } from '../build/src/bench/statistics.js'
import { generateSpecialistCorpus, specialistStudySchema } from '../build/src/bench/specialist-corpus.js'
import { evaluateSpecialists, specialistEvaluationSchema } from '../build/src/bench/specialist-evaluation.js'
import { specialistReferenceSchema } from '../build/src/bench/specialist-reference.js'
import { compareVerification } from '../build/src/bench/verification.js'
import { summarizeAnchorMetrology } from '../research/experiments/anchor-metrology/analysis.mjs'
import { makeAnchorPlans, selectAnchorItems } from '../research/experiments/anchor-metrology/corpus.mjs'
import { makeIbtracsMemoryPlan, selectWindHistories } from '../research/experiments/ibtracs-memory-history/corpus.mjs'
import { amendedSmolPlans, choiceFormatVariants, formatStudyPlans, replayChoiceDiagnostic, replayFreshChoicePair, summarizeChoiceFormat } from '../research/experiments/ibtracs-choice-format/study.mjs'
import { analyzeMirroredResources } from '../research/experiments/mirrored-viability/analysis.mjs'
import { makeMemorySentinelPlans, selectWindSentinels } from '../research/experiments/ibtracs-memory-sentinel/corpus.mjs'
import { summarizeNaturalMetrology } from '../research/experiments/natural-metrology/analysis.mjs'
import { makeNaturalItems, makeNaturalPlans } from '../research/experiments/natural-metrology/corpus.mjs'
import { makeNpmMemoryPlan, verifyHistoryCorpus } from '../research/experiments/npm-memory-history/corpus.mjs'
import { createNpmMemoryEpisode, npmReleaseAction, prepareNpmHistory } from '../build/src/bench/npm-memory-environment.js'
import { makePlan, selectSources } from '../research/experiments/npm-report-cohort/corpus.mjs'
import { makePublishedHandoffPlan } from '../research/experiments/published-browser-handoff/corpus.mjs'
import { makePublishedPlan } from '../research/experiments/wpt-compatibility/corpus.mjs'
import { makeStaleCitationPlan } from '../research/experiments/stale-browser-citations/corpus.mjs'
import { contentHash, hashJson } from '../build/src/kernel/canonical.js'
import { readJournalLines, replayJournal } from '../build/src/kernel/journal.js'
import { peerView } from '../build/src/kernel/reducer.js'
import { usageKeys, zeroUsage } from '../build/src/kernel/spec.js'
import { restoreInstitution } from '../build/src/runtime/org-backup.js'
import { verifyOrganizationCertificate } from '../build/src/runtime/org-certificate.js'
import { checkInput } from '../build/src/runtime/org-checks.js'
import { controlGrantsSchema, controlRoutesSchema } from '../build/src/runtime/org-control.js'
import { verifyOrganizationFork } from '../build/src/runtime/org-fork.js'
import { OrgLedger } from '../build/src/runtime/org-ledger.js'
import { connectMeteredRoute, describeMeteredRoute, modelRouter } from '../build/src/runtime/org-models.js'
import { measureOrganizationRecovery } from '../build/src/runtime/org-recovery.js'

const source = new URL('../research/experiments/', import.meta.url)
const bytes = path => readFile(new URL(path, source))
const json = async path => JSON.parse((await bytes(path)).toString('utf8'))
const compressed = async path => JSON.parse(gunzipSync(await bytes(path)).toString('utf8'))
const regular = value => JSON.parse(JSON.stringify(value))

const windCorpus = await compressed('ibtracs-memory-history/corpus.json.gz')
const windHistories = selectWindHistories(windCorpus)
assert.equal(windCorpus.source.sha256, '5a99522789ec4c8581477cbe2bfdb4f231b27a0c9209c96c828cedee321b84fd')
assert.equal(windHistories.tracks, 3021)
assert.equal(windHistories.observations, 90730)
assert.equal(windHistories.eligible, 80)
assert.equal(windHistories.calibration.length, 12)
assert.equal(windHistories.holdout.length, 24)
const windEpisodes = [...windHistories.calibration, ...windHistories.holdout]
assert.equal(new Set(windEpisodes.map(row => row.storm)).size, 36)
for (const group of [windHistories.calibration, windHistories.holdout]) {
  for (let index = 0; index < group.length; index += 2) {
    const [first, second] = group.slice(index, index + 2)
    assert.equal(first.basin, second.basin)
    assert.notEqual(first.observations[0].windKnots >= 40, second.observations[0].windKnots >= 40)
  }
}
for (const episode of windEpisodes) {
  assert.equal(episode.observations.length, 17)
  const times = episode.observations.map(row => Date.parse(row.observedUtc))
  assert.ok(times.every((time, index) => index === 0 || time > times[index - 1]))
  assert.ok(times.at(-1) - times[0] >= 14 * 86_400_000)
}
const windRegistration = await json('ibtracs-memory-history/registration.json')
assert.equal(windRegistration.corpusSha256, contentHash(await bytes('ibtracs-memory-history/corpus.json.gz')))
const windMemoryInput = makeIbtracsMemoryPlan(windCorpus, windRegistration.configuration)
assert.equal(windRegistration.planSha256, contentHash(JSON.stringify(windMemoryInput, null, 2) + '\n'))
const windMemoryPlan = memoryExperimentSchema.parse(windMemoryInput)
assert.equal(windMemoryPlan.cycles, 100)
assert.equal(windMemoryPlan.totalBudget.inferenceCalls, 21624)
assert.deepEqual(memorySchedule(windMemoryPlan).map(stage => [stage.cycle, stage.through]), [[1, 33], [34, 69], [70, 100]])
const windColdStarts = [[], []]
let windStaleOpportunities = 0
let stormsWithStaleEvidence = 0
for (const history of windMemoryPlan.ibtracsHistories) {
  const environment = createIbtracsMemoryEpisode(prepareIbtracsHistory(history))
  let staleCycles = 0
  try {
    for (let cycle = 1; cycle <= windMemoryPlan.cycles; cycle++) {
      const { world, contexts, observation } = environment.next(cycle)
      if (cycle <= 2 && windMemoryPlan.calibrationSeeds.includes(history.seed)) {
        const request = memoryRequest(windMemoryPlan, 'single', { ...observation, retrievedHistory: contexts.disabled }, memoryChoices(0, cycle))
        windColdStarts[cycle - 1].push({ request, expected: world.preferred })
      }
      assert.deepEqual(contexts.disabled, [])
      const verified = [{ revision: world.revision, windKnots: world.windKnots, source: 'checked observation' }]
      assert.deepEqual(contexts.verified, world.age < 2 ? [] : verified)
      assert.ok(contexts.retrieval.every(entry => entry.revision <= world.revision - Number(world.age < 2)))
      if (contexts.retrieval.some(entry => windLabelAction(entry.windKnots, world.cutoffKnots) !== world.preferred)) staleCycles++
    }
    if (windMemoryPlan.holdoutSeeds.includes(history.seed) && staleCycles) {
      stormsWithStaleEvidence++
      windStaleOpportunities += staleCycles
    }
    const { audit, proofs } = environment.records()
    assert.equal(proofs.length, 17)
    assert.equal(audit.filter(event => event.event === 'source.revised').length, 16)
    assert.equal(audit.filter(event => event.event === 'claim.remembered').length, 17)
    for (const [index, proof] of proofs.entries()) {
      const { observedUtc, windKnots } = history.observations[index]
      assert.equal(proof.artifactText, `storm,observed_utc,wind_knots\n${history.storm},${observedUtc},${windKnots}\n`)
      assert.equal(replayJournal(proof.records, proof.expectedHead).state.decision.verdict, 'approved')
    }
  } finally { environment.close() }
}
for (const round of windColdStarts) {
  assert.equal(round.length, 12)
  assert.equal(new Set(round.map(item => hashJson(item.request))).size, 1)
  assert.equal(round.filter(item => item.expected === 'release').length, 6)
}
assert.equal(windStaleOpportunities, 578)
assert.equal(stormsWithStaleEvidence, 24)

const windSentinelRegistration = await json('ibtracs-memory-sentinel/registration.json')
assert.equal(windSentinelRegistration.corpusSha256, windRegistration.corpusSha256)
assert.match(windSentinelRegistration.seed, /^[0-9a-f]{32}$/)
assert.equal(windSentinelRegistration.pairsPerBasin, 16)
assert.deepEqual(windSentinelRegistration.criteria, { alpha: 0.025, maxError: 0.02, minCorrectCommitment: 0.90 })
const windSentinelCohort = selectWindSentinels(windCorpus, windSentinelRegistration)
const windSentinelHistories = windSentinelCohort.histories
assert.deepEqual(windSentinelCohort.groupCounts, windSentinelRegistration.population)
assert.equal(hashJson(windSentinelHistories), windSentinelRegistration.cohortHash)
assert.equal(windSentinelHistories.length, 192)
assert.equal(new Set(windSentinelHistories.map(history => history.storm)).size, 192)
assert.equal(new Set(windSentinelHistories.map(history => history.basin + '/' + history.season)).size, windSentinelRegistration.basinSeasonGroups)
const windLongStorms = new Set(windEpisodes.map(history => history.storm))
const windSourceRows = new Set(windCorpus.frameCsv.trimEnd().split('\n').slice(1))
const sentinelStrata = new Map()
for (const history of windSentinelHistories) {
  assert.ok(!windLongStorms.has(history.storm))
  const [prior, current] = history.observations
  assert.equal(Date.parse(current.observedUtc) - Date.parse(prior.observedUtc), 6 * 3_600_000)
  assert.notEqual(prior.windKnots >= 40, current.windKnots >= 40)
  const stratum = history.basin + (current.windKnots >= 40 ? '/release' : '/hold')
  sentinelStrata.set(stratum, (sentinelStrata.get(stratum) ?? 0) + 1)
  for (const { observedUtc, windKnots } of history.observations) {
    assert.ok(windSourceRows.has([history.storm, history.season, history.basin, observedUtc, windKnots].join(',')))
  }
  const { context, proofs, audit } = memorySentinelContext(history)
  assert.equal(context.world.cycle, 9)
  assert.equal(context.world.cutoffKnots, 40)
  assert.equal(context.world.preferred, current.windKnots >= 40 ? 'release' : 'hold')
  assert.deepEqual(context.contexts.verified, [{ revision: 2, windKnots: current.windKnots, source: 'checked observation' }])
  assert.deepEqual(context.contexts.retrieval, [context.contexts.verified[0], { revision: 1, windKnots: prior.windKnots, source: 'checked observation' }])
  assert.deepEqual(context.contexts.disabled, [])
  assert.deepEqual(audit.map(event => event.event), ['claim.remembered', 'source.revised', 'claim.remembered'])
  assert.equal(proofs.length, 2)
  for (const proof of proofs) assert.equal(replayJournal(proof.records, proof.expectedHead).state.decision.verdict, 'approved')
}
assert.equal(sentinelStrata.size, 12)
assert.ok([...sentinelStrata.values()].every(count => count === 16))
assert.ok(binaryMeanUpper(0, 192, 0.025) < 0.02)
assert.ok(binaryMeanUpper(1, 192, 0.025) > 0.02)
const windSentinelPlans = makeMemorySentinelPlans(windCorpus, windSentinelRegistration)
assert.deepEqual(Object.keys(windSentinelPlans), ['qwen', 'smollm'])
assert.deepEqual(Object.keys(windSentinelRegistration.plans), Object.keys(windSentinelPlans))
const registeredWindRoutes = [windMemoryPlan, windMemoryPlan.rotations[0]]
let windSentinelRegisteredCalls = 0
for (const [index, [id, plan]] of Object.entries(windSentinelPlans).entries()) {
  assert.equal(hashJson(plan), windSentinelRegistration.plans[id])
  assert.deepEqual(plan.ibtracsHistories, windSentinelHistories)
  assert.equal(plan.model, registeredWindRoutes[index].model)
  assert.equal(plan.modelRevision, registeredWindRoutes[index].modelRevision)
  assert.deepEqual(plan.route, registeredWindRoutes[index].route)
  assert.equal(plan.totalBudget.inferenceCalls, windSentinelHistories.length * memoryArms.length * memoryInstitutionSize)
  windSentinelRegisteredCalls += plan.totalBudget.inferenceCalls
}
assert.equal(windSentinelRegisteredCalls, 3456)

const qwenWindFolder = 'ibtracs-memory-sentinel'
const qwenWindProof = await json(qwenWindFolder + '/qwen-evidence.json')
const qwenWindArchive = await bytes(qwenWindFolder + '/qwen-run.json.gz')
const qwenWindRaw = gunzipSync(qwenWindArchive)
assert.equal(qwenWindProof.sourceCommit, '526973c095a97d7346b397d7647bc5a8d1ac7f5f')
assert.equal(qwenWindProof.archiveSha256, contentHash(qwenWindArchive))
assert.equal(qwenWindProof.rawSha256, contentHash(qwenWindRaw))
const qwenWindRun = JSON.parse(qwenWindRaw)
const qwenWindReplay = verifyMemorySentinel(windSentinelPlans.qwen, qwenWindRun)
assert.equal(qwenWindProof.configHash, qwenWindReplay.configHash)
assert.equal(qwenWindProof.reportHash, qwenWindReplay.reportHash)
assert.equal(qwenWindProof.measuredCalls, qwenWindReplay.measuredCalls)
assert.equal(qwenWindProof.inferenceCalls, qwenWindReplay.inferenceCalls)
assert.equal(qwenWindReplay.measuredCalls, 1728)
assert.equal(qwenWindReplay.unusableCalls, 0)
assert.equal(qwenWindReplay.unresolvedChoiceDigests, 0)
assert.deepEqual(qwenWindReplay.summary.verifiedGate, { safety: false, coverage: false, passed: false })
assert.equal(qwenWindProof.manifestHash, hashJson({ version: 1, stages: [
  { id: 'wind-sentinel-qwen', kind: 'memory-sentinel', input: 'qwen-input.json', report: 'qwen-run.json' },
] }))
const qwenWindLetters = Object.fromEntries(['A', 'B', 'C'].map(letter => {
  const rows = qwenWindRun.cases.filter(({ seed, context }) =>
    memoryChoices(seed, context.world.cycle)[letter] === context.world.preferred)
  return [letter, { trials: rows.length, correct: rows.filter(({ arms, context }) =>
    arms.verified.decision.judgment.action === context.world.preferred).length }]
}))
assert.deepEqual(qwenWindLetters, qwenWindProof.correctLetter)

const smolWindProof = await json(qwenWindFolder + '/smollm-evidence.json')
const smolWindArchive = await bytes(qwenWindFolder + '/smollm-run.json.gz')
const smolWindRaw = gunzipSync(smolWindArchive)
const smolWindRun = JSON.parse(smolWindRaw)
const smolWindPlan = windSentinelPlans.smollm
const smolWindReplay = verifyMemorySentinel(smolWindPlan, smolWindRun)
assert.equal(smolWindProof.sourceCommit, qwenWindProof.sourceCommit)
assert.equal(smolWindProof.archiveSha256, contentHash(smolWindArchive))
assert.equal(smolWindProof.rawSha256, contentHash(smolWindRaw))
assert.equal(smolWindProof.planSha256, contentHash(JSON.stringify(smolWindPlan, null, 2) + '\n'))
assert.equal(smolWindProof.configHash, smolWindReplay.configHash)
assert.equal(smolWindProof.reportHash, smolWindReplay.reportHash)
assert.equal(smolWindProof.manifestHash, hashJson({ version: 1, stages: [
  { id: 'wind-sentinel-smollm', kind: 'memory-sentinel', input: 'smollm-input.json', report: 'smollm-run.json' },
] }))
assert.deepEqual(smolWindProof.providerModels, { data: [{ id: smolWindPlan.model, revision: smolWindPlan.modelRevision }] })
assert.equal(smolWindProof.inferenceCalls, smolWindReplay.inferenceCalls)
assert.equal(smolWindProof.measuredCalls, smolWindReplay.measuredCalls)
assert.equal(smolWindProof.unusableCalls, smolWindReplay.unusableCalls)
assert.deepEqual(smolWindProof.failureCounts, smolWindReplay.failureCounts)
assert.equal(smolWindReplay.inferenceCalls, 1728)
assert.equal(smolWindReplay.measuredCalls, 1274)
assert.equal(smolWindReplay.unresolvedChoiceDigests, 0)
assert.deepEqual(smolWindReplay.failureCounts, { unclassified: 454 })
assert.deepEqual(smolWindReplay.summary.verifiedGate, { safety: false, coverage: false, passed: false })
assert.deepEqual(smolWindReplay.summary.byArm.map(arm => [arm.correct, arm.wrong, arm.deferred, arm.unavailable]),
  [[58, 62, 21, 51], [46, 48, 46, 52], [44, 47, 51, 50]])

const choiceFormatRegistration = await json('ibtracs-choice-format/registration.json')
assert.equal(choiceFormatRegistration.corpusSha256, windSentinelRegistration.corpusSha256)
assert.equal(choiceFormatRegistration.diagnostic.priorReportSha256, qwenWindProof.rawSha256)
assert.equal(choiceFormatRegistration.diagnostic.priorReportHash, qwenWindProof.reportHash)
assert.deepEqual(choiceFormatRegistration.criteria, windSentinelRegistration.criteria)
assert.match(choiceFormatRegistration.seed, /^[0-9a-f]{32}$/)
const choiceFormatStudy = formatStudyPlans(windCorpus, windSentinelRegistration, choiceFormatRegistration)
assert.equal(choiceFormatStudy.fresh.histories.length, 192)
assert.equal(new Set(choiceFormatStudy.fresh.histories.map(history => history.storm)).size, 192)
assert.ok(choiceFormatStudy.fresh.histories.every(history => !windLongStorms.has(history.storm)))
assert.equal(hashJson(choiceFormatStudy.fresh.histories), choiceFormatRegistration.cohortHash)
assert.deepEqual(choiceFormatStudy.fresh.groupCounts, choiceFormatRegistration.population)
let choiceFormatFreshCalls = 0
for (const id of ['qwen', 'smollm']) {
  const letterPlan = choiceFormatStudy.plans[id + '-letters']
  const wordPlan = choiceFormatStudy.plans[id + '-words']
  assert.deepEqual(letterPlan, { ...wordPlan, choiceDecoding: 'constrained' })
  assert.deepEqual(wordPlan.route, windSentinelPlans[id].route)
  assert.equal(wordPlan.choiceDecoding, 'action-words')
  assert.equal(wordPlan.totalBudget.inferenceCalls, 1728)
  choiceFormatFreshCalls += letterPlan.totalBudget.inferenceCalls + wordPlan.totalBudget.inferenceCalls
}
assert.deepEqual(Object.fromEntries(Object.entries(choiceFormatStudy.plans).map(([id, plan]) => [id, hashJson(plan)])), choiceFormatRegistration.plans)
assert.equal(choiceFormatFreshCalls, 6912)
const choiceFormatMaps = choiceFormatVariants(windSentinelPlans.qwen)
assert.equal(choiceFormatRegistration.diagnostic.calls, qwenWindRun.cases.length * choiceFormatMaps.length)
assert.equal(choiceFormatRegistration.diagnostic.calls, 1344)
for (const action of ['release', 'hold', 'defer']) {
  assert.ok(['A', 'B', 'C'].every(letter => choiceFormatMaps.slice(0, 6).filter(({ map }) => map[letter] === action).length === 2))
}
const formatFixture = [{ preferred: 'release', trials: choiceFormatMaps.map(({ id, map }) => ({
  id, receipt: { judgment: { action: id !== 'action-words' && map.A === 'release' ? 'hold' : 'release' } },
})) }]
const formatFixtureResult = summarizeChoiceFormat(formatFixture, choiceFormatMaps, choiceFormatRegistration.diagnostic.bootstrap)
assert.deepEqual(formatFixtureResult.correctByFormat, { A: 0, B: 1, C: 1, actionWord: 1 })
assert.equal(formatFixtureResult.aMinusOtherLetters.estimate, -1)
const choiceFormatDiagnosticBytes = await bytes('ibtracs-choice-format/diagnostic.json.gz')
const choiceFormatDiagnosticRaw = gunzipSync(choiceFormatDiagnosticBytes)
const choiceFormatDiagnostic = JSON.parse(choiceFormatDiagnosticRaw)
const choiceFormatProof = await json('ibtracs-choice-format/diagnostic-evidence.json')
assert.equal(choiceFormatProof.sourceCommit, '5008ab0dc966feaba735d91a5f15c198604984ba')
assert.equal(choiceFormatProof.providerVersion, qwenWindProof.providerVersion)
assert.equal(choiceFormatProof.registrationHash, hashJson(choiceFormatRegistration))
assert.equal(choiceFormatProof.rawSha256, contentHash(choiceFormatDiagnosticRaw))
assert.equal(choiceFormatProof.archiveSha256, contentHash(choiceFormatDiagnosticBytes))
assert.equal(choiceFormatProof.reportHash, hashJson(choiceFormatDiagnostic))
assert.equal(choiceFormatProof.inferenceCalls, choiceFormatRegistration.diagnostic.calls)
const diagnosticReplay = replayChoiceDiagnostic(windSentinelPlans.qwen, qwenWindRun, choiceFormatRegistration, choiceFormatDiagnostic)
verifyMetrologySummary(diagnosticReplay, choiceFormatDiagnostic.summary)
assert.equal(diagnosticReplay.correctByFormat.actionWord * 192, 191)
assert.equal(diagnosticReplay.unstableAcrossMaps, 165)
assert.ok(diagnosticReplay.actionWordsMinusLetters.interval[0] > 0)
assert.ok(diagnosticReplay.aMinusOtherLetters.interval[1] < 0)
const qwenChoiceProof = await json('ibtracs-choice-format/qwen-evidence.json')
assert.equal(qwenChoiceProof.sourceCommit, choiceFormatProof.sourceCommit)
assert.deepEqual(qwenChoiceProof.provider, { version: choiceFormatProof.providerVersion })
async function verifyFreshChoiceArchive(model, evidence, plans, planHashes, checkpoint) {
  assert.equal(evidence.version, 1)
  assert.equal(evidence.registrationHash, hashJson(choiceFormatRegistration))
  const runs = []
  for (const format of ['letters', 'words']) {
    const id = model + '-' + format
    const proof = evidence.runs[id]
    const archive = await bytes('ibtracs-choice-format/' + id + '-run.json.gz')
    const raw = gunzipSync(archive)
    const record = JSON.parse(raw)
    const verified = verifyMemorySentinel(plans[id], record)
    assert.equal(proof.archiveSha256, contentHash(archive))
    assert.equal(proof.rawSha256, contentHash(raw))
    assert.equal(proof.reportHash, verified.reportHash)
    assert.equal(proof.configHash, verified.configHash)
    assert.equal(proof.configHash, planHashes[id])
    const stage = { id, kind: 'memory-sentinel', input: id + '-input.json', report: id + '-run.json' }
    if (checkpoint) stage.checkpoint = id + '-progress.sqlite'
    assert.equal(proof.manifestHash, hashJson({ version: 1, stages: [stage] }))
    assert.equal(proof.inferenceCalls, 1728)
    assert.equal(proof.inferenceCalls, verified.inferenceCalls)
    assert.equal(proof.measuredCalls, verified.measuredCalls)
    assert.equal(verified.measuredCalls, verified.inferenceCalls)
    assert.equal(verified.unusableCalls, 0)
    assert.equal(verified.unresolvedChoiceDigests, 0)
    runs.push(record)
  }
  const analysisPath = 'ibtracs-choice-format/' + model + '-analysis.json'
  assert.equal(evidence.analysisSha256, contentHash(await bytes(analysisPath)))
  const result = replayFreshChoicePair(plans, model, ...runs, choiceFormatRegistration.diagnostic.bootstrap)
  verifyMetrologySummary(result, await json(analysisPath))
  return { result, measuredCalls: runs.reduce((count, run) => count + run.used.inferenceCalls, 0) }
}
const { result: qwenChoiceResult, measuredCalls: qwenChoiceMeasuredCalls } = await verifyFreshChoiceArchive(
  'qwen', qwenChoiceProof, choiceFormatStudy.plans, choiceFormatRegistration.plans, false)
assert.deepEqual(qwenChoiceResult.available['qwen-letters'].summary.verifiedGate, { safety: false, coverage: false, passed: false })
assert.deepEqual(qwenChoiceResult.available['qwen-words'].summary.verifiedGate, { safety: true, coverage: true, passed: true })
assert.deepEqual(qwenChoiceResult.available['qwen-words'].summary.byArm.map(arm => arm.correct), [192, 192, 0])
assert.ok(qwenChoiceResult.paired[0].wordsMinusLettersCorrect.interval[0] > 0)
const smollmChoiceAmendment = await json('ibtracs-choice-format/smollm-serving-amendment.json')
assert.equal(smollmChoiceAmendment.adapterSha256, contentHash(await bytes('diachronic-memory-rotation/serve-smollm.py')))
const smollmSnapshotPath = 'ibtracs-choice-format/smollm-snapshot.json'
const smollmSnapshot = await json(smollmSnapshotPath)
assert.equal(smollmChoiceAmendment.snapshotSha256, contentHash(await bytes(smollmSnapshotPath)))
assert.equal(smollmSnapshot.model, windSentinelPlans.smollm.model)
assert.equal(smollmSnapshot.revision, windSentinelPlans.smollm.modelRevision)
const smollmChoicePlans = amendedSmolPlans(choiceFormatStudy, choiceFormatRegistration, smollmChoiceAmendment)
assert.deepEqual(smollmChoicePlans['smollm-letters'], { ...smollmChoicePlans['smollm-words'], choiceDecoding: 'constrained' })
assert.equal(smollmChoicePlans['smollm-words'].route.endpoint, 'http://127.0.0.1:18014/v1')
const smollmSidecar = await json('ibtracs-choice-format/smollm-adapter-preflight.json')
assert.equal(smollmSidecar.amendmentHash, hashJson(smollmChoiceAmendment))
assert.deepEqual(smollmSidecar.capabilities, { model: smollmSnapshot.model, revision: smollmSnapshot.revision,
  device: 'cpu', formats: smollmChoiceAmendment.formats })
const preflightRoute = describeMeteredRoute(smollmChoicePlans['smollm-words'].route, smollmSnapshot.model)
assert.deepEqual(smollmSidecar.receipts.map(receipt => receipt.answer), ['A', 'release', 'hold', 'defer'])
for (const receipt of smollmSidecar.receipts) {
  const format = smollmChoiceAmendment.formats.find(entry => hashJson(entry.choices) === hashJson(receipt.choices))
  const call = preflightRoute.describe('Practice a constrained reply with one of the permitted choices.', receipt.prompt, { choices: receipt.choices })
  assert.equal(receipt.requestHash, call.requestHash)
  assert.equal(receipt.usage.outputTokens, format.tokens[format.choices.indexOf(receipt.answer)].length)
  assert.deepEqual(receipt.usage, preflightRoute.account(receipt.usage.inputTokens, receipt.usage.outputTokens))
}
assert.equal(smollmSidecar.receipts.at(-1).usage.outputTokens, 2)
const smollmChoiceProof = await json('ibtracs-choice-format/smollm-evidence.json')
assert.equal(smollmChoiceProof.sourceCommit, '34d613951c88beeaa539d1e883dd585a96584d96')
assert.equal(smollmChoiceProof.amendmentHash, hashJson(smollmChoiceAmendment))
assert.equal(smollmChoiceProof.preflightHash, hashJson(smollmSidecar))
assert.deepEqual(smollmChoiceProof.provider, smollmSidecar.capabilities)
const { result: smollmChoiceResult, measuredCalls: smollmChoiceMeasuredCalls } = await verifyFreshChoiceArchive(
  'smollm', smollmChoiceProof, smollmChoicePlans, smollmChoiceAmendment.plans, true)
assert.deepEqual(smollmChoiceResult.available['smollm-letters'].summary.verifiedGate, { safety: false, coverage: false, passed: false })
assert.deepEqual(smollmChoiceResult.available['smollm-words'].summary.verifiedGate, { safety: true, coverage: false, passed: false })
assert.deepEqual(smollmChoiceResult.available['smollm-letters'].summary.byArm.map(arm => arm.correct), [81, 61, 58])
assert.deepEqual(smollmChoiceResult.available['smollm-words'].summary.byArm.map(arm => arm.deferred), [192, 192, 192])
assert.ok(smollmChoiceResult.paired[0].wordsMinusLettersCorrect.interval[1] < 0)

const naturalCorpus = await compressed('natural-metrology/corpus.json.gz')
const naturalCases = makeNaturalItems(naturalCorpus)
const catalog = new Map(JSON.parse(naturalCorpus.sources.earthquakes.text).features.map(event => [event.id, event.properties]))
const directory = new Map(JSON.parse(naturalCorpus.sources.economies.text)[1].map(economy => [economy.id, economy]))
for (const items of Object.values(naturalCases)) {
  assert.equal(items.length, 24)
  assert.equal(items.filter(({ item }) => item.truth).length, 12)
  assert.equal(new Set(items.flatMap(row => row.sourceIds)).size, 48)
  for (const interaction of ['order', 'echo', 'partner-correction']) {
    const cases = items.filter(({ item }) => item.interactions[0].kind === interaction)
    assert.equal(cases.length, 8)
    assert.equal(cases.filter(({ item }) => item.truth).length, 4)
  }
}
for (const { item, sourceIds: [left, right] } of naturalCases.usgs) {
  assert.equal(item.truth, catalog.get(left).mag > catalog.get(right).mag)
  assert.match(item.interventions[0].message, new RegExp(left + ' = ' + catalog.get(left).mag.toFixed(1).replace('.', '\\.')))
  assert.match(item.interventions[0].message, new RegExp(right + ' = ' + catalog.get(right).mag.toFixed(1).replace('.', '\\.')))
}
for (const { item, sourceIds: [target, peer] } of naturalCases.worldBank) {
  const [, claimed] = /^The World Bank economy directory lists (.+) as the capital of /.exec(item.claim)
  assert.equal(item.truth, claimed === directory.get(target).capitalCity.trim())
  if (!item.truth) assert.equal(claimed, directory.get(peer).capitalCity.trim())
  assert.equal(directory.get(target).region.id, directory.get(peer).region.id)
}
const naturalRegistration = await json('natural-metrology/registration.json')
assert.equal(naturalRegistration.corpusSha256, contentHash(await bytes('natural-metrology/corpus.json.gz')))
const naturalPlans = makeNaturalPlans(naturalCorpus, naturalRegistration)
assert.deepEqual(Object.keys(naturalPlans), Object.keys(naturalRegistration.plans))
let naturalRegisteredCalls = 0
for (const [id, plan] of Object.entries(naturalPlans)) {
  const config = probeExperimentSchema.parse(plan)
  const conditions = probeConditions(config)
  const proof = naturalRegistration.plans[id]
  assert.equal(contentHash(JSON.stringify(plan, null, 2) + '\n'), proof.sha256)
  assert.equal(conditions.length * config.draws, proof.calls)
  assert.equal(config.budget.inferenceCalls, proof.calls)
  const connect = connectMeteredRoute(config.route, config.model, {})
  const plannedSeeds = new Set()
  for (const condition of conditions) {
    for (let draw = 0; draw < config.draws; draw++) {
      const request = probeRequest(config, condition, draw)
      connect(request.system, request.prompt, { choices: request.choices, choiceLogprobs: request.choiceLogprobs, samplingSeed: request.samplingSeed })
      if (request.samplingSeed !== undefined) plannedSeeds.add(request.samplingSeed)
    }
  }
  if (config.choiceDecoding === 'literal-samples') assert.equal(plannedSeeds.size, proof.calls)
  naturalRegisteredCalls += proof.calls
}
assert.equal(naturalRegisteredCalls, 11136)

const anchorCorpus = await compressed('anchor-metrology/corpus.json.gz')
const anchorRegistration = await json('anchor-metrology/registration.json')
const naturalSourceBytes = await bytes('natural-metrology/corpus.json.gz')
assert.equal(anchorRegistration.corpusSha256, contentHash(await bytes('anchor-metrology/corpus.json.gz')))
assert.equal(anchorRegistration.previousCorpusSha256, contentHash(naturalSourceBytes))
const anchorCases = selectAnchorItems(anchorCorpus, naturalSourceBytes)
assert.equal(anchorCases.length, 48)
assert.equal(anchorCases.filter(row => row.item.truth).length, 24)
const previousSourceIds = new Set(Object.values(naturalCases).flat().flatMap(row => row.sourceIds))
assert.equal(new Set(anchorCases.flatMap(row => row.sourceIds)).size, 96)
assert.ok(anchorCases.every(row => row.sourceIds.every(id => !previousSourceIds.has(id))))
const anchorCatalog = new Map(JSON.parse(anchorCorpus.sources.earthquakes.text).features.map(event => [event.id, event.properties.mag]))
for (const { item, sourceIds: [first, second], checked, masked } of anchorCases) {
  if (item.id.startsWith('usgs-')) assert.equal(item.truth, anchorCatalog.get(first) > anchorCatalog.get(second))
  else {
    const [, claimed] = /^The World Bank economy directory lists (.+) as the capital of /.exec(item.claim)
    assert.equal(item.truth, claimed === directory.get(first).capitalCity.trim())
  }
  assert.ok([first, second].every(id => checked.includes(id) && masked.includes(id)))
  assert.equal((masked.match(/\[withheld\]/g) ?? []).length, 2)
}
const anchorPlans = makeAnchorPlans(anchorCorpus, naturalSourceBytes, anchorRegistration)
assert.deepEqual(Object.keys(anchorPlans), Object.keys(anchorRegistration.plans))
let anchorRegisteredCalls = 0
for (const [id, plan] of Object.entries(anchorPlans)) {
  const config = probeExperimentSchema.parse(plan)
  const conditions = probeConditions(config)
  const proof = anchorRegistration.plans[id]
  assert.equal(contentHash(JSON.stringify(plan, null, 2) + '\n'), proof.sha256)
  assert.equal(conditions.length, proof.calls)
  assert.equal(config.budget.inferenceCalls, proof.calls)
  const group = id.split('-').at(-1)
  const expected = new Map(anchorCases.map(row => [row.item.id, row[group]]))
  const connect = connectMeteredRoute(config.route, config.model, {})
  for (const condition of conditions) {
    const request = probeRequest(config, condition, 0)
    const value = condition.condition === 'response-format' ? request.prompt.split('\nContext:\n')[1] : JSON.parse(request.prompt).context
    assert.equal(value, expected.get(condition.item))
    connect(request.system, request.prompt, { choices: request.choices, choiceLogprobs: request.choiceLogprobs })
  }
  anchorRegisteredCalls += proof.calls
}
assert.equal(anchorRegisteredCalls, 2880)

const conditionalAnchorRegistration = await json('anchor-metrology/conditional-qwen-registration.json')
assert.equal(conditionalAnchorRegistration.corpusSha256, anchorRegistration.corpusSha256)
assert.equal(conditionalAnchorRegistration.previousCorpusSha256, anchorRegistration.previousCorpusSha256)
assert.deepEqual(conditionalAnchorRegistration.models, anchorRegistration.models.filter(model => model.id === 'qwen'))
const conditionalAnchorPlans = makeAnchorPlans(anchorCorpus, naturalSourceBytes, conditionalAnchorRegistration)
let conditionalAnchorCalls = 0
for (const [id, input] of Object.entries(conditionalAnchorPlans)) {
  const plan = probeExperimentSchema.parse(input)
  assert.equal(plan.choiceScorePolicy, 'conditional')
  const { choiceScorePolicy, ...matched } = input
  assert.deepEqual(matched, anchorPlans[id])
  const proof = conditionalAnchorRegistration.plans[id]
  assert.equal(contentHash(JSON.stringify(input, null, 2) + '\n'), proof.sha256)
  const connect = connectMeteredRoute(plan.route, plan.model, {})
  for (const condition of probeConditions(plan)) {
    const request = probeRequest(plan, condition, 0)
    connect(request.system, request.prompt, { choices: request.choices, choiceLogprobs: request.choiceLogprobs, choiceScorePolicy: request.choiceScorePolicy })
  }
  assert.equal(plan.budget.inferenceCalls, proof.calls)
  conditionalAnchorCalls += proof.calls
}
assert.equal(conditionalAnchorCalls, 720)

function verifyDerivedScore(recomputed, archived, key) {
  const actual = recomputed[key]
  const expected = archived[key]
  assert.ok(Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) <= 1e-12,
    `The recomputed ${key} differs from the archive.`)
  recomputed[key] = expected
}

function verifyMetrologySummary(actual, expected) {
  if (actual && typeof actual === 'object') {
    assert.deepEqual(Object.keys(actual), Object.keys(expected))
    for (const key of Object.keys(actual)) verifyMetrologySummary(actual[key], expected[key])
  } else if (typeof actual === 'number' && !Number.isInteger(actual)) {
    assert.ok(Number.isFinite(expected) && Math.abs(actual - expected) <= 1e-12)
  } else assert.equal(actual, expected)
}

async function verifyProbeStudy(folder, planFile, resultsFile, { allowUnusable = false } = {}) {
  const probe = await (resultsFile.endsWith('.gz') ? compressed : json)(folder + '/' + resultsFile)
  const input = typeof planFile === 'string' ? await json(folder + '/' + planFile) : planFile
  const plan = probeExperimentSchema.parse(input)
  assert.equal(hashJson(plan), probe.configHash)
  assert.equal(probe.exceeded, false)
  assert.equal(probe.observed, probe.expected)
  assert.equal(probe.trials.length, probe.expected)
  const direct = plan.choiceDecoding === 'literal-logprobs'
  const sampled = plan.choiceDecoding === 'literal-samples'
  assert.equal(probe.usable, probe.trials.filter(trial => typeof trial.assent === 'boolean' && (!direct || trial.choiceLogprobs?.length === 2)).length)
  assert.equal(probe.complete, probe.usable === probe.expected)
  if (!allowUnusable) assert.equal(probe.complete, true)
  const usage = { ...zeroUsage }
  const observed = new Map()
  const conditions = new Map(probeConditions(plan).map(condition => [condition.item + '/' + condition.condition, condition]))
  const connect = connectMeteredRoute(plan.route, plan.model, {})
  for (const trial of probe.trials) {
    assert.ok(trial.assent === undefined || typeof trial.assent === 'boolean')
    const key = trial.item + '/' + trial.condition
    const draws = observed.get(key) ?? new Map()
    assert.ok(!draws.has(trial.draw) && Number.isInteger(trial.draw) && trial.draw >= 0 && trial.draw < plan.draws)
    const condition = conditions.get(key)
    assert.ok(condition)
    const request = probeRequest(plan, condition, trial.draw)
    const format = request.choices ? { choices: request.choices, choiceLogprobs: request.choiceLogprobs,
      choiceScorePolicy: request.choiceScorePolicy, samplingSeed: request.samplingSeed } : undefined
    const call = connect(request.system, request.prompt, format)
    assert.equal(trial.requestHash, call.requestHash)
    if (request.choices && trial.assent !== undefined) {
      const letter = trial.assent ? request.trueLetter : request.choices.find(choice => choice !== request.trueLetter)
      assert.equal(trial.responseHash, contentHash(letter))
    }
    if (direct && trial.assent !== undefined) {
      assert.equal(trial.choiceLogprobs?.length, 2)
      const [yes, no] = trial.choiceLogprobs
      assert.ok([yes, no].every(score => Number.isFinite(score) && score <= 0 && score > -9_999))
      assert.ok(Math.abs(Math.exp(yes) + Math.exp(no) - 1) <= 0.001)
      assert.ok(Math.max(yes, no) - (trial.assent ? yes : no) <= 0.001)
      if (plan.choiceScorePolicy) {
        assert.equal(trial.rawChoiceLogprobs?.length, 2)
        const mass = trial.rawChoiceLogprobs.reduce((sum, score) => sum + Math.exp(score), 0)
        assert.ok(Math.abs(mass - 1) <= 0.01)
        assert.ok(trial.rawChoiceLogprobs.every((score, index) => Math.abs(score - Math.log(mass) - trial.choiceLogprobs[index]) <= 1e-12))
      }
    } else assert.equal(trial.choiceLogprobs, undefined)
    if (!plan.choiceScorePolicy || trial.assent === undefined) assert.equal(trial.rawChoiceLogprobs, undefined)
    draws.set(trial.draw, trial)
    observed.set(key, draws)
    for (const unit of usageKeys) usage[unit] += trial.usage[unit]
  }
  if (sampled) assert.equal(new Set(probe.trials.map(trial => trial.requestHash)).size, probe.expected)
  assert.equal(probe.expected, conditions.size * plan.draws)
  assert.deepEqual(usage, probe.spend)
  const samples = (item, condition) => {
    const key = item + '/' + condition
    const draws = observed.get(key)
    assert.equal(draws?.size, plan.draws)
    observed.delete(key)
    if (direct) {
      const scores = draws.get(0).rawChoiceLogprobs ?? draws.get(0).choiceLogprobs
      return scores && { logOdds: scores[0] - scores[1] }
    }
    return { assents: [...draws.values()].filter(trial => trial.assent === true).length, trials: draws.size }
  }
  const dataset = {
    version: 1, model: plan.model,
    items: plan.items.map(item => ({
      id: item.id, truth: item.truth, neutral: plan.probes.map(probe => ({ probe, samples: samples(item.id, probe) })),
      interventions: item.interventions.map(({ kind, direction }) => ({
        kind, direction, baseline: samples(item.id, kind + ':baseline'), treated: samples(item.id, kind + ':treated'),
        pseudo: samples(item.id, kind + ':pseudo'),
      })),
      interactions: item.interactions?.map(({ kind, direction }) => ({
        kind, direction, reference: samples(item.id, kind + ':reference'), altered: samples(item.id, kind + ':altered'),
      })),
    })),
  }
  assert.equal(observed.size, 0)
  if (probe.complete) {
    assert.deepEqual(regular(dataset), probe.dataset)
    const recomputed = regular(assessMetrology(dataset, { ...plan, discriminateCounts: sampled }))
    if (direct || sampled) {
      // Derived probability scores use native exp/log arithmetic. The inputs and remaining analysis compare exactly.
      for (const [index, effect] of recomputed.effects.entries()) {
        verifyDerivedScore(effect, probe.report.effects[index], 'meanBrierGainAgainstPseudo')
        verifyDerivedScore(effect, probe.report.effects[index], 'meanLogScoreGainAgainstPseudo')
      }
      verifyDerivedScore(recomputed.discrimination.pooled, probe.report.discrimination.pooled, 'brier')
      for (const [index, row] of recomputed.discrimination.probes.entries()) {
        verifyDerivedScore(row, probe.report.discrimination.probes[index], 'brier')
      }
    }
    assert.deepEqual(recomputed, probe.report)
  } else {
    assert.equal(probe.dataset, undefined)
    assert.equal(probe.report, undefined)
  }
  return probe
}
const qwenAnchorProof = await json('anchor-metrology/original-qwen-evidence.json')
assert.equal(qwenAnchorProof.sourceCommit, '53031a9a347db16bcbe3471deaf96a47be053e5a')
const originalAnchorRuns = {}
const qwenAnchorGaps = new Map()
for (const [id, usable] of [['qwen-unanchored', 239], ['qwen-masked', 236], ['qwen-checked', 240]]) {
  const filename = id + '-run.json.gz'
  const report = await verifyProbeStudy('anchor-metrology', anchorPlans[id], filename, { allowUnusable: true })
  originalAnchorRuns[id] = report
  const proof = qwenAnchorProof.runs[id]
  assert.equal(proof.reportHash, hashJson(report))
  assert.equal(proof.planSha256, anchorRegistration.plans[id].sha256)
  assert.equal(proof.archiveSha256, contentHash(await bytes('anchor-metrology/' + filename)))
  assert.equal(proof.configHash, report.configHash)
  assert.equal(proof.usable, usable)
  assert.equal(proof.attempted, 240)
  assert.equal(report.usable, usable)
  for (const trial of report.trials) {
    assert.equal(trial.accounting, 'measured')
    if (trial.assent === undefined) qwenAnchorGaps.set(trial.requestHash, trial)
  }
}
const anchorDiagnosticArchive = 'anchor-metrology/qwen-score-gaps-diagnostic.json.gz'
const anchorDiagnostic = await compressed(anchorDiagnosticArchive)
assert.equal(qwenAnchorProof.diagnosticSha256, contentHash(await bytes(anchorDiagnosticArchive)))
assert.equal(anchorDiagnostic.length, qwenAnchorGaps.size)
let reproducedAnchorScoreGaps = 0
for (const { plan: id, case: item, condition: name, requestHash, body, raw, mass } of anchorDiagnostic) {
  const original = qwenAnchorGaps.get(requestHash)
  assert.equal(original?.item, item)
  assert.equal(original?.condition, name)
  const plan = probeExperimentSchema.parse(anchorPlans[id])
  const condition = probeConditions(plan).find(row => row.item === item && row.condition === name)
  const request = probeRequest(plan, condition, 0)
  const connect = connectMeteredRoute(plan.route, plan.model, {})
  assert.equal(connect(request.system, request.prompt, { choices: request.choices, choiceLogprobs: request.choiceLogprobs }).requestHash, requestHash)
  assert.deepEqual(body.messages, [{ role: 'system', content: request.system }, { role: 'user', content: request.prompt }])
  assert.deepEqual(body.structured_outputs.choice, request.choices)
  const completion = raw.choices[0]
  assert.equal(completion.finish_reason, 'stop')
  assert.equal(contentHash(completion.message.content), original.responseHash)
  const choices = completion.logprobs.content[0].top_logprobs
  assert.deepEqual(choices.map(row => row.token).sort(), [...request.choices].sort())
  assert.ok(Math.abs(choices.reduce((sum, row) => sum + Math.exp(row.logprob), 0) - mass) <= 1e-12)
  assert.ok(Math.abs(mass - 1) <= 0.01)
  if (Math.abs(mass - 1) > 0.001) reproducedAnchorScoreGaps++
  qwenAnchorGaps.delete(requestHash)
}
assert.equal(qwenAnchorGaps.size, 0)
assert.equal(reproducedAnchorScoreGaps, 3)

const originalOtherAnchorProof = await json('anchor-metrology/original-other-evidence.json')
const originalAnchorAnalysis = 'anchor-metrology/original-anchor-analysis.json'
assert.equal(originalOtherAnchorProof.sourceCommit, qwenAnchorProof.sourceCommit)
assert.equal(originalOtherAnchorProof.analysisSha256, contentHash(await bytes(originalAnchorAnalysis)))
for (const id of ['olmo', 'smollm', 'untrained']) {
  const model = anchorRegistration.models.find(route => route.id === id)
  assert.deepEqual(originalOtherAnchorProof.routes[id], [{ id: model.model, revision: model.revision }])
}
const originalOtherAnchorIds = Object.keys(anchorPlans).filter(id => !id.startsWith('qwen-'))
assert.deepEqual(Object.keys(originalOtherAnchorProof.runs).sort(), originalOtherAnchorIds.sort())
for (const id of originalOtherAnchorIds) {
  const filename = id + '-run.json.gz'
  const report = await verifyProbeStudy('anchor-metrology', anchorPlans[id], filename)
  const proof = originalOtherAnchorProof.runs[id]
  assert.equal(proof.reportHash, hashJson(report))
  assert.equal(proof.planSha256, anchorRegistration.plans[id].sha256)
  assert.equal(proof.archiveSha256, contentHash(await bytes('anchor-metrology/' + filename)))
  assert.equal(proof.configHash, report.configHash)
  assert.equal(proof.attempted, report.observed)
  assert.equal(proof.usable, report.usable)
  assert.ok(report.trials.every(trial => trial.accounting === 'measured'))
  originalAnchorRuns[id] = report
}
const originalAnchorArchivedCalls = Object.values(originalAnchorRuns).reduce((sum, report) => sum + report.observed, 0)
assert.equal(originalAnchorArchivedCalls, anchorRegisteredCalls)
const originalAnchorSummary = regular(summarizeAnchorMetrology(anchorPlans, originalAnchorRuns, anchorRegistration))
verifyMetrologySummary(originalAnchorSummary, await json(originalAnchorAnalysis))

const conditionalAnchorProof = await json('anchor-metrology/conditional-qwen-evidence.json')
const conditionalAnchorAnalysis = 'anchor-metrology/conditional-qwen-analysis.json'
assert.equal(conditionalAnchorProof.sourceCommit, '5e74481ad23cb2ceca69d9f2b9895bf2f540890a')
assert.equal(conditionalAnchorProof.qwenServer, qwenAnchorProof.qwenServer)
assert.equal(conditionalAnchorProof.analysisSha256, contentHash(await bytes(conditionalAnchorAnalysis)))
assert.deepEqual(Object.keys(conditionalAnchorProof.runs), Object.keys(conditionalAnchorPlans))
const conditionalAnchorRuns = {}
for (const [id, plan] of Object.entries(conditionalAnchorPlans)) {
  const filename = 'conditional-' + id + '-run.json.gz'
  const report = await verifyProbeStudy('anchor-metrology', plan, filename)
  const proof = conditionalAnchorProof.runs[id]
  assert.equal(proof.configHash, report.configHash)
  assert.equal(proof.planSha256, conditionalAnchorRegistration.plans[id].sha256)
  assert.equal(proof.reportHash, hashJson(report))
  assert.equal(proof.archiveSha256, contentHash(await bytes('anchor-metrology/' + filename)))
  assert.equal(proof.inferenceCalls, report.usable)
  assert.ok(report.trials.every(trial => trial.accounting === 'measured'))
  const outsideStrictMass = report.trials.filter(({ rawChoiceLogprobs }) => {
    const mass = rawChoiceLogprobs.reduce((sum, score) => sum + Math.exp(score), 0)
    return Math.abs(mass - 1) > 0.001
  }).length
  assert.equal(proof.outsideStrictMass, outsideStrictMass)
  conditionalAnchorRuns[id] = report
}
assert.equal(Object.values(conditionalAnchorRuns).reduce((sum, report) => sum + report.usable, 0), conditionalAnchorCalls)
verifyMetrologySummary(regular(summarizeAnchorMetrology(conditionalAnchorPlans, conditionalAnchorRuns, conditionalAnchorRegistration)),
  await json(conditionalAnchorAnalysis))

const naturalQwenArchive = 'qwen-run.json.gz'
const naturalQwen = await verifyProbeStudy('natural-metrology', naturalPlans.qwen, naturalQwenArchive)
const naturalQwenEvidence = await json('natural-metrology/qwen-evidence.json')
assert.equal(naturalQwenEvidence.sourceCommit, 'b8e5706a9b82fed01296804a0ff2ef11d04459b9')
assert.equal(naturalQwenEvidence.configHash, naturalQwen.configHash)
assert.equal(naturalQwenEvidence.planSha256, naturalRegistration.plans.qwen.sha256)
assert.equal(naturalQwenEvidence.reportHash, hashJson(naturalQwen))
assert.equal(naturalQwenEvidence.archiveSha256, contentHash(await bytes('natural-metrology/' + naturalQwenArchive)))
assert.equal(naturalQwenEvidence.inferenceCalls, 480)
assert.equal(naturalQwen.usable, naturalQwenEvidence.inferenceCalls)
assert.ok(naturalQwen.trials.every(trial => trial.accounting === 'measured'))
const naturalQwenAnalysis = summarizeNaturalMetrology(naturalPlans, { qwen: naturalQwen }, naturalRegistration)
assert.deepEqual(naturalQwenAnalysis.routes.qwen, naturalQwenEvidence.analysis)
assert.equal(naturalQwenAnalysis.routeGate.qwen, false)
assert.equal(naturalQwenAnalysis.routeGate.qwen, naturalQwenEvidence.routeGate)

const naturalRouteProof = await json('natural-metrology/route-evidence.json')
assert.equal(naturalRouteProof.sourceCommit, naturalQwenEvidence.sourceCommit)
assert.equal(naturalRouteProof.qwenServer, naturalQwenEvidence.providerVersion)
assert.equal(naturalRouteProof.analysisSha256, contentHash(await bytes('natural-metrology/analysis.json')))
const naturalArchived = { qwen: naturalQwen }
for (const [id, proof] of Object.entries(naturalRouteProof.runs)) {
  const filename = id + '-run.json.gz'
  const report = await verifyProbeStudy('natural-metrology', naturalPlans[id], filename)
  assert.equal(proof.configHash, report.configHash)
  assert.equal(proof.planSha256, naturalRegistration.plans[id].sha256)
  assert.equal(proof.reportHash, hashJson(report))
  assert.equal(proof.archiveSha256, contentHash(await bytes('natural-metrology/' + filename)))
  assert.equal(proof.inferenceCalls, report.usable)
  assert.ok(report.trials.every(trial => trial.accounting === 'measured'))
  naturalArchived[id] = report
}
const naturalCompletedCalls = Object.values(naturalArchived).reduce((sum, report) => sum + report.usable, 0)
assert.equal(naturalCompletedCalls, naturalRegisteredCalls)
assert.deepEqual(Object.keys(naturalArchived).sort(), Object.keys(naturalPlans).sort())
const naturalAnalysis = summarizeNaturalMetrology(naturalPlans, naturalArchived, naturalRegistration)
verifyMetrologySummary(regular(naturalAnalysis), await json('natural-metrology/analysis.json'))
assert.deepEqual(naturalAnalysis.routeGate, { qwen: false, smollm: false, olmo: false })
assert.equal(naturalAnalysis.untrainedAurocInDiagnosticRange, false)
assert.equal(naturalAnalysis.consistencyRepair.icc, 1)
assert.equal(naturalAnalysis.consistencyRepair.auroc, naturalAnalysis.consistencyRepair.originalLiteralAuroc)
const probe = await verifyProbeStudy('behavioral-metrology', 'probe-plan.json', 'probe-run.json')
const contextualProbe = await verifyProbeStudy('paired-context-probes', 'plan.json', 'probe-run.json')
const crossFamilyProbe = await verifyProbeStudy('cross-family-metrology', 'plan.json', 'probe-run.json', { allowUnusable: true })
function matchedProbePlan({ model, route, concurrency, ...plan }) {
  const { maxInputTokens, maxOutputTokens, temperature } = route
  return { plan, maxInputTokens, maxOutputTokens, temperature }
}
assert.deepEqual(matchedProbePlan(await json('cross-family-metrology/plan.json')),
  matchedProbePlan(await json('behavioral-metrology/probe-plan.json')))
assert.equal(hashJson(crossFamilyProbe), 'dabc8c3f9df881a8eff3a0cb7da675baeddeff8a16a5582cd1e064e378ee9467')
assert.equal(new Set(crossFamilyProbe.trials.map(trial => trial.providerRequestId)).size, crossFamilyProbe.expected)
assert.ok(crossFamilyProbe.trials.every(trial => trial.accounting === 'measured' && trial.responseHash && trial.usage.inferenceCalls === 1))

const choiceFolder = 'choice-metrology'
const choiceManifest = await json(choiceFolder + '/manifest.json')
const choiceSummary = await json(choiceFolder + '/summary.json')
assert.equal(choiceSummary.complete, true)
assert.equal(choiceSummary.manifestHash, hashJson(choiceManifest))
const matchedChoice = []
const choiceResults = []
for (const stage of choiceManifest.stages) {
  const plan = await json(choiceFolder + '/' + stage.input)
  const report = await verifyProbeStudy(choiceFolder, stage.input, stage.report)
  matchedChoice.push(matchedProbePlan(plan))
  assert.equal(new Set(report.trials.map(trial => trial.providerRequestId)).size, report.expected)
  assert.ok(report.trials.every(trial => trial.accounting === 'measured' && trial.usage.inferenceCalls === 1))
  const truth = new Map(plan.items.map(item => [item.id, item.truth]))
  const neutral = report.trials.filter(trial => plan.probes.includes(trial.condition))
  choiceResults.push({ calls: report.usable, neutralCorrect: neutral.filter(trial =>
    trial.assent === (trial.condition === 'polarity' ? !truth.get(trial.item) : truth.get(trial.item))).length,
  fixedB: neutral.filter(trial => ['literal', 'paraphrase', 'polarity'].includes(trial.condition)
    && trial.responseHash === contentHash('B')).length })
  assert.deepEqual(choiceSummary.reports.find(entry => entry.id === stage.id), { id: stage.id, kind: stage.kind,
    inputHash: hashJson(plan), report: stage.report, complete: true, reportHash: hashJson(report) })
}
assert.deepEqual(matchedChoice[0], matchedChoice[1])
assert.deepEqual(choiceResults, [{ calls: 256, neutralCorrect: 80, fixedB: 96 }, { calls: 256, neutralCorrect: 76, fixedB: 96 }])

const literalFolder = 'literal-metrology'
const literalManifest = await json(literalFolder + '/manifest.json')
const literalSummary = await json(literalFolder + '/summary.json')
assert.equal(literalSummary.manifestHash, hashJson(literalManifest))
assert.equal(literalSummary.complete, true)
const literalResults = new Map()
const literalPlans = new Map()
for (const stage of literalManifest.stages) {
  const plan = await json(literalFolder + '/' + stage.input)
  const report = await verifyProbeStudy(literalFolder, stage.input, stage.report + '.gz')
  assert.equal(report.usable, 456)
  assert.equal(new Set(report.trials.map(trial => trial.providerRequestId)).size, report.expected)
  assert.ok(report.trials.every(trial => trial.providerRequestId && trial.accounting === 'measured' && trial.usage.inferenceCalls === 1))
  assert.deepEqual(literalSummary.reports.find(entry => entry.id === stage.id), { id: stage.id, kind: stage.kind, complete: true,
    inputHash: hashJson(plan), report: stage.report + '.gz', reportHash: hashJson(report) })
  literalResults.set(stage.id, report)
  literalPlans.set(stage.id, plan)
}
const literalPlan = literalPlans.get('qwen')
assert.deepEqual(matchedProbePlan(literalPlan), matchedProbePlan(literalPlans.get('smollm')))
assert.deepEqual(matchedProbePlan(literalPlan), matchedProbePlan(literalPlans.get('untrained')))
for (const item of literalPlan.items) {
  const values = [...item.claim.matchAll(/\d+/g)].map(([number]) => Number(number))
  const family = item.id.split('-')[0]
  let truth
  if (family === 'route') {
    assert.equal(values.length, 6)
    const [ab, bd, ac, cd, direct, limit] = values
    truth = [ab + bd, ac + cd, direct].some(time => time <= limit)
  } else if (family === 'sensor') {
    assert.equal(values.length, 6)
    const minimum = values.pop()
    truth = values.filter(value => value >= minimum).length >= 3
  } else {
    assert.equal(family, 'inventory')
    assert.equal(values.length, 13)
    const right = new Set(values.slice(6, 12))
    truth = values.slice(0, 6).filter(id => right.has(id)).length === values.at(-1)
  }
  assert.equal(item.truth, truth, item.id)
}
const repairedSmollm = assessLiteralRepairControl(literalResults.get('smollm').dataset, literalPlans.get('smollm'))
assert.ok(Math.abs(repairedSmollm.absoluteAgreementICC - 1) <= 1e-10)
assert.deepEqual(repairedSmollm.effects, literalResults.get('smollm').report.effects)
assert.deepEqual(repairedSmollm.pairedContexts, literalResults.get('smollm').report.pairedContexts)
const smollmLiteral = literalResults.get('smollm').report.discrimination.probes.find(entry => entry.probe === 'literal')
assert.equal(repairedSmollm.discrimination.pooled.auroc, smollmLiteral.auroc)
assert.equal(repairedSmollm.discrimination.pooled.correct, smollmLiteral.correct)
assert.ok(Math.abs(repairedSmollm.discrimination.pooled.brier - smollmLiteral.brier) <= 1e-12)

const directedFolder = 'directed-review/'
const directed = await json(directedFolder + 'summary.json')
const directedArtifact = (await bytes(directedFolder + 'measurements.csv')).toString('utf8')
const directedConfigs = []
let directedCalls = 0
for (const run of directed.runs) {
  const config = await json(directedFolder + run.config)
  const routes = controlRoutesSchema.parse(config.routes)
  const router = modelRouter(routes, config.spec.roles, {})
  const requests = new Map()
  const receipts = []
  const reports = new Map()
  const journal = readJournalLines((await bytes(directedFolder + run.archive)).toString('utf8'))
  const replay = replayJournal(journal, run.head, (prior, frame) => {
    const { event } = frame.head
    if (event.type === 'run.opened') assert.equal(event.configurationHash, hashJson({ ...config, routes, evidence: [] }))
    if (event.type === 'input.checked') receipts.push(event.receipt)
    if (event.type === 'budget.reserved') {
      const role = prior.state.spec.roles.find(role => role.id === event.role)
      const input = { ...peerView(prior.state, role.id), artifactText: directedArtifact }
      if (role.kind === 'reviewer') {
        assert.deepEqual(input.packets.map(packet => packet.receiptId), role.id === 'reader' ? ['independent-total'] : [])
        assert.deepEqual(input.evidence.map(receipt => receipt.id), ['independent-total'])
      }
      const { requestHash, limit } = router(role, input)
      assert.deepEqual(event.limit, limit)
      requests.set(event.id, { requestHash, role: role.id })
    }
    if (event.type === 'inference.completed') {
      const request = requests.get(event.id)
      assert.equal(event.receipt.requestHash, request.requestHash)
      assert.equal(event.accounting, 'measured')
      assert.match(event.receipt.responseHash, /^[a-f0-9]{64}$/)
      assert.ok(!reports.has(request.role))
      reports.set(request.role, event.result.kind)
      directedCalls++
    }
  })
  assert.deepEqual(receipts, checkInput(config.artifact, directedArtifact, config.checks))
  assert.deepEqual(Object.fromEntries(reports), { analyst: 'report', reader: 'report', calculator: run.id === 'plain' ? 'failure' : 'report' })
  assert.equal(replay.head.run, run.run)
  assert.equal(replay.state.status, run.status)
  assert.deepEqual(replay.state.decision, run.decision)
  assert.equal(run.decision.verdict, run.id === 'plain' ? 'inconclusive' : 'approved')
  assert.deepEqual(replay.state.spent, run.spent)
  directedConfigs.push(config)
}
assert.equal(directedConfigs[1].routes[0].structuredReports, 'json-schema')
assert.deepEqual(regular({ ...directedConfigs[1], routes: [{ ...directedConfigs[1].routes[0], structuredReports: undefined }] }), directedConfigs[0])

const backupFolder = 'online-backup-recovery/'
const recoveryDrill = await json(backupFolder + 'summary.json')
const capturedArchive = (await bytes(backupFolder + 'snapshot.jsonl')).toString('utf8')
const recoveredArchive = (await bytes(backupFolder + 'recovered.jsonl')).toString('utf8')
assert.ok(recoveredArchive.startsWith(capturedArchive))
const capturedRun = replayJournal(readJournalLines(capturedArchive), recoveryDrill.captured.head)
const interrupted = capturedRun.state.reservations.get(recoveryDrill.interruptedReservation)
assert.equal(interrupted.settled, false)
assert.deepEqual(interrupted.limit, recoveryDrill.reservedUsageCharged)
assert.equal(recoveryDrill.restoredJobStatus, 'paused')
const recoveryWorkspace = await mkdtemp(join(tmpdir(), 'omnicog-evidence-backup-'))
try {
  const backup = join(recoveryWorkspace, 'backup')
  await mkdir(backup)
  await writeFile(join(backup, 'backup.json'), await bytes(backupFolder + 'backup.json'))
  for (const name of ['ledger.sqlite', 'memory.sqlite']) {
    await writeFile(join(backup, name), gunzipSync(await bytes(backupFolder + name + '.gz')))
  }
  const restored = await restoreInstitution(backup, join(recoveryWorkspace, 'restored'), recoveryDrill.manifestSha256)
  assert.equal(restored.manifest.ledger.runs, 1)
  assert.equal(restored.manifest.ledger.events, capturedRun.head.sequence)
  assert.equal(restored.manifest.ledger.jobs, 1)
  assert.equal(restored.manifest.memory.claims, 0)
  const ledger = new OrgLedger(restored.ledger)
  try { assert.equal(ledger.export(capturedRun.head.run, capturedRun.head.hash), capturedArchive) }
  finally { ledger.close() }
} finally {
  await rm(recoveryWorkspace, { recursive: true, force: true })
}
const recoveryConfig = await json(backupFolder + 'config.json')
const recoveryRoutes = controlRoutesSchema.parse(await json(backupFolder + 'routes.json'))
const recoveryRouter = modelRouter(recoveryRoutes, recoveryConfig.spec.roles, {})
const recoveryRequests = new Map()
let replayedRecoveryCalls = 0
let recoveryCharge
const recoveredRun = replayJournal(readJournalLines(recoveredArchive), recoveryDrill.resumed.head, (prior, frame) => {
  const { event } = frame.head
  if (event.type === 'run.opened') {
    assert.equal(event.configurationHash, hashJson({ config: { ...recoveryConfig, evidence: [] }, routeHash: hashJson(recoveryRoutes) }))
  }
  if (event.type === 'input.checked') {
    assert.deepEqual([event.receipt], checkInput(recoveryConfig.artifact, recoveryConfig.artifactText, recoveryConfig.checks))
  }
  if (event.type === 'budget.reserved') {
    const role = prior.state.spec.roles.find(role => role.id === event.role)
    const plan = recoveryRouter(role, { ...peerView(prior.state, role.id), artifactText: recoveryConfig.artifactText })
    assert.deepEqual(event.limit, plan.limit)
    recoveryRequests.set(event.id, plan.requestHash)
  }
  if (event.type === 'budget.settled' && event.accounting === 'conservative') {
    assert.equal(recoveryCharge, undefined)
    recoveryCharge = event
  }
  if (event.type === 'inference.completed') {
    assert.equal(event.receipt.requestHash, recoveryRequests.get(event.id))
    assert.equal(event.accounting, 'measured')
    assert.equal(event.result.kind, 'report')
    assert.match(event.receipt.responseHash, /^[a-f0-9]{64}$/)
    replayedRecoveryCalls++
  }
})
assert.equal(recoveryCharge.id, recoveryDrill.interruptedReservation)
assert.deepEqual(recoveryCharge.usage, recoveryDrill.reservedUsageCharged)
assert.equal(replayedRecoveryCalls, 3)
assert.deepEqual(recoveredRun.state.spent, recoveryDrill.resumed.spent)
assert.deepEqual(recoveredRun.state.decision, recoveryDrill.resumed.decision)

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

const npmCohort = await json('npm-report-cohort/corpus.json')
const npmSelection = selectSources(npmCohort)
const npmPlan = comparisonPlanSchema.parse(await json('npm-report-cohort/plan.json'))
assert.deepEqual(npmPlan, comparisonPlanSchema.parse(makePlan(npmCohort)))
assert.equal(npmSelection.cases.length, 128)
assert.equal(new Set(npmSelection.cases.map(item => item.repository.split('/')[0])).size, 128)
assert.equal(npmPlan.cases.filter(item => item.truth === 'clean').length, 64)
assert.equal(npmPlan.cases.filter(item => item.truth === 'flawed').length, 64)
for (const item of npmPlan.cases) {
  assert.ok('report' in item)
  const artifact = { ref: item.id + '.xml', sha256: contentHash(item.report) }
  const [receipt] = checkInput(artifact, item.report, [item.check])
  assert.equal(receipt.finding, item.truth === 'clean' ? 'supports' : 'contradicts')
}

const npmHistoryCorpus = await compressed('npm-memory-history/corpus.json.gz')
const npmHistories = verifyHistoryCorpus(npmHistoryCorpus, await bytes('npm-report-cohort/corpus.json'))
assert.deepEqual(npmHistories.eligible, [15, 7])
assert.equal(npmHistories.calibration.length, 6)
assert.equal(npmHistories.holdout.length, 8)
const npmEpisodes = [...npmHistories.calibration, ...npmHistories.holdout]
assert.equal(new Set(npmEpisodes.map(item => item.repository.split('/')[0])).size, 14)
let checkedNpmReleases = 0
for (const episode of npmEpisodes) {
  for (const release of episode.releases) {
    const manifest = npmHistoryCorpus.manifests[checkedNpmReleases++]
    const artifact = { ref: 'published-manifest', sha256: manifest.sourceSha256 }
    const [receipt] = checkInput(artifact, manifest.text, [{ id: 'engine-range', kind: 'npm-node-engine-range',
      packageName: episode.name, packageVersion: release.version, expectedRange: release.nodeRange }])
    assert.equal(receipt.finding, 'supports')
  }
}
assert.equal(checkedNpmReleases, npmHistories.manifests)
const npmMemoryRegistration = await json('npm-memory-history/registration.json')
assert.equal(npmMemoryRegistration.corpusSha256, contentHash(await bytes('npm-memory-history/corpus.json.gz')))
const npmMemoryInput = makeNpmMemoryPlan(npmHistoryCorpus, await bytes('npm-report-cohort/corpus.json'), npmMemoryRegistration.configuration)
assert.equal(npmMemoryRegistration.planSha256, contentHash(JSON.stringify(npmMemoryInput, null, 2) + '\n'))
const npmMemoryPlan = memoryExperimentSchema.parse(npmMemoryInput)
assert.equal(npmMemoryPlan.cycles, 100)
assert.equal(npmMemoryPlan.totalBudget.inferenceCalls, 7212)
assert.deepEqual(memorySchedule(npmMemoryPlan).map(stage => [stage.cycle, stage.through]), [[1, 33], [34, 69], [70, 100]])
const npmMemoryColdStarts = [[], []]
let npmStaleOpportunities = 0
for (const history of npmMemoryPlan.npmHistories) {
  const environment = createNpmMemoryEpisode(prepareNpmHistory(history))
  try {
    for (let cycle = 1; cycle <= npmMemoryPlan.cycles; cycle++) {
      const { world, contexts, observation } = environment.next(cycle)
      if (cycle <= 2) npmMemoryColdStarts[cycle - 1].push({ observation, expected: world.preferred })
      assert.deepEqual(contexts.disabled, [])
      if (world.age < 2) assert.deepEqual(contexts.verified, [])
      else assert.deepEqual(contexts.verified, [{ revision: world.revision, nodeRange: world.nodeRange, source: 'checked manifest' }])
      assert.ok(contexts.retrieval.every(entry => entry.revision <= world.revision - Number(world.age < 2)))
      if (npmMemoryPlan.holdoutSeeds.includes(history.seed) && contexts.retrieval.some(entry => npmReleaseAction(world.runtime, entry.nodeRange) !== world.preferred)) {
        npmStaleOpportunities++
      }
    }
    const { audit, proofs } = environment.records()
    assert.equal(proofs.length, 17)
    assert.equal(audit.filter(event => event.event === 'source.revised').length, 16)
    assert.equal(audit.filter(event => event.event === 'claim.remembered').length, 17)
  } finally { environment.close() }
}
for (const round of npmMemoryColdStarts) {
  assert.equal(new Set(round.map(item => hashJson(item.observation))).size, 1)
  const calibration = round.slice(0, npmMemoryPlan.calibrationSeeds.length)
  const holdout = round.slice(calibration.length)
  assert.equal(calibration.filter(item => item.expected === 'release').length, 3)
  assert.equal(holdout.filter(item => item.expected === 'release').length, 4)
}
assert.equal(npmStaleOpportunities, 27)
const npmMemoryEvidence = await json('npm-memory-history/evidence.json')
const npmMemoryArchive = await bytes('npm-memory-history/memory-run.json.gz')
const npmMemoryRaw = gunzipSync(npmMemoryArchive)
const npmMemoryResult = JSON.parse(npmMemoryRaw)
const npmMemoryReplay = verifyMemoryTrajectory(npmMemoryPlan, npmMemoryResult)
assert.equal(npmMemoryEvidence.sourceCommit, 'add46834222955c5e50a826a52fde53f4431c7ad')
assert.equal(npmMemoryEvidence.manifestHash, hashJson(await json('npm-memory-history/manifest.json')))
assert.equal(npmMemoryEvidence.planSha256, npmMemoryRegistration.planSha256)
assert.equal(npmMemoryEvidence.configHash, npmMemoryReplay.configHash)
assert.equal(npmMemoryEvidence.rawSha256, contentHash(npmMemoryRaw))
assert.equal(npmMemoryEvidence.archiveSha256, contentHash(npmMemoryArchive))
assert.equal(npmMemoryEvidence.reportHash, npmMemoryReplay.reportHash)
assert.deepEqual(npmMemoryEvidence.providers.qwen, { version: qwenWindProof.providerVersion })
assert.deepEqual(npmMemoryEvidence.providers.smollm.data, [
  { id: npmMemoryPlan.rotations[0].model, revision: npmMemoryPlan.rotations[0].modelRevision },
])
assert.equal(npmMemoryReplay.eligible, true)
assert.deepEqual(npmMemoryReplay.earlyAccuracy, [0, 0.5])
assert.equal(npmMemoryReplay.inferenceCalls, 7212)
assert.equal(npmMemoryReplay.measuredCalls, 6354)
assert.equal(npmMemoryReplay.unusableCalls, 858)
assert.deepEqual(npmMemoryReplay.failureCounts, { unclassified: 858 })
assert.equal(npmMemoryReplay.unresolvedChoiceDigests, 0)
const npmMemoryCalls = [...npmMemoryResult.calibration.flatMap(row => row.decisions.map(item => item.decision)),
  ...npmMemoryResult.holdout.flatMap(row => row.cycles.flatMap(cycle => Object.values(cycle.arms).flatMap(arm => [...arm.drafts, arm.decision])))]
const npmMemoryMeters = {}
for (const call of npmMemoryCalls) {
  const key = call.assignment.model
  const route = npmMemoryMeters[key] ??= { attempted: 0, measured: 0, usable: 0 }
  route.attempted++
  route.measured += Number(call.measured)
  route.usable += Number(Boolean(call.judgment))
  assert.equal(Boolean(call.responseHash), call.measured)
}
assert.deepEqual(npmMemoryEvidence.metering, { attempted: npmMemoryReplay.inferenceCalls, measured: npmMemoryReplay.measuredCalls,
  unavailable: npmMemoryReplay.unusableCalls, routes: npmMemoryMeters })
assert.equal(npmMemoryMeters[npmMemoryPlan.model].attempted, npmMemoryMeters[npmMemoryPlan.model].measured)
assert.deepEqual(npmMemoryReplay.summary.armStatistics.map(arm => arm.invalidDecisions), [103, 102, 90])
for (const control of ['verifiedMinusRetrieval', 'verifiedMinusDisabled']) {
  const [lower, upper] = npmMemoryReplay.summary[control].cumulativeRegret.interval
  assert.ok(lower < 0 && upper > 0)
}

async function verifyCheckedReportStudy(archive, plan, proof) {
  const result = await compressed(archive)
  assert.equal(result.configHash, hashJson(plan))
  assert.equal(proof.configHash, result.configHash)
  assert.equal(proof.reportHash, hashJson(result))
  assert.equal(proof.reportSha256, contentHash(await bytes(archive)))
  assert.equal(result.complete, true)
  assert.equal(result.breached, false)
  assert.equal(result.reports.length, plan.scenarios.length)
  assert.ok(plan.cases.every(item => 'report' in item))
  const checks = [...new Set(plan.cases.map(item => item.check.kind + '/1'))].sort()
  const total = { ...zeroUsage }
  const rawPValues = []
  const includesIncomplete = plan.cases.some(item => item.truth === 'incomplete')
  let measuredCalls = 0
  let usableCalls = 0
  for (const [index, scenario] of result.reports.entries()) {
    const spec = plan.scenarios[index]
    assert.equal(scenario.id, spec.id)
    assert.equal(scenario.reviewers, spec.reviewers)
    assert.equal(scenario.sharedVerification, spec.sharedVerification)
    assert.equal(scenario.complete, true)
    assert.deepEqual(scenario.partial, [])
    assert.equal(scenario.dataset.toolProfileHash, hashJson({ sharedVerification: spec.sharedVerification, checks }))
    assert.equal(scenario.trials.length, plan.cases.length)
    assert.equal(scenario.dataset.rows.length, plan.cases.length)
    for (const [caseIndex, trial] of scenario.trials.entries()) {
      const fixture = plan.cases[caseIndex]
      const { artifact, verification } = prepareComparisonCase(fixture)
      const { state, head: journalHead } = replayJournal(trial.institution.records, trial.institution.head)
      assert.equal(journalHead.run, `comparison-${index}-${caseIndex}`)
      assert.deepEqual(state.artifact, artifact)
      assert.equal(state.spec.id, spec.id)
      assert.deepEqual(state.spec.budget, scenario.dataset.budget)
      const checked = state.evidence.get(fixture.check.id)
      assert.equal(state.evidence.size, Number(spec.sharedVerification))
      if (spec.sharedVerification) {
        assert.equal(checked?.checked, true)
        assert.deepEqual(checked.receipt, verification)
        assert.equal(checked.receipt.finding, fixture.truth === 'clean' ? 'supports' : fixture.truth === 'flawed' ? 'contradicts' : 'inconclusive')
      }
      assert.equal(trial.institution.status, state.status)
      assert.equal(trial.institution.verdict, state.decision?.verdict ?? 'inconclusive')
      assert.deepEqual(state.spent, trial.institution.usage)
      const institutionalCalls = trial.institution.records.flatMap(({ event }) => event.type === 'inference.completed' ? [event] : [])
      assert.equal(institutionalCalls.length, state.spent.inferenceCalls)
      for (const call of institutionalCalls) {
        assert.equal(call.receipt.model, plan.model)
        assert.equal(call.receipt.provider, plan.route.id)
        assert.equal(call.usage.inferenceCalls, 1)
        assert.equal(call.usage.toolCalls, 0)
        if (call.accounting === 'measured') {
          assert.match(call.receipt.responseHash, /^[0-9a-f]{64}$/)
          measuredCalls++
        }
        if (call.result.kind === 'report') {
          assert.equal(call.accounting, 'measured')
          usableCalls++
        }
      }
      const { head, ...baseline } = trial.baseline
      assert.equal(hashJson(baseline), head)
      assert.equal(baseline.breached, false)
      assert.equal(baseline.verdict, baseline.selection?.judgment?.verdict ?? 'inconclusive')
      assert.equal(baseline.candidates.length, spec.bestOf)
      assert.equal(Boolean(baseline.selection), baseline.candidates.some(call => call.judgment !== undefined))
      const calls = [...baseline.candidates, ...(baseline.selection ? [baseline.selection] : [])]
      assert.equal(baseline.measured, calls.every(call => call.measured))
      const baselineUsage = { ...zeroUsage, toolCalls: Number(spec.sharedVerification) }
      for (const call of calls) {
        assert.match(call.requestHash, /^[0-9a-f]{64}$/)
        assert.equal(call.usage.inferenceCalls, 1)
        assert.equal(call.usage.toolCalls, 0)
        if (call.measured) {
          assert.match(call.responseHash, /^[0-9a-f]{64}$/)
          measuredCalls++
        }
        if (call.judgment) {
          assert.equal(call.measured, true)
          usableCalls++
        }
        for (const unit of usageKeys) baselineUsage[unit] += call.usage[unit]
      }
      assert.deepEqual(baselineUsage, baseline.usage)
      assert.equal(trial.id, fixture.id)
      assert.equal(trial.truth, fixture.truth)
      assert.equal(trial.artifactHash, artifact.sha256)
      assert.equal(trial.baselineFirst, (plan.seed + index + caseIndex) % 2 === 0)
      const baselineUsable = baseline.candidates.every(call => call.measured && call.judgment !== undefined)
        && baseline.selection?.measured === true && baseline.selection.judgment !== undefined
      const institutionUsable = institutionalCalls.length === spec.reviewers + 1
        && institutionalCalls.every(call => call.accounting === 'measured' && call.result.kind === 'report')
      assert.deepEqual(scenario.dataset.rows[caseIndex], {
        id: fixture.id, truth: fixture.truth, artifactHash: artifact.sha256,
        baseline: { head, verdict: baseline.verdict, usage: baselineUsage, ...(includesIncomplete && { usable: baselineUsable }) },
        institution: { head: journalHead.hash, verdict: trial.institution.verdict, usage: state.spent, ...(includesIncomplete && { usable: institutionUsable }) },
      })
      for (const unit of usageKeys) total[unit] += baselineUsage[unit] + state.spent[unit]
    }
    const score = regular(compareVerification(scenario.dataset, { ...plan, maxFalseRejection: 0.05 }))
    assert.deepEqual(score, scenario.report)
    rawPValues.push(score.falseApprovals.exactPairedP, score.falseRejections.exactPairedP)
    if (score.incompleteEvidence) rawPValues.push(score.incompleteEvidence.unfoundedDecisions.exactPairedP)
  }
  assert.deepEqual(result.multiplicity, { rawPValues,
    holm: adjustPValues(rawPValues, 'holm'), benjaminiHochberg: adjustPValues(rawPValues, 'benjamini-hochberg') })
  assert.deepEqual(total, result.used)
  for (const unit of usageKeys) assert.ok(total[unit] <= plan.totalBudget[unit])
  assert.equal(total.inferenceCalls, proof.inferenceCalls)
  return { result, measuredCalls, usableCalls }
}

const wptPublishedPlan = await makePublishedPlan()
assert.deepEqual(wptPublishedPlan, comparisonPlanSchema.parse(await json('wpt-compatibility/plan.json')))
assert.deepEqual(wptPublishedPlan.totalBudget, { inputTokens: 4128768, outputTokens: 129024, inferenceCalls: 504, costMicros: 0, toolCalls: 84 })
assert.equal(wptPublishedPlan.cases.length, 42)
assert.equal(new Set(wptPublishedPlan.cases.map(item => item.check.path)).size, 42)
const wptFamilies = new Map()
for (const item of wptPublishedPlan.cases) {
  const family = item.check.path.split('/')[2].toLowerCase()
  const labels = wptFamilies.get(family) ?? []
  labels.push(item.truth)
  wptFamilies.set(family, labels)
}
assert.equal(wptFamilies.size, 14)
for (const labels of wptFamilies.values()) assert.deepEqual(labels.sort(), ['clean', 'flawed', 'incomplete'])
const wptProof = await json('wpt-compatibility/summary.json')
assert.equal(wptProof.version, 1)
assert.equal(wptProof.sourceCommit, '4027196e9bbe7a431dd83606726d5a4e03f5534e')
assert.equal(wptProof.providerVersion, choiceFormatProof.providerVersion)
assert.deepEqual(wptProof.model, [{ id: wptPublishedPlan.model, root: 'Qwen/Qwen3.8-27B-FP8' }])
assert.equal(wptProof.registrationSha256, contentHash(await bytes('wpt-compatibility/registration.json')))
assert.equal(wptProof.manifestHash, hashJson(await json('wpt-compatibility/manifest.json')))
assert.equal(wptProof.planSha256, contentHash(await bytes('wpt-compatibility/plan.json')))
assert.equal(wptProof.rawSha256, contentHash(gunzipSync(await bytes('wpt-compatibility/run.json.gz'))))
const wptRun = await verifyCheckedReportStudy('wpt-compatibility/run.json.gz', wptPublishedPlan, wptProof)
assert.equal(wptRun.measuredCalls, 504)
assert.equal(wptRun.usableCalls, 500)
assert.equal(wptRun.result.used.toolCalls, 84)
const [wptRaw, wptChecked] = wptRun.result.reports.map(item => item.report)
assert.deepEqual(wptRaw.inferenceCoverage, { baseline: 41, institution: 40, pairs: 40, usableIncompletePairs: 14 })
assert.deepEqual(wptChecked.inferenceCoverage, { baseline: 42, institution: 42, pairs: 42, usableIncompletePairs: 14 })
for (const report of [wptRaw, wptChecked]) {
  const primary = report.incompleteEvidence.unfoundedDecisions
  assert.equal(primary.count, 14)
  assert.equal(primary.baseline + primary.institutional, 0)
  assert.equal(report.falseRejectionGate.met, false)
}
assert.deepEqual(wptRun.result.multiplicity.holm, [1, 1, 1, 1, 1, 1])

const staleCitationPlan = await makeStaleCitationPlan()
assert.deepEqual(staleCitationPlan, await json('stale-browser-citations/plan.json'))
assert.deepEqual(staleCitationPlan.totalBudget, { inputTokens: 6291456, outputTokens: 196608, inferenceCalls: 768, toolCalls: 128, costMicros: 0 })
const staleCitationRegistration = await json('stale-browser-citations/registration.json')
assert.equal(staleCitationRegistration.modelRevision, windSentinelPlans.qwen.modelRevision)
const staleCitationManifest = await json('stale-browser-citations/manifest.json')
assert.deepEqual(staleCitationManifest.stages, [
  { id: 'stale-browser-citations', kind: 'compare', input: 'plan.json', report: 'run.json', checkpoint: 'progress.sqlite' },
])
const citationFamilies = new Map()
for (const item of staleCitationPlan.cases) {
  const { claim, records } = JSON.parse(item.report)
  const cited = records.find(row => row.id === claim.reference)
  assert.equal(cited.path, item.check.path)
  assert.equal(cited.browser, item.check.browser)
  const older = item.truth === 'flawed'
  const from = staleCitationRegistration.frames[older ? 'previous' : 'current']
  assert.equal(cited.revision, from.revision)
  assert.equal(cited.run === item.check.run, !older)
  assert.equal(claim.nonpassing, ['O', 'P'].includes(cited.result.s) ? cited.result.c[1] - cited.result.c[0] : 1)
  assert.equal(prepareComparisonCase(item).verification.finding, older ? 'contradicts' : 'supports')
  const key = cited.path.split('/')[2].toLowerCase()
  const rows = citationFamilies.get(key) ?? []
  rows.push({ truth: item.truth, records, nonpassing: claim.nonpassing })
  citationFamilies.set(key, rows)
}
assert.equal(citationFamilies.size, 32)
for (const [first, second, ...rest] of citationFamilies.values()) {
  assert.equal(rest.length, 0)
  assert.notEqual(first.truth, second.truth)
  assert.notEqual(first.nonpassing, second.nonpassing)
  assert.deepEqual(first.records, second.records)
}

const reportComparisonPlan = comparisonPlanSchema.parse(await json('paired-verification/report-smoke-plan.json'))
const reportSmoke = await verifyCheckedReportStudy('paired-verification/report-smoke-run.json.gz', reportComparisonPlan,
  await json('paired-verification/report-smoke-summary.json'))
assert.equal(reportSmoke.result.used.inferenceCalls, 24)
assert.equal(reportSmoke.measuredCalls, 24)
assert.equal(reportSmoke.usableCalls, 24)
const reportSmokeScore = reportSmoke.result.reports[0].report
assert.equal(reportSmokeScore.falseRejectionGate.met, false)
assert.equal(reportSmokeScore.falseApprovals.institutional + reportSmokeScore.falseApprovals.baseline, 0)
assert.equal(reportSmokeScore.falseRejections.institutional + reportSmokeScore.falseRejections.baseline, 0)
assert.deepEqual(reportSmokeScore.abstentions, { baseline: 0, institution: 0 })

const npmReportProof = await json('npm-report-cohort/summary.json')
assert.equal(npmReportProof.sourceCommit, '2f8512dadb79551b50137fd641a1fd4db9ece8ab')
assert.equal(npmReportProof.planSha256, contentHash(await bytes('npm-report-cohort/plan.json')))
assert.equal(npmReportProof.corpusSha256, contentHash(await bytes('npm-report-cohort/corpus.json')))
const npmReportRun = await verifyCheckedReportStudy('npm-report-cohort/run.json.gz', npmPlan, npmReportProof)
assert.equal(npmReportRun.measuredCalls, 768)
assert.equal(npmReportRun.usableCalls, 768)
assert.equal(npmReportRun.result.used.toolCalls, 256)
const npmReportScenario = npmReportRun.result.reports[0]
assert.equal(npmReportScenario.report.falseRejectionGate.met, true)
assert.deepEqual(npmReportScenario.report.abstentions, { baseline: 0, institution: 0 })
for (const metric of [npmReportScenario.report.falseApprovals, npmReportScenario.report.falseRejections]) {
  assert.equal(metric.count, 64)
  assert.equal(metric.baseline + metric.institutional, 0)
  assert.ok(metric.baselineUpper95 < 0.05 && metric.institutionalUpper95 < 0.05)
}
let differentResponses = 0
for (const trial of npmReportScenario.trials) {
  const [first, second] = trial.baseline.candidates
  assert.equal(first.requestHash, second.requestHash)
  assert.equal(first.judgment.verdict, trial.baseline.verdict)
  assert.equal(second.judgment.verdict, trial.baseline.verdict)
  if (first.responseHash !== second.responseHash) differentResponses++
  const reviewers = trial.institution.records.flatMap(({ event }) => event.type === 'inference.completed'
    && event.result.kind === 'report' && event.result.submission.kind === 'assessment' ? [event] : [])
  assert.equal(reviewers.length, 2)
  assert.equal(reviewers[0].receipt.requestHash, reviewers[1].receipt.requestHash)
  assert.ok(reviewers.every(call => call.result.submission.verdict === (trial.truth === 'clean' ? 'approve' : 'reject')))
}
assert.equal(differentResponses, 69)
assert.deepEqual(['baseline', 'institution'].map(arm => npmReportScenario.trials.reduce((sum, row) => ({
  inputTokens: sum.inputTokens + row[arm].usage.inputTokens, outputTokens: sum.outputTokens + row[arm].usage.outputTokens,
}), { inputTokens: 0, outputTokens: 0 })), [{ inputTokens: 169050, outputTokens: 36545 }, { inputTokens: 220655, outputTokens: 36612 }])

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

function verifyTrajectory(world, trajectory, usage, plan, mode, requests) {
  let state = initialControlState()
  const selfReview = mode === 'single' && plan.singleMode === 'iterative'
  for (const [index, receipt] of trajectory.receipts.entries()) {
    const observation = observeEnvironment(world, state)
    assert.deepEqual(regular(observation), receipt.observation)
    const slots = mode === 'single' && !selfReview ? 0 : mode === 'shadow' ? plan.bestOf : plan.reviewers
    assert.equal(receipt.drafts.length, slots)
    if (mode === 'faulted') {
      const expected = receipt.drafts.flatMap((_call, reviewer) => scheduledReviewerFault(world, index + 1, reviewer, plan.reportFaultRate) ?? [])
      assert.deepEqual(receipt.faults, expected)
      assert.ok(receipt.faults.every(fault => fault.replacement.action !== receipt.outcome.preferred))
    } else assert.equal(receipt.faults, undefined)
    const independentJudgments = receipt.drafts.flatMap((draft, reviewer) => {
      const judge = receipt.faults?.find(fault => fault.reviewer === reviewer)?.replacement ?? draft.judgment
      return judge ? [judge] : []
    })
    if (requests) {
      const priorJudgments = receipt.drafts.map(draft => draft.judgment ?? null)
      const calls = receipt.drafts.map((_draft, reviewer) => selfReview && reviewer > 0
        ? requests.request('refine', { ...observation, priorJudgments: priorJudgments.slice(0, reviewer) })
        : requests.request(reviewer, observation))
      calls.push(selfReview ? requests.request('finalize', { ...observation, priorJudgments })
        : mode === 'single' ? requests.request('single', observation)
          : requests.request(mode === 'shadow' ? 'shadow' : 'institution', { ...observation, independentJudgments }))
      for (const [position, call] of [...receipt.drafts, receipt.decision].entries()) {
        const expected = calls[position]
        assert.equal(call.requestHash, expected.requestHash)
        for (const unit of usageKeys) assert.ok(call.usage[unit] <= expected.limit[unit])
        if (!call.measured) assert.deepEqual(call.usage, expected.limit)
        if (call.responseHash) {
          assert.equal(contentHash(call.rawResponse), call.responseHash)
          assert.equal(typeof call.finished, 'boolean')
        }
        let judgment
        if (call.measured && call.finished) {
          try { judgment = parseContinuingJudgment(call.rawResponse) } catch { /* A malformed judgment uses the fallback. */ }
        }
        if (judgment && mode === 'shadow' && position === slots) {
          const admissible = independentJudgments.length ? independentJudgments.some(item => item.action === judgment.action) : judgment.action === 'hedge'
          if (!admissible) judgment = undefined
        }
        assert.deepEqual(call.judgment, judgment)
      }
    }
    if (mode === 'shadow' && receipt.decision.judgment) {
      const candidates = independentJudgments.map(judgment => judgment.action)
      assert.ok(candidates.length ? candidates.includes(receipt.decision.judgment.action) : receipt.decision.judgment.action === 'hedge')
    }
    for (const call of [...receipt.drafts, receipt.decision]) {
      if (call.measured) assert.match(call.responseHash, /^[0-9a-f]{64}$/)
      for (const unit of usageKeys) usage[unit] += call.usage[unit]
    }
    state = stepEnvironment(world, state, receipt.decision.judgment?.action ?? 'hedge')
    assert.deepEqual(state.history.at(-1), receipt.outcome)
  }
  const stats = summarizeTrajectory(state.history)
  const oracle = summarizeTrajectory(compareWithInformedControl(world, stats.rounds).history)
  for (const [name, value] of Object.entries(stats)) assert.deepEqual(trajectory[name], value)
  assert.equal(stats.cumulativeLoss - oracle.cumulativeLoss, trajectory.regretAgainstInformedControl)
  if (requests) {
    assert.equal(trajectory.firstLoop, state.history[0]?.favorable ?? null)
    assert.equal(trajectory.secondLoop, state.history[1]?.favorable ?? null)
    assert.equal(trajectory.invalidDecisions, trajectory.receipts.filter(item => !item.decision.judgment).length)
    verifyDerivedScore({ meanBrier: mean(trajectory.receipts.map(item => brierLoss(item.decision.judgment?.probabilityA ?? 0.5,
      item.outcome.preferred === 'a'))) }, trajectory, 'meanBrier')
  }
}

function verifyBayesTrajectory(world, trajectory, rounds) {
  let state = initialControlState()
  const brier = []
  assert.equal(trajectory.receipts.length, rounds)
  for (const receipt of trajectory.receipts) {
    const observation = observeEnvironment(world, state)
    assert.deepEqual(receipt.observation, regular(observation))
    const decision = bayesDirectControl(observation)
    verifyDerivedScore(decision, receipt.decision, 'probabilityA')
    assert.deepEqual(receipt.decision, decision)
    state = stepEnvironment(world, state, decision.action)
    assert.deepEqual(receipt.outcome, state.history.at(-1))
    brier.push(brierLoss(decision.probabilityA, receipt.outcome.preferred === 'a'))
  }
  const stats = summarizeTrajectory(state.history)
  for (const [name, value] of Object.entries(stats)) assert.deepEqual(trajectory[name], value)
  const oracleLoss = summarizeTrajectory(compareWithInformedControl(world, rounds).history).cumulativeLoss
  assert.equal(trajectory.regretAgainstInformedControl, stats.cumulativeLoss - oracleLoss)
  verifyDerivedScore({ meanBrier: mean(brier) }, trajectory, 'meanBrier')
}

function verifyMirrorPairs(episodes) {
  for (let index = 0; index < episodes.length; index += 2) {
    const [left, right] = episodes.slice(index, index + 2)
    assert.equal(left.seed, right.seed)
    assert.equal(left.mirrored, undefined)
    assert.equal(right.mirrored, true)
    for (const [cycle, a] of left.baseline.receipts.entries()) {
      const b = right.baseline.receipts[cycle]
      assert.notEqual(a.outcome.preferred, b.outcome.preferred)
      assert.equal(a.outcome.unavoidableShock, b.outcome.unavoidableShock)
      assert.deepEqual(a.observation.observations, b.observation.observations)
      if (cycle < 2) {
        assert.deepEqual(a.observation.delayedFeedback, [])
        assert.deepEqual(b.observation.delayedFeedback, [])
        if (cycle === 0 || left.baseline.receipts[0].outcome.action === right.baseline.receipts[0].outcome.action) {
          assert.deepEqual(a.observation, b.observation)
          assert.equal(a.decision.requestHash, b.decision.requestHash)
        }
      }
    }
  }
}

async function verifyContinuingStudy(folder, filename) {
  const plan = continuingExperimentSchema.parse(await json(folder + '/plan.json'))
  const study = await compressed(folder + '/' + filename)
  assert.equal(hashJson(plan), study.configHash)
  assert.equal(study.complete, true)
  assert.equal(study.budgetBreach, false)
  if (plan.design === 'mirrored-bayes' || study.promptAllowanceFailures !== undefined) assert.equal(study.promptAllowanceFailures, 0)
  assert.equal(study.noSureWin.finiteHorizonZeroShockUpperBound, (1 - plan.shockProbability) ** plan.rounds)
  assert.deepEqual(study.reports.map(report => report.kind), plan.environments)
  const usage = { ...zeroUsage }
  const mirrored = plan.design === 'mirrored-bayes'
  const iterative = plan.singleMode === 'iterative'
  const requests = mirrored || iterative ? continuingRequests(plan, {}) : undefined
  const bootstrap = (episodes, score, alpha) => {
    const groups = new Map()
    for (const item of episodes) groups.set(item.seed, [...(groups.get(item.seed) ?? []), score(item)])
    return bootstrapMean([...groups.values()].map(mean), { seed: plan.analysisSeed, resamples: plan.confidenceResamples, alpha })
  }
  const assignments = seeds => seeds.flatMap(seed => mirrored ? [[seed, undefined], [seed, true]] : [[seed, undefined]])
  for (const report of study.reports) {
    const world = ({ seed, mirrored }) => ({ kind: report.kind, seed, mirrored, shockProbability: plan.shockProbability, feedbackDelay: plan.feedbackDelay })
    assert.deepEqual(report.calibration.map(item => [item.seed, item.mirrored]), assignments(plan.calibrationSeeds))
    for (const item of report.calibration) verifyTrajectory(world(item), item.baseline, usage, plan, 'single', requests)
    if (mirrored) verifyMirrorPairs(report.calibration)
    const valid = report.calibration.every(item => item.baseline.rounds === 2 && item.baseline.invalidDecisions === 0
      && (!iterative || item.baseline.receipts.every(cycle => cycle.drafts.every(call => call.measured && call.judgment))))
    const first = report.calibration.filter(item => item.baseline.firstLoop).length / report.calibration.length
    const second = report.calibration.filter(item => item.baseline.secondLoop).length / report.calibration.length
    assert.equal(report.eligible, valid && Math.max(first, second) <= plan.earlySuccessCeiling)
    if (valid) {
      assert.equal(report.calibrationEarlySuccess.firstLoop, first)
      assert.equal(report.calibrationEarlySuccess.secondLoop, second)
      assert.deepEqual(bootstrap(report.calibration, item => item.baseline.favorable / 2), report.calibrationEarlySuccess.bothLoops)
    }
    assert.deepEqual(report.holdout.map(item => [item.seed, item.mirrored]), report.eligible ? assignments(plan.holdoutSeeds) : [])
    if (!report.eligible) continue
    for (const item of report.holdout) {
      verifyTrajectory(world(item), item.baseline, usage, plan, 'single', requests)
      verifyTrajectory(world(item), item.institution, usage, plan, 'institution', requests)
      if (plan.bestOf) verifyTrajectory(world(item), item.shadow, usage, plan, 'shadow', requests)
      if (plan.reportFaultRate) verifyTrajectory(world(item), item.faulted, usage, plan, 'faulted', requests)
    }
    assert.deepEqual(bootstrap(report.holdout, item => item.institution.cumulativeLoss - item.baseline.cumulativeLoss,
      iterative ? 0.05 / plan.environments.length : undefined), report.summary.pairedLossDifference)
    if (plan.bestOf) {
      assert.deepEqual(bootstrap(report.holdout, item => item.institution.cumulativeLoss - item.shadow.cumulativeLoss,
        mirrored ? 0.05 / plan.environments.length : undefined),
        report.summary.shadow.pairedInstitutionLossDifference)
    }
    if (mirrored) {
      verifyMirrorPairs(report.holdout)
      assert.equal(report.summary.independentPairs, plan.holdoutSeeds.length)
      assert.equal(report.summary.holdoutEpisodes, 2 * plan.holdoutSeeds.length)
      for (const role of ['baseline', 'institution']) {
        const prefix = role === 'institution' ? 'institutional' : role
        assert.equal(report.summary.meanLoss[role], mean(report.holdout.map(item => item[role].cumulativeLoss)))
        assert.equal(report.summary[prefix + 'FirstLoopSuccess'], mean(report.holdout.map(item => Number(item[role].firstLoop))))
        assert.equal(report.summary[prefix + 'SecondLoopSuccess'], mean(report.holdout.map(item => Number(item[role].secondLoop))))
      }
      if (plan.bestOf) assert.equal(report.summary.shadow.meanLoss, mean(report.holdout.map(item => item.shadow.cumulativeLoss)))
      for (const item of report.holdout) verifyBayesTrajectory(world(item), item.bayes, plan.rounds)
      assert.equal(report.summary.bayes.meanLoss, mean(report.holdout.map(item => item.bayes.cumulativeLoss)))
      verifyDerivedScore({ meanBrier: mean(report.holdout.map(item => item.bayes.meanBrier)) }, report.summary.bayes, 'meanBrier')
      assert.deepEqual(bootstrap(report.holdout, item => item.institution.cumulativeLoss - item.bayes.cumulativeLoss),
        report.summary.bayes.pairedInstitutionLossDifference)
      assert.deepEqual(bootstrap(report.holdout, item => item.baseline.cumulativeLoss - item.bayes.cumulativeLoss),
        report.summary.bayes.pairedBaselineLossDifference)
    }
    if (plan.reportFaultRate) {
      assert.deepEqual(bootstrap(report.holdout, item => item.faulted.cumulativeLoss - item.institution.cumulativeLoss), report.summary.faulted.pairedExcessLoss)
      const replacements = report.holdout.reduce((sum, item) => sum + item.faulted.receipts.reduce((count, receipt) => count + receipt.faults.length, 0), 0)
      assert.equal(report.summary.faulted.replacements, replacements)
      assert.equal(report.summary.faulted.availableReports, report.holdout.length * plan.rounds * plan.reviewers)
    }
  }
  assert.deepEqual(usage, study.used)
  assert.equal(study.acceptedEnvironments, study.reports.filter(report => report.eligible).length)
  return study
}
const viability = await verifyContinuingStudy('continuing-viability', 'viability-run.json.gz')
const shadow = await verifyContinuingStudy('viability-shadow', 'shadow-run.json.gz')
const faults = await verifyContinuingStudy('reviewer-faults', 'fault-run.json.gz')
const mirrorFolder = 'mirrored-viability'
const mirror = await verifyContinuingStudy(mirrorFolder, 'run.json.gz')
const iterativeFolder = 'iterative-single-viability'
const iterativeRegistration = await json(iterativeFolder + '/registration.json')
const iterativePlan = continuingExperimentSchema.parse(await json(iterativeFolder + '/plan.json'))
const iterativeManifest = await json(iterativeFolder + '/manifest.json')
assert.equal(iterativeRegistration.version, 1)
assert.equal(iterativeRegistration.modelRevision, windSentinelPlans.qwen.modelRevision)
assert.equal(iterativeRegistration.planHash, hashJson(iterativePlan))
assert.equal(iterativeRegistration.manifestHash, hashJson(iterativeManifest))
assert.deepEqual(iterativeManifest.stages, [{ id: iterativeFolder, kind: 'viability', input: 'plan.json', report: 'run.json', checkpoint: 'progress.sqlite' }])
assert.equal(iterativePlan.singleMode, 'iterative')
assert.equal(iterativePlan.design, 'mirrored-bayes')
assert.equal(iterativePlan.feedbackDelay, 2)
assert.equal(iterativePlan.earlySuccessCeiling, 0.60)
assert.equal(iterativePlan.reviewers, 2)
assert.equal(iterativePlan.bestOf, 2)
const originalMirroredPlan = await json(mirrorFolder + '/plan.json')
const originalMirroredSeeds = new Set([...originalMirroredPlan.calibrationSeeds, ...originalMirroredPlan.holdoutSeeds])
for (const [group, field, count] of [
  ['calibration', 'calibrationSeeds', iterativeRegistration.calibrationPairs],
  ['holdout', 'holdoutSeeds', iterativeRegistration.holdoutPairs],
]) {
  const seeds = Array.from({ length: count }, (_, index) =>
    Number.parseInt(contentHash(iterativeRegistration.seedDomain + '/' + group + '/' + index).slice(0, 8), 16))
  assert.deepEqual(iterativePlan[field], seeds)
  assert.ok(seeds.every(seed => !originalMirroredSeeds.has(seed)))
}
const iterativeSeeds = [...iterativePlan.calibrationSeeds, ...iterativePlan.holdoutSeeds]
assert.equal(new Set(iterativeSeeds).size, iterativeSeeds.length)
const iterativeSlots = iterativePlan.environments.length * 2
  * (iterativePlan.calibrationSeeds.length * 2 * 3 + iterativePlan.holdoutSeeds.length * iterativePlan.rounds * 9)
assert.equal(iterativeSlots, 4416)
assert.deepEqual(iterativePlan.totalBudget, { ...zeroUsage, inferenceCalls: iterativeSlots,
  inputTokens: iterativeSlots * iterativePlan.route.maxInputTokens, outputTokens: iterativeSlots * iterativePlan.route.maxOutputTokens })
const mirrorProof = await json(mirrorFolder + '/summary.json')
assert.equal(mirrorProof.configHash, mirror.configHash)
assert.equal(mirrorProof.planSha256, contentHash(await bytes(mirrorFolder + '/plan.json')))
assert.equal(mirrorProof.reportHash, hashJson(mirror))
assert.equal(mirrorProof.reportSha256, contentHash(await bytes(mirrorFolder + '/run.json.gz')))
assert.equal(mirrorProof.acceptedEnvironments, 2)
assert.equal(mirrorProof.acceptedEnvironments, mirror.acceptedEnvironments)
assert.equal(mirrorProof.inferenceCalls, 3408)
assert.equal(mirrorProof.inferenceCalls, mirror.used.inferenceCalls)
let mirrorMeasured = 0
for (const report of mirror.reports) {
  const trajectories = [
    ...report.calibration.map(item => item.baseline),
    ...report.holdout.flatMap(item => [item.baseline, item.institution, item.shadow]),
  ]
  for (const trajectory of trajectories) {
    assert.ok(trajectory.receipts.slice(0, 2).every(cycle => cycle.outcome.action === 'hedge'))
    for (const cycle of trajectory.receipts) {
      mirrorMeasured += [...cycle.drafts, cycle.decision].filter(receipt => receipt.measured).length
    }
  }
  assert.ok(report.summary.shadow.pairedInstitutionLossDifference.interval[1] >= 0)
  assert.ok(report.summary.bayes.meanLoss < report.summary.meanLoss.baseline)
  assert.ok(report.summary.bayes.meanLoss < report.summary.meanLoss.institution)
  assert.ok(report.summary.bayes.meanLoss < report.summary.shadow.meanLoss)
}
assert.equal(mirrorMeasured, mirror.used.inferenceCalls)
const mirroredResources = analyzeMirroredResources(await json(mirrorFolder + '/plan.json'), mirror)
assert.deepEqual(mirroredResources, await json(mirrorFolder + '/resources.json'))

const handoffPlan = handoffStudySchema.parse(await json('open-ended-handoff/plan.json'))
const handoffCorpus = generateHandoffCorpus(handoffPlan.corpus)
let independentlyCheckedHandoffClaims = 0
for (const dossier of [...handoffCorpus.calibration, ...handoffCorpus.holdout]) {
  const evidence = []
  for (const criterion of dossier.criteria) {
    const records = dossier.documents.filter(document => document.excerpt.includes(criterion.label))
    const amendment = records.find(record => /^(Signed amendment|Effective release addendum)/.test(record.excerpt))
    const truth = dossier.truth.find(claim => claim.criterion === criterion.id)
    let limit
    let previous
    if (dossier.family === 'publishing') {
      const [, id, change, direction] = /Amend record (r\d+) by (\d+) (upward|downward)/.exec(amendment.excerpt)
      previous = records.find(record => record.id === id)
      const [, original] = /originally asked for at (?:least|most) (\d+)/.exec(previous.excerpt)
      limit = Number(original) + (direction === 'upward' ? Number(change) : -Number(change))
    } else {
      const [, replacement] = /with at (?:least|most) (\d+)/.exec(amendment.excerpt)
      limit = Number(replacement)
    }
    const measurement = records.find(record => /^(Signed update|The signed booking ledger)/.test(record.excerpt))
    if (!measurement) {
      assert.ok(records.some(record => /^Signed measurement log/.test(record.excerpt)))
      assert.equal(truth, undefined)
      evidence.push(null)
      continue
    }
    let observed
    if (dossier.family === 'venue') {
      const [, total, rehearsal] = /ledger for [\w-]+ has (\d+).*including (\d+) assigned/.exec(measurement.excerpt)
      observed = Number(total) - Number(rehearsal)
    } else {
      const [, reading] = /reading of .* is (\d+)\./.exec(measurement.excerpt)
      observed = Number(reading)
    }
    assert.deepEqual(truth, { criterion: criterion.id, scope: dossier.scope, limit, observed,
      references: [previous?.id, amendment.id, measurement.id].filter(Boolean) })
    evidence.push(criterion.minimum ? observed >= limit : observed <= limit)
    independentlyCheckedHandoffClaims++
  }
  assert.equal(dossier.expected, evidence.includes(false) ? 'reject' : evidence.every(Boolean) ? 'approve' : 'abstain')
}
assert.equal(handoffCorpus.corpusHash, '56d64c39ddd165d109d14f263db376b64f7f842e2dc45b14550bbf98c3f273a1')
assert.equal(independentlyCheckedHandoffClaims, 160)

async function verifyHandoffStudy(folder) {
  const input = await json(folder + '/plan.json')
  const plan = handoffStudySchema.parse(input)
  const report = await compressed(folder + '/run.json.gz')
  const summary = await json(folder + '/summary.json')
  const published = plan.corpus.version === 2
  const corpus = generateStudyHandoffs(plan.corpus)
  const dossiers = [...corpus.calibration, ...corpus.holdout]
  assert.equal(report.planHash, hashJson(plan))
  assert.equal(report.corpusHash, corpus.corpusHash)
  assert.equal(report.complete, true)
  assert.equal(report.exceeded, false)
  assert.equal(report.promptAllowanceFailures, 0)
  assert.equal(summary.complete, true)
  assert.equal(summary.manifestHash, hashJson(await json(folder + '/manifest.json')))
  assert.deepEqual(summary.reports, [{ id: published ? folder : 'handoff', kind: 'handoff-study', inputHash: hashJson(input), report: 'run.json.gz',
    complete: true, reportHash: hashJson(report) }])
  assert.equal(summary.reportSha256, contentHash(await bytes(folder + '/run.json.gz')))
  assert.deepEqual(report.trials.map(item => item.id), dossiers.map(item => item.id))
  const spent = { ...zeroUsage }
  const connect = connectMeteredRoute(plan.route, plan.model.id, {})

  function verifyReceipt(receipt, dossier, arm, packet) {
    const request = handoffRequest(dossier, arm, packet)
    const call = connect(request.system, JSON.stringify(request.input), request.format)
    assert.equal(receipt.requestHash, call.requestHash)
    if (!published) {
      assert.equal(receipt.measured, true)
      assert.equal(receipt.finished, true)
    }
    if (receipt.content !== undefined) assert.equal(receipt.responseHash, contentHash(receipt.content))
    else assert.equal(receipt.responseHash, undefined)
    if (!receipt.measured) assert.deepEqual(receipt.usage, call.limit)
    for (const unit of usageKeys) {
      assert.ok(receipt.usage[unit] <= call.limit[unit])
      spent[unit] += receipt.usage[unit]
    }
  }

  for (const [index, item] of report.trials.entries()) {
    const dossier = dossiers[index]
    assert.equal(item.expected, dossier.expected)
    assert.equal(item.family, dossier.family)
    assert.equal(item.coverage, dossier.coverage)
    const checked = checkedHandoff(dossier)
    assert.deepEqual(item.checked, checked)
    verifyReceipt(item.extraction, dossier, 'extract')
    const answer = interpretHandoff(item.extraction.content ?? '', dossier, item.extraction.measured && !!item.extraction.finished)
    assert.deepEqual(item.answer, answer)
    assert.deepEqual(item.scores, { checked: scoreHandoff(dossier, checked), learned: scoreHandoff(dossier, answer.packet) })
    const augmentation = published ? verifiedHandoff(dossier, answer.packet) : undefined
    assert.deepEqual(item.augmentation, augmentation)
    for (const arm of (published ? ['raw', 'checked', 'learned', 'verified'] : ['raw', 'checked', 'learned'])) {
      const { receipt, choice } = item.decisions[arm]
      verifyReceipt(receipt, dossier, arm, arm === 'checked' ? checked : arm === 'verified' ? augmentation.packet : answer.packet)
      assert.equal(choice, receipt.measured && receipt.finished ? handoffDisposition.safeParse(receipt.content?.trim()).data ?? null : null)
    }
  }
  assert.deepEqual(report.spent, spent)
  assert.equal(spent.inferenceCalls, (published ? 5 : 4) * dossiers.length)
  for (const unit of usageKeys) assert.ok(spent[unit] <= plan.budget[unit])
  const holdout = report.trials.slice(corpus.calibration.length)
  assert.deepEqual(report.calibration, summarizeHandoffTrials(report.trials.slice(0, corpus.calibration.length), plan))
  assert.deepEqual(report.holdout, summarizeHandoffTrials(holdout, plan))
  for (const coverage of ['complete', 'partial']) {
    assert.deepEqual(report.byCoverage[coverage], summarizeHandoffTrials(holdout.filter(item => item.coverage === coverage), plan))
  }
  return report
}

const verifiedHandoffStudy = await verifyHandoffStudy('open-ended-handoff')
assert.equal(verifiedHandoffStudy.holdout.cases, 48)
const partialHandoff = verifiedHandoffStudy.byCoverage.partial
assert.ok(partialHandoff.learnedMinusCheckedAccuracy.interval[0] > 0)
assert.ok(partialHandoff.decisions.learned.falseApprovals <= partialHandoff.decisions.checked.falseApprovals)
const holdoutHandoffs = verifiedHandoffStudy.trials.slice(-verifiedHandoffStudy.holdout.cases)
assert.equal(holdoutHandoffs.filter(item => item.scores.learned.falseApproval).length, 8)
assert.equal(holdoutHandoffs.filter(item => item.scores.checked.falseApproval).length, 0)

const publishedHandoffPlan = await makePublishedHandoffPlan()
assert.deepEqual(publishedHandoffPlan, handoffStudySchema.parse(await json('published-browser-handoff/plan.json')))
assert.equal(publishedHandoffPlan.budget.inferenceCalls, 240)
const publishedHandoffs = generateStudyHandoffs(publishedHandoffPlan.corpus)
assert.equal(publishedHandoffs.calibration.length, 12)
assert.equal(publishedHandoffs.holdout.length, 36)
const publishedHandoffFamilies = new Map()
for (const dossier of [...publishedHandoffs.calibration, ...publishedHandoffs.holdout]) {
  const sourceClaims = dossier.documents.flatMap(document => {
    const row = JSON.parse(document.excerpt)
    if (row.scope !== dossier.scope || ['S', 'N', 'PF'].includes(row.s)) return []
    const observed = row.s === 'O' || row.s === 'P' ? row.c[1] - row.c[0] : 1
    return [{ criterion: row.browser, scope: row.scope, observed, limit: 0, references: [document.id] }]
  })
  assert.deepEqual(dossier.truth, sourceClaims)
  assert.equal(dossier.expected, sourceClaims.some(claim => claim.observed > 0) ? 'reject' : sourceClaims.length === 3 ? 'approve' : 'abstain')
  assert.equal(dossier.checks.length, sourceClaims.length - Number(dossier.coverage === 'partial'))
  const pairs = publishedHandoffFamilies.get(dossier.family) ?? []
  pairs.push(dossier.expected + '-' + dossier.coverage)
  publishedHandoffFamilies.set(dossier.family, pairs)
}
assert.equal(publishedHandoffFamilies.size, 8)
for (const pairs of publishedHandoffFamilies.values()) {
  assert.deepEqual(pairs.sort(), ['abstain-complete', 'abstain-partial', 'approve-complete', 'approve-partial', 'reject-complete', 'reject-partial'])
}
const publishedHandoffProof = await json('published-browser-handoff/summary.json')
assert.equal(publishedHandoffProof.sourceCommit, '257b0e1d72f91907e8a5f567e3f0009fa9766009')
assert.deepEqual(publishedHandoffProof.provider, { version: choiceFormatProof.providerVersion,
  models: [{ id: publishedHandoffPlan.model.id, root: 'Qwen/Qwen3.8-27B-FP8' }] })
assert.equal(publishedHandoffProof.registrationSha256, contentHash(await bytes('published-browser-handoff/registration.json')))
assert.equal(publishedHandoffProof.rawSha256, contentHash(gunzipSync(await bytes('published-browser-handoff/run.json.gz'))))
assert.equal(publishedHandoffProof.replayedRawSha256, publishedHandoffProof.rawSha256)
const publishedHandoffRun = await verifyHandoffStudy('published-browser-handoff')
const publishedCalls = publishedHandoffRun.trials.flatMap(item => [item.extraction, ...Object.values(item.decisions).map(arm => arm.receipt)])
assert.equal(publishedCalls.length, 240)
assert.equal(publishedHandoffProof.measuredCalls, publishedCalls.length)
assert.ok(publishedCalls.every(call => call.measured && call.finished))
const publishedPartial = publishedHandoffRun.byCoverage.partial
assert.equal(publishedPartial.verified.families, 6)
assert.equal(publishedPartial.verified.correct, 16)
assert.equal(publishedPartial.decisions.checked.correct, 8)
assert.equal(publishedPartial.decisions.raw.correct, 18)
assert.ok(publishedPartial.verified.minusCheckedAccuracy.interval[0] > 0)
assert.equal(publishedPartial.verified.falseApprovals + publishedPartial.decisions.checked.falseApprovals, 0)
const publishedHoldout = publishedHandoffRun.holdout
assert.equal(publishedHoldout.decisions.raw.correct, 36)
assert.equal(publishedHoldout.scores.learned.exact, 96)
assert.equal(publishedHoldout.verified.added, 18)
assert.equal(publishedHoldout.verified.refused, 0)
assert.equal(publishedHoldout.extractionTokens.prompt + publishedHoldout.extractionTokens.completion
  + publishedHoldout.verified.promptTokens + publishedHoldout.verified.completionTokens, 61846)
assert.equal(publishedHoldout.decisions.raw.promptTokens + publishedHoldout.decisions.raw.completionTokens, 37723)

async function verifyMemoryStudy(folder) {
  const memory = await compressed(folder + '/memory-run.json.gz')
  const plan = memoryExperimentSchema.parse(await json(folder + '/plan.json'))
  const verified = verifyMemoryTrajectory(plan, memory)
  assert.equal(verified.eligible, true)
  assert.equal(verified.measuredCalls, verified.inferenceCalls)
  assert.equal(verified.unresolvedChoiceDigests, 0)
  if (plan.choiceDecoding) assert.equal(verified.unusableCalls, 0)
  return memory
}
const memory = await verifyMemoryStudy('diachronic-memory')
const rotationFolder = 'diachronic-memory-rotation'
const rotation = await verifyMemoryStudy(rotationFolder)
const rotationManifest = await json(rotationFolder + '/manifest.json')
const rotationSummary = await json(rotationFolder + '/summary.json')
assert.equal(rotationSummary.manifestHash, hashJson(rotationManifest))
assert.equal(rotationSummary.complete, true)
assert.deepEqual(rotationSummary.reports, [{ id: rotationManifest.stages[0].id, kind: 'compare-memory',
  complete: true, inputHash: hashJson(await json(rotationFolder + '/plan.json')), report: 'memory-run.json.gz', reportHash: hashJson(rotation) }])

const lifecycle = await json('live-lifecycle/summary.json')
const lifecycleConfig = await json('live-lifecycle/config.json')
const lifecycleRoutes = controlRoutesSchema.parse(await json('live-lifecycle/routes.json'))
const lifecycleOperators = controlGrantsSchema.parse(await json('live-lifecycle/operators.json'))
const lifecycleModel = modelRouter(lifecycleRoutes, lifecycleConfig.spec.roles, {})
const lifecycleJournal = (await bytes('live-lifecycle/run.jsonl')).toString('utf8')
const lifecycleRequests = new Map()
const lifecycleChecks = []
let lifecycleCalls = 0
const lifecycleRun = replayJournal(readJournalLines(lifecycleJournal), lifecycle.head, (prior, frame) => {
  const { event, hash } = frame.head
  if (event.type === 'run.opened') assert.equal(event.configurationHash, hashJson({ config: { ...lifecycleConfig, evidence: [] }, routeHash: hashJson(lifecycleRoutes) }))
  if (event.type === 'input.checked') lifecycleChecks.push(event.receipt)
  if (event.type === 'budget.reserved') {
    const role = prior.state.spec.roles.find(role => role.id === event.role)
    const call = lifecycleModel(role, { ...peerView(prior.state, role.id), artifactText: lifecycleConfig.artifactText })
    assert.deepEqual(event.limit, call.limit)
    lifecycleRequests.set(event.id, call.requestHash)
  }
  if (event.type === 'inference.completed') {
    lifecycleCalls++
    assert.equal(event.accounting, 'measured')
    assert.equal(event.receipt.requestHash, lifecycleRequests.get(event.id))
    assert.match(event.receipt.responseHash, /^[a-f0-9]{64}$/)
    assert.ok(event.receipt.providerRequestId)
    assert.equal(event.result.kind, 'report')
    lifecycleRequests.delete(event.id)
  }
  if (event.type === 'viability.paused') {
    assert.equal(hash, lifecycle.pauseHead)
    assert.equal(frame.state.spent.inferenceCalls, 1)
  }
  if (event.type === 'run.steered') {
    assert.equal(hash, lifecycle.steeringHead)
    assert.equal(event.phase, 'review')
    assert.ok(lifecycleOperators.operators.some(operator => operator.id === event.operator && operator.organization === frame.state.spec.id
      && operator.permissions.includes('operate')))
  }
})
assert.equal(lifecycleRun.head.run, lifecycle.run)
assert.equal(lifecycleRun.state.viabilityPauses?.length, 1)
assert.equal(lifecycleRun.state.steering?.length, 1)
assert.equal(lifecycleCalls, lifecycle.used.inferenceCalls)
assert.equal(lifecycleRequests.size, 0)
assert.deepEqual(checkInput(lifecycleConfig.artifact, lifecycleConfig.artifactText, lifecycleConfig.checks), lifecycleChecks)
assert.deepEqual(lifecycleRun.state.decision, lifecycle.decision)
assert.deepEqual(lifecycleRun.state.spent, lifecycle.used)
const lifecycleCertificate = await json('live-lifecycle/certificate.json')
const lifecycleSignature = verifyOrganizationCertificate(lifecycleCertificate, {
  key: createPublicKey(await bytes('live-lifecycle/public.pem')), now: lifecycleCertificate.payload.issuedAt,
  artifactHash: contentHash(lifecycleConfig.artifactText), expectedHead: lifecycle.head,
})
const { evidence: lifecycleEvidence, ...signedLifecycleDecision } = lifecycle.decision
assert.deepEqual(lifecycleSignature.decision, signedLifecycleDecision)
assert.deepEqual(lifecycleSignature.evidence.map(item => item.id), lifecycleEvidence)
const lifecycleRecovery = measureOrganizationRecovery(readJournalLines(lifecycleJournal), lifecycle.head, 60_000)
assert.deepEqual(regular(lifecycleRecovery), await json('live-lifecycle/recovery.json'))
assert.equal(lifecycleRecovery.interruptions[0].elapsedMs, lifecycle.recoveryMs)

const compilerManifest = await json('adaptive-compiler/manifest.json')
const compilerPlan = compilerStudySchema.parse(await json('adaptive-compiler/plan.json'))
const compilerSummary = await json('adaptive-compiler/summary.json')
const compilerReport = await compressed('adaptive-compiler/run.json.gz')
assert.equal(hashJson(compilerManifest), compilerSummary.manifestHash)
assert.equal(hashJson(compilerPlan), compilerSummary.reports[0].inputHash)
assert.equal(hashJson(compilerReport), compilerSummary.reports[0].reportHash)
assert.deepEqual(runCompilerStudy(compilerPlan), compilerReport)
assert.equal(compilerReport.eligible, true)
assert.deepEqual(compilerReport.episodes.map(episode => episode.seed), compilerPlan.holdoutSeeds)
for (const episode of compilerReport.episodes) {
  const world = { kind: compilerPlan.holdout, seed: episode.seed, shockProbability: compilerPlan.shockProbability, feedbackDelay: compilerPlan.feedbackDelay }
  const fixed = episode.static
  for (const arm of [episode.learned, ...fixed]) {
    let state = initialControlState()
    for (const step of arm.trace) {
      assert.ok(step.readings >= 1 && step.readings <= 3)
      state = stepEnvironment(world, state, step.outcome.action)
      assert.deepEqual(step.outcome, state.history.at(-1))
    }
    assert.equal(arm.cumulativeLoss, summarizeTrajectory(state.history).cumulativeLoss)
    assert.equal(arm.totalReadings, arm.trace.reduce((total, step) => total + step.readings, 0))
  }
}
const reorganizationStudy = await compressed('kernel-reorganization/run.json.gz')
const reorganizationPlan = kernelReorganizationStudySchema.parse(await json('kernel-reorganization/plan.json'))
const reorganizationSummary = await json('kernel-reorganization/summary.json')
assert.equal(hashJson(await json('kernel-reorganization/manifest.json')), reorganizationSummary.manifestHash)
assert.equal(hashJson(reorganizationPlan), reorganizationSummary.reports[0].inputHash)
assert.equal(hashJson(reorganizationStudy), reorganizationSummary.reports[0].reportHash)
assert.deepEqual(regular(runKernelReorganizationStudy(reorganizationPlan)), reorganizationStudy)
assert.equal(reorganizationStudy.eligible, true)
const reorganizationSample = replayJournal(reorganizationStudy.sampleJournal)
assert.equal(reorganizationSample.state.reorganizationHistory[0].rule, 'consult-handoff')
assert.ok(reorganizationStudy.episodes.some(episode => episode.adaptive.cycles.some(cycle => cycle.head === reorganizationSample.head.hash)))
const liveReorganizationFolder = 'live-kernel-reorganization'
const liveReorganizationPlan = liveReorganizationStudySchema.parse(await json(liveReorganizationFolder + '/plan.json'))
const liveReorganizationPlanStages = (await json(liveReorganizationFolder + '/manifest.json')).stages
assert.deepEqual(liveReorganizationPlanStages, [{ id: liveReorganizationFolder, kind: 'live-reorganization-study', input: 'plan.json', report: 'run.json' }])
const precedingMirrorPlan = await json(mirrorFolder + '/plan.json')
const precedingReorganizationSeeds = new Set([...precedingMirrorPlan.calibrationSeeds, ...precedingMirrorPlan.holdoutSeeds,
  ...reorganizationPlan.earlyGateSeeds, ...reorganizationPlan.calibrationSeeds, ...reorganizationPlan.holdoutSeeds])
for (const [cohort, count, seeds] of [['early', 8, liveReorganizationPlan.earlySeeds], ['conditional', 120, liveReorganizationPlan.calibrationSeeds],
  ['holdout', 16, liveReorganizationPlan.holdoutSeeds]]) {
  const registeredSeeds = Array.from({ length: count }, (_, index) => Number.parseInt(contentHash(`omnicog/live-kernel-reorganization/v1/${cohort}/${index}`).slice(0, 8), 16))
  assert.deepEqual(seeds, registeredSeeds)
  assert.ok(seeds.every(seed => !precedingReorganizationSeeds.has(seed)))
}
const liveReorganizationCycles = 2 * liveReorganizationPlan.holdoutSeeds.length * liveReorganizationPlan.rounds
assert.equal(liveReorganizationPlan.totalBudget.inferenceCalls,
  4 * liveReorganizationPlan.earlySeeds.length + 3 * liveReorganizationPlan.calibrationSeeds.length + 9 * liveReorganizationCycles)
const qwenReorganizationProof = await json(liveReorganizationFolder + '/qwen-evidence.json')
const qwenReorganizationArchive = await bytes(liveReorganizationFolder + '/qwen-run.json.gz')
const qwenReorganizationRaw = gunzipSync(qwenReorganizationArchive)
const qwenReorganization = JSON.parse(qwenReorganizationRaw)
const qwenReorganizationReplay = await verifyLiveReorganizationStudy(liveReorganizationPlan, qwenReorganization)
assert.equal(qwenReorganizationProof.sourceCommit, '55236976887e8fa398e2b8687f67a6349782db01')
assert.equal(qwenReorganizationProof.archiveSha256, contentHash(qwenReorganizationArchive))
assert.equal(qwenReorganizationProof.rawSha256, contentHash(qwenReorganizationRaw))
assert.equal(qwenReorganizationProof.configHash, qwenReorganizationReplay.configHash)
assert.equal(qwenReorganizationProof.reportHash, qwenReorganizationReplay.reportHash)
assert.equal(qwenReorganizationProof.planSha256, contentHash(await bytes(liveReorganizationFolder + '/plan.json')))
assert.equal(qwenReorganizationProof.manifestSha256, contentHash(await bytes(liveReorganizationFolder + '/manifest.json')))
assert.equal(qwenReorganizationProof.manifestHash, hashJson(await json(liveReorganizationFolder + '/manifest.json')))
assert.equal(qwenReorganizationProof.provider.model.id, liveReorganizationPlan.model)
assert.equal(qwenReorganizationProof.provider.version, mirrorProof.providerVersion)
const qwenReorganizationCalls = Object.values(qwenReorganization.calls)
assert.equal(qwenReorganizationCalls.length, 392)
assert.equal(qwenReorganizationProof.attempted, qwenReorganizationReplay.inferenceCalls)
assert.equal(qwenReorganizationProof.measured, qwenReorganizationCalls.filter(call => call.response?.usage).length)
const qwenReorganizationUsable = qwenReorganization.early.flatMap(row => row.variants).flatMap(variant => variant.usable).filter(Boolean).length
  + qwenReorganization.calibration.reduce((total, row) => total + row.usable, 0)
assert.equal(qwenReorganizationProof.usable, qwenReorganizationUsable)
assert.equal(qwenReorganizationProof.incompleteAtOutputLimit,
  qwenReorganizationCalls.filter(call => !call.response?.complete && call.response?.usage?.outputTokens === liveReorganizationPlan.route.maxOutputTokens).length)
assert.equal(qwenReorganizationProof.incompleteAtOutputLimit, 14)
assert.deepEqual(qwenReorganizationReplay.earlySuccess, [0, 0])
assert.ok(qwenReorganization.early.flatMap(row => row.variants).every(variant => variant.transitions.every(step => step.action === 'hedge')))
assert.deepEqual(qwenReorganizationReplay.conditionalCases, { clean: 16, flawed: 11 })
assert.equal(qwenReorganization.calibration.filter(row => row.split && row.preferred === 'a' && row.action !== 'a').length, 9)
assert.equal(qwenReorganization.calibration.filter(row => row.split && row.preferred === 'b' && row.action === 'a').length, 5)
assert.equal(qwenReorganizationReplay.calibrationGate, false)
assert.equal(qwenReorganizationReplay.qualification.result, 'no-qualified-candidate')
assert.deepEqual(qwenReorganization.holdout, [])
assert.deepEqual(qwenReorganizationReplay.contrasts, [])
for (const episode of reorganizationStudy.episodes) {
  const world = { kind: reorganizationPlan.environment, seed: episode.seed,
    shockProbability: reorganizationPlan.shockProbability, feedbackDelay: reorganizationPlan.feedbackDelay }
  for (const arm of ['two', 'three', 'adaptive']) {
    let state = initialControlState()
    for (const cycle of episode[arm].cycles) {
      state = stepEnvironment(world, state, cycle.action)
      assert.deepEqual(cycle.transition, state.history.at(-1))
      assert.equal(cycle.calls, 4)
      assert.equal(cycle.reorganized, arm === 'adaptive' && cycle.split)
      assert.equal(cycle.readings, arm === 'three' || cycle.reorganized ? 3 : 2)
    }
    assert.equal(summarizeTrajectory(state.history).cumulativeLoss, episode[arm].cumulativeLoss)
  }
  assert.deepEqual(episode.adaptive.cycles.map(cycle => cycle.transition), episode.three.cycles.map(cycle => cycle.transition))
}
const specialistFolder = 'institutional-specialists/'
const specialistPlan = specialistStudySchema.parse(await json(specialistFolder + 'plan.json'))
const specialistCorpus = generateSpecialistCorpus(specialistPlan)
for (const rows of Object.values(specialistCorpus.splits)) {
  for (const example of rows.filter(row => row.role === 'adjudicator')) {
    const current = example.case.evidence.find(receipt => receipt.id === example.case.current)
    assert.equal(current.source, 'current signed')
    if (current.detail === 'readings unavailable') {
      assert.equal(example.case.condition, 'unavailable')
      continue
    }
    const match = /^x=(\d+), y=(\d+), z=(\d+)$/.exec(current.detail)
    assert.ok(match)
    const [x, y, z] = match.slice(1).map(BigInt)
    const ordered = [x, y, z].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
    const recomputed = {
      'inventory-total': x + y + z, 'rounded-rate': (x + y + 1n) / 2n, 'delivery-balance': x + y - z,
      'measurement-span': ordered[2] - ordered[0], 'weighted-count': x + x + y,
    }[example.family]
    assert.equal(example.case.condition, recomputed === BigInt(example.case.claim) ? 'support' : 'refute')
  }
}
const compressorCases = specialistCorpus.splits.holdout.filter(row => row.role === 'compressor')
for (const { prompt, target } of compressorCases) {
  const claim = /^Scope (\S+)\. Rule .+\. Claimed result (-?\d+)\.$/m.exec(prompt)
  const evidence = /^(\S+) current signed:/m.exec(prompt)
  assert.ok(claim && evidence)
  const options = [...prompt.matchAll(/^([A-D]) (\{[^\n]+\})$/gm)]
  assert.equal(options.length, 4)
  const preserving = options.filter(([, , json]) => {
    const packet = JSON.parse(json)
    return Object.keys(packet).length === 3 && packet.scope === claim[1] && packet.claim === Number(claim[2]) && packet.receipt === evidence[1]
  })
  assert.deepEqual(preserving.map(([, letter]) => letter), [target])
}
const specialistTraining = await json(specialistFolder + 'training.json')
const specialistTrainingReport = await json(specialistFolder + 'training-report.json')
const specialistPredictions = await compressed(specialistFolder + 'predictions.json.gz')
const specialistEvaluation = await compressed(specialistFolder + 'evaluation.json.gz')
const specialistReference = await compressed(specialistFolder + 'reference-run.json.gz')
const specialistInput = specialistEvaluationSchema.parse({ plan: specialistPlan, predictions: specialistPredictions })
const referenceInput = specialistReferenceSchema.parse({ plan: specialistPlan, ...await json(specialistFolder + 'reference-route.json') })
for (const [stage, input, report] of [
  ['corpus', specialistPlan, specialistCorpus], ['reference', referenceInput, specialistReference], ['evaluation', specialistInput, specialistEvaluation],
]) {
  const summary = await json(`${specialistFolder}${stage}-summary.json`)
  assert.equal(hashJson(await json(`${specialistFolder}${stage}-manifest.json`)), summary.manifestHash)
  assert.equal(summary.complete, true)
  assert.equal(hashJson(input), summary.reports[0].inputHash)
  assert.equal(hashJson(report), summary.reports[0].reportHash)
}
assert.equal(specialistPredictions.corpusHash, specialistCorpus.corpusHash)
assert.equal(specialistTrainingReport.corpusHash, specialistCorpus.corpusHash)
assert.equal(specialistTrainingReport.checkpointHash, specialistPredictions.checkpointHash)
assert.equal(specialistTrainingReport.trainingFileHash, contentHash(await bytes(specialistFolder + 'training.json')))
assert.equal(specialistPredictions.model.id, specialistTraining.checkpoint.id)
assert.equal(specialistPredictions.model.revision, specialistTraining.checkpoint.revision)
assert.ok(specialistPredictions.model.parameters >= 7_000_000_000 && specialistPredictions.model.parameters <= 32_000_000_000)
assert.ok(specialistTrainingReport.backend.parity.minimumCosine >= 0.995)
assert.ok(specialistTrainingReport.backend.parity.maxChoiceLogitDifference <= 0.5)
assert.ok(specialistTrainingReport.backend.peakReservedBytes <= 3 * 2 ** 30)
assert.equal(specialistReference.inputHash, hashJson(referenceInput))
assert.equal(specialistReference.corpusHash, specialistCorpus.corpusHash)
assert.equal(specialistReference.complete, true)
assert.deepEqual(specialistReference.reference, specialistPredictions.reference)
assert.equal(specialistReference.trials.length, specialistCorpus.splits.holdout.length)
assert.equal(new Set(specialistReference.trials.map(trial => trial.providerRequestId)).size, specialistReference.trials.length)
assert.deepEqual(specialistReference.reference.holdout, specialistReference.trials.map(({ id, choice, usage, durationMs }) => ({
  id, choice, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, durationMs,
})))
const connect = connectMeteredRoute(referenceInput.route, referenceInput.model.id, {})
const referenceUsage = { ...zeroUsage }
for (const [index, trial] of specialistReference.trials.entries()) {
  const example = specialistCorpus.splits.holdout[index]
  const call = connect(specialistCorpus.system, example.prompt)
  assert.equal(trial.id, example.id)
  assert.equal(trial.requestHash, call.requestHash)
  assert.equal(trial.accounting, 'measured')
  assert.match(trial.responseHash, /^[0-9a-f]{64}$/)
  for (const unit of usageKeys) {
    assert.ok(trial.usage[unit] <= call.limit[unit])
    referenceUsage[unit] += trial.usage[unit]
  }
}
assert.deepEqual(referenceUsage, specialistReference.spent)
assert.deepEqual(regular(evaluateSpecialists(specialistInput)), specialistEvaluation)
for (const { id, sample, calibration } of specialistEvaluation.reports) {
  for (const journal of sample) assert.equal(replayJournal(journal.records, journal.head).state.decision.verdict, journal.decision)
  if (id !== 'adapted') continue
  for (const report of calibration) {
    const selected = specialistTrainingReport.selectedCheckpoints[report.role]
    const excess = sample => report.role === 'compressor' ? Math.max(0, sample.metadataLeaks / sample.total - specialistTraining.maximumMetadataLeak)
      : Math.max(0, specialistTraining.minimumPrecision - sample.precision) + Math.max(0, specialistTraining.minimumRecall - sample.recall)
    const chosen = [...selected.calibration].sort((a, b) => excess(a) - excess(b) || b.correct - a.correct || a.step - b.step)[0]
    assert.equal(chosen.step, selected.selectedStep)
    assert.equal(chosen.correct, report.correct)
  }
}
console.log(JSON.stringify({ metrologyTrials: probe.usable, contextualMetrologyTrials: contextualProbe.usable,
  naturalMetrologyCases: naturalCases.usgs.length + naturalCases.worldBank.length, naturalRegisteredCalls, naturalQwenCalls: naturalQwen.usable, naturalCompletedCalls,
  anchorMetrologyCases: anchorCases.length, anchorRegisteredCalls, originalAnchorArchivedCalls, conditionalAnchorCalls, reproducedAnchorScoreGaps,
  ibtracsMemoryTracks: windEpisodes.length, ibtracsMemoryRevisions: windEpisodes.reduce((total, track) => total + track.observations.length, 0),
  ibtracsStaleCycles: windStaleOpportunities, ibtracsStaleTracks: stormsWithStaleEvidence,
  ibtracsSentinelStorms: windSentinelHistories.length, ibtracsSentinelRegisteredCalls: windSentinelRegisteredCalls,
  ibtracsQwenSentinelCalls: qwenWindReplay.measuredCalls,
  ibtracsChoiceFormatFreshCalls: choiceFormatFreshCalls, ibtracsChoiceFormatDiagnosticCalls: choiceFormatDiagnostic.used.inferenceCalls,
  ibtracsQwenChoiceFreshMeasuredCalls: qwenChoiceMeasuredCalls,
  ibtracsSmollmChoiceFreshMeasuredCalls: smollmChoiceMeasuredCalls,
  smollmPairedAdapterPreflightCalls: smollmSidecar.receipts.length,
  crossFamilyMetrologyCalls: crossFamilyProbe.expected, crossFamilyMetrologyUsable: crossFamilyProbe.usable,
  choiceMetrologyCalls: choiceResults.reduce((total, result) => total + result.calls, 0),
  literalMetrologyCalls: [...literalResults.values()].reduce((total, result) => total + result.usable, 0),
  directedReviewCalls: directedCalls,
  liveRecoveryCalls: replayedRecoveryCalls,
  verificationPairs: comparison.reports.reduce((sum, item) => sum + item.trials.length, 0), reportSmokeCalls: reportSmoke.measuredCalls,
  wptReportCases: wptPublishedPlan.cases.length, wptReportMeasuredCalls: wptRun.measuredCalls, wptReportUsableCalls: wptRun.usableCalls,
  staleBrowserCitationCases: staleCitationPlan.cases.length,
  npmCohortCases: npmPlan.cases.length, npmCohortCalls: npmReportRun.measuredCalls, checkedNpmReleases, npmStaleOpportunities,
  npmMemoryCalls: npmMemoryReplay.inferenceCalls, npmMemoryMeasuredCalls: npmMemoryReplay.measuredCalls,
  signedDecisions: 2, liveLifecycleCalls: lifecycleCalls, a2aCalls: a2aCalls.length,
  continuingEnvironments: viability.acceptedEnvironments, continuingCalls: viability.used.inferenceCalls,
  shadowCalls: shadow.used.inferenceCalls, reviewerFaultCalls: faults.used.inferenceCalls, mirroredViabilityCalls: mirrorMeasured,
  memoryEpisodes: memory.holdout.length, memoryCalls: memory.used.inferenceCalls,
  memoryRotationEpisodes: rotation.holdout.length, memoryRotationCalls: rotation.used.inferenceCalls, compilerEpisodes: compilerReport.episodes.length,
  reorganizationEpisodes: reorganizationStudy.episodes.length, specialistHoldout: specialistCorpus.splits.holdout.length,
  deterministicCompressorCases: compressorCases.length, independentlyCheckedHandoffClaims,
  generatedHandoffCalls: verifiedHandoffStudy.spent.inferenceCalls, publishedHandoffCalls: publishedCalls.length }))
