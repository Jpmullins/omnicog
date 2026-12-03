import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { contentHash, hashJson } from '../../../build/src/kernel/canonical.js'
import { usageKeys, zeroUsage } from '../../../build/src/kernel/spec.js'
import { verifyMemorySentinel } from '../../../build/src/bench/memory-report.js'
import { memoryArms } from '../../../build/src/bench/memory-environment.js'
import { createMemoryDecisionRunner, memoryChoicePermutations, memoryRequest } from '../../../build/src/bench/memory-runner.js'
import { memorySentinelContext, memorySentinelCycle } from '../../../build/src/bench/memory-sentinel.js'
import { bootstrapMean, mean } from '../../../build/src/bench/statistics.js'
import { connectMeteredRoute, describeMeteredRoute } from '../../../build/src/runtime/org-models.js'
import { makeMemorySentinelPlans, selectWindSentinels } from '../ibtracs-memory-sentinel/corpus.mjs'

const source = new URL('../ibtracs-memory-history/corpus.json.gz', import.meta.url)
const parent = new URL('../ibtracs-memory-sentinel/', import.meta.url)
const here = new URL('./', import.meta.url)
const readJson = async path => JSON.parse(await readFile(path, 'utf8'))

export function formatStudyPlans(corpus, original, registration) {
  const initial = selectWindSentinels(corpus, original).histories
  assert.equal(hashJson(initial), original.cohortHash)
  assert.equal(registration.parentCohortHash, original.cohortHash)
  const exclusions = initial.map(history => history.storm)
  const fresh = selectWindSentinels(corpus, registration, exclusions)
  assert.ok(fresh.histories.every(history => !exclusions.includes(history.storm)))
  const plans = makeMemorySentinelPlans(corpus, registration, exclusions)
  return { fresh, plans }
}

export function choiceFormatVariants(policy) {
  const letter = memoryChoicePermutations().map((map, index) => ({ id: 'map-' + (index + 1), map, policy }))
  return [...letter, { id: 'action-words', map: letter[0].map, policy: { ...policy, choiceDecoding: 'action-words' } }]
}

function diagnosticInput(context, priorCase) {
  return { ...context.observation, retrievedHistory: context.contexts.verified,
    independentJudgments: priorCase.arms.verified.drafts.map(draft => draft.judgment) }
}

export function replayChoiceDiagnostic(plan, prior, registration, report) {
  assert.equal(report.registrationHash, hashJson(registration))
  assert.equal(report.priorReportHash, registration.diagnostic.priorReportHash)
  assert.equal(hashJson(prior), report.priorReportHash)
  assert.equal(report.complete, true)
  assert.equal(report.budgetBreach, false)
  const variants = choiceFormatVariants(plan)
  const usage = { ...zeroUsage }
  const route = describeMeteredRoute(plan.route, plan.model)
  const assignment = { route: plan.route.id, model: plan.model, revision: plan.modelRevision }
  assert.deepEqual(report.rows.map(row => row.seed), plan.ibtracsHistories.map(history => history.seed))
  for (const [index, row] of report.rows.entries()) {
    const { context } = memorySentinelContext(plan.ibtracsHistories[index])
    const input = diagnosticInput(context, prior.cases[index])
    assert.equal(row.preferred, context.world.preferred)
    assert.equal(row.trials.length, variants.length)
    for (const [slot, { id, receipt }] of row.trials.entries()) {
      const { id: expectedId, policy, map } = variants[(slot + row.seed) % variants.length]
      assert.equal(id, expectedId)
      const { system, prompt, choices } = memoryRequest(policy, 'adjudicator', input, map)
      const { requestHash, limit } = route.describe(system, prompt, { choices })
      assert.equal(receipt.requestHash, requestHash)
      assert.deepEqual(receipt.assignment, assignment)
      assert.equal(receipt.measured, true)
      const response = choices.find(choice => contentHash(choice) === receipt.responseHash)
      assert.ok(response, 'The archived diagnostic must retain the digest of a permitted response.')
      assert.deepEqual(receipt.judgment, { action: policy.choiceDecoding === 'constrained' ? map[response] : response })
      assert.deepEqual(receipt.usage, route.account(receipt.usage.inputTokens, receipt.usage.outputTokens))
      for (const unit of usageKeys) {
        assert.ok(Number.isSafeInteger(receipt.usage[unit]) && receipt.usage[unit] >= 0 && receipt.usage[unit] <= limit[unit])
        usage[unit] += receipt.usage[unit]
      }
    }
  }
  assert.deepEqual(usage, report.used)
  assert.equal(usage.inferenceCalls, registration.diagnostic.calls)
  assert.ok(usageKeys.every(unit => usage[unit] <= registration.diagnostic.totalBudget[unit]))
  return summarizeChoiceFormat(report.rows, variants, registration.diagnostic.bootstrap)
}

export function summarizeChoiceFormat(rows, variants, bootstrap) {
  const letters = ['A', 'B', 'C']
  const variantsById = new Map(variants.map(variant => [variant.id, variant]))
  const scored = rows.map(({ preferred, trials }) => {
    const byLetter = Object.fromEntries(letters.map(letter => [letter, []]))
    let actionWord
    const distinct = new Set()
    for (const { id, receipt } of trials) {
      const correct = Number(receipt.judgment?.action === preferred)
      if (id === 'action-words') actionWord = correct
      else {
        const { map } = variantsById.get(id)
        const letter = letters.find(key => map[key] === preferred)
        byLetter[letter].push(correct)
        distinct.add(receipt.judgment?.action ?? 'unavailable')
      }
    }
    assert.ok(actionWord !== undefined && letters.every(letter => byLetter[letter].length === 2))
    return { actionWord, A: mean(byLetter.A), B: mean(byLetter.B), C: mean(byLetter.C), unstable: distinct.size > 1 }
  })
  return {
    cases: scored.length,
    correctByFormat: Object.fromEntries([...letters, 'actionWord'].map(key => [key, mean(scored.map(row => row[key]))])),
    unstableAcrossMaps: scored.filter(row => row.unstable).length,
    aMinusOtherLetters: bootstrapMean(scored.map(row => row.A - mean([row.B, row.C])), bootstrap),
    actionWordsMinusLetters: bootstrapMean(scored.map(row => row.actionWord - mean([row.A, row.B, row.C])), bootstrap),
  }
}

export function compareFreshChoiceFormats(letters, words, bootstrap) {
  assert.deepEqual(letters.cases.map(row => row.seed), words.cases.map(row => row.seed))
  const outcomes = (item, arm) => {
    const expected = item.context.world.preferred
    const action = item.arms[arm].decision.judgment?.action
    return { correct: Number(action === expected), adverse: Number(action !== 'defer' && action !== expected) }
  }
  return memoryArms.map(arm => {
    const pairs = words.cases.map((item, index) => ({ words: outcomes(item, arm), letters: outcomes(letters.cases[index], arm) }))
    return { arm, cases: pairs.length,
      wordsMinusLettersCorrect: bootstrapMean(pairs.map(pair => pair.words.correct - pair.letters.correct), bootstrap),
      wordsMinusLettersAdverse: bootstrapMean(pairs.map(pair => pair.words.adverse - pair.letters.adverse), bootstrap),
    }
  })
}

export function replayFreshChoicePair(plans, model, letters, words, bootstrap) {
  const reports = [[model + '-letters', letters], [model + '-words', words]]
  const available = Object.fromEntries(reports.map(([id, archived]) => {
    const { reportHash, summary } = verifyMemorySentinel(plans[id], archived)
    return [id, { complete: true, reportHash, summary }]
  }))
  return { complete: true, available, paired: compareFreshChoiceFormats(letters, words, bootstrap) }
}

async function prepare(plans, registration, out) {
  const { fresh } = plans
  assert.equal(hashJson(fresh.histories), registration.cohortHash)
  assert.deepEqual(fresh.groupCounts, registration.population)
  for (const [id, plan] of Object.entries(plans.plans)) {
    assert.equal(hashJson(plan), registration.plans[id])
    const manifest = { version: 1, stages: [{ id, kind: 'memory-sentinel', input: id + '-input.json', report: id + '-run.json' }] }
    await writeFile(join(out, id + '-input.json'), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' })
    await writeFile(join(out, id + '-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  }
}

async function analyze(plans, registration, directory, output) {
  const results = {}
  for (const model of ['qwen', 'smollm']) {
    const ids = [model + '-letters', model + '-words']
    const reports = await Promise.all(ids.map(id => readJson(join(directory, id + '-run.json')).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return null
    })))
    const available = Object.fromEntries(ids.map((id, index) => [id, reports[index] && { complete: reports[index].complete }]))
    const complete = reports.every(report => report?.complete)
    if (!complete) {
      results[model] = { complete, available }
      continue
    }
    for (const id of ids) assert.equal(hashJson(plans[id]), registration.plans[id])
    results[model] = replayFreshChoicePair(plans, model, ...reports, registration.diagnostic.bootstrap)
  }
  const summary = { version: 1, registrationHash: hashJson(registration), results }
  await writeFile(output, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' })
}

async function diagnose(corpus, original, registration, output) {
  const originalRaw = gunzipSync(await readFile(new URL('qwen-run.json.gz', parent)))
  assert.equal(contentHash(originalRaw), registration.diagnostic.priorReportSha256)
  const prior = JSON.parse(originalRaw)
  const plan = makeMemorySentinelPlans(corpus, original).qwen
  const verified = verifyMemorySentinel(plan, prior)
  assert.equal(verified.reportHash, registration.diagnostic.priorReportHash)
  const connect = connectMeteredRoute(plan.route, plan.model, process.env)
  const stage = { model: plan.model, modelRevision: plan.modelRevision, route: plan.route, connect }
  const variants = choiceFormatVariants(plan)
  const stop = new AbortController()
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(3_600_000)])
  const runners = new Map(variants.map(({ id, policy }) => [id, createMemoryDecisionRunner(policy, signal, plan.experimentConcurrency)]))
  const variantsPerCase = variants.length
  const calls = plan.ibtracsHistories.length * variantsPerCase
  assert.equal(calls, registration.diagnostic.calls)
  const prepared = plan.ibtracsHistories.map((history, index) => {
    const { context } = memorySentinelContext(history)
    const input = diagnosticInput(context, prior.cases[index])
    for (const { policy, map } of variants) {
      const { system, prompt, choices } = memoryRequest(policy, 'adjudicator', input, map)
      const { limit } = connect(system, prompt, { choices })
      assert.ok(usageKeys.every(unit => limit[unit] * calls <= registration.diagnostic.totalBudget[unit]))
    }
    return { seed: history.seed, input, preferred: context.world.preferred }
  })
  const control = runners.get(variants[0].id)
  const rows = await control.episodes(prepared, async ({ seed, input, preferred }) => {
    const trials = []
    for (let index = 0; index < variantsPerCase; index++) {
      const { id, map } = variants[(index + seed) % variantsPerCase]
      const runner = runners.get(id)
      if (runner.active.aborted || control.active.aborted) break
      const receipt = await runner.infer(stage, connect, 'adjudicator', input, map)
      if (runner.budgetBreach.aborted) stop.abort()
      trials.push({ id, receipt })
    }
    return { seed, preferred, trials }
  })
  const total = Object.fromEntries(usageKeys.map(unit => [unit, [...runners.values()].reduce((sum, runner) => sum + runner.used[unit], 0)]))
  const complete = total.inferenceCalls === calls && rows.length === prepared.length && rows.every(row => row.trials.length === variantsPerCase)
    && [...runners.values()].every(runner => !runner.active.aborted)
  const researchReport = { version: 1, registrationHash: hashJson(registration), priorReportHash: verified.reportHash, complete,
    budgetBreach: [...runners.values()].some(runner => runner.budgetBreach.aborted), used: total, rows,
    summary: complete ? summarizeChoiceFormat(rows, variants, registration.diagnostic.bootstrap) : undefined }
  await writeFile(output, JSON.stringify(researchReport, null, 2) + '\n', { flag: 'wx' })
  if (!complete) process.exitCode = 2
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [operation, destination, output, ...extra] = process.argv.slice(2)
  if (!destination || extra.length || !['prepare', 'diagnose', 'analyze'].includes(operation) || Boolean(output) !== (operation === 'analyze')) {
    throw new Error('Supply prepare <output-directory>, diagnose <new-report.json>, or analyze <run-directory> <new-summary.json>.')
  }
  const archive = await readFile(source)
  const [original, registration] = await Promise.all([readJson(new URL('registration.json', parent)), readJson(new URL('registration.json', here))])
  assert.equal(contentHash(archive), registration.corpusSha256)
  assert.equal(original.corpusSha256, registration.corpusSha256)
  const corpus = JSON.parse(gunzipSync(archive))
  if (operation === 'diagnose') await diagnose(corpus, original, registration, destination)
  else {
    const study = formatStudyPlans(corpus, original, registration)
    if (operation === 'prepare') await prepare(study, registration, destination)
    else await analyze(study.plans, registration, destination, output)
  }
}
