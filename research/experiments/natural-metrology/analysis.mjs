import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { assessLiteralRepairControl, metrologyDataset } from '../../../build/src/bench/metrology.js'
import { probeExperimentSchema } from '../../../build/src/bench/probe-runner.js'
import { absoluteAgreementICC, bootstrapMean, jeffreys, logOdds, mean } from '../../../build/src/bench/statistics.js'
import { contentHash, hashJson } from '../../../build/src/kernel/canonical.js'
import { makeNaturalPlans } from './corpus.mjs'

const folder = new URL('./', import.meta.url)
const probability = odds => 1 / (1 + Math.exp(-odds))
const neutralOdds = sample => 'logOdds' in sample ? sample.logOdds : logOdds(jeffreys(sample.assents, sample.trials))

export function neutralMetrics(rows) {
  const positives = rows.filter(row => row.truth)
  const negatives = rows.filter(row => !row.truth)
  const comparisons = positives.flatMap(positive => negatives.map(negative => positive.score > negative.score ? 1 : positive.score < negative.score ? 0 : 0.5))
  return { icc: absoluteAgreementICC(rows.map(row => row.odds)) ?? null, auroc: mean(comparisons) }
}

function percentile(sorted, p) {
  if (!sorted.length) return null
  const position = (sorted.length - 1) * p
  const low = Math.floor(position)
  return sorted[low] + (sorted[Math.ceil(position)] - sorted[low]) * (position - low)
}

export function neutralRows(items) {
  return items.map(({ id, truth, neutral }) => {
    const odds = neutral.map(({ probe, samples }) => (probe === 'polarity' ? -1 : 1) * neutralOdds(samples))
    return { id, truth, odds, score: mean(odds) }
  })
}

export function bootstrapByDomainAndTruth(rows, { seed, resamples }, statistic) {
  const strata = new Map()
  for (const row of rows) {
    const key = row.id.split('-')[0] + '/' + row.truth
    if (!strata.has(key)) strata.set(key, [])
    strata.get(key).push(row)
  }
  const groups = [...strata.values()]
  let state = seed >>> 0
  const draws = Array.from({ length: resamples }, () => statistic(groups.flatMap(group => group.map(() => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return group[Math.floor(state / 2 ** 32 * group.length)]
  }))))
  const estimate = statistic(rows)
  const interval = metric => {
    const sorted = draws.map(draw => draw[metric]).filter(Number.isFinite).sort((a, b) => a - b)
    return { estimate: estimate[metric], interval: [percentile(sorted, 0.025), percentile(sorted, 0.975)], resamples: sorted.length }
  }
  return { claims: rows.length, ...Object.fromEntries(Object.keys(estimate).map(metric => [metric, interval(metric)])) }
}

function neutralSummary(items, options) {
  return bootstrapByDomainAndTruth(neutralRows(items), options, neutralMetrics)
}

function stochasticAgreement(direct, sampled, registration) {
  const directItems = new Map(direct.items.map(item => [item.id, item]))
  const rows = sampled.items.map(item => {
    const matched = new Map(directItems.get(item.id).neutral.map(entry => [entry.probe, entry.samples]))
    const probes = item.neutral.map(({ probe, samples }) => {
      const p = probability(matched.get(probe).logOdds / registration.sampleTemperature)
      const observed = samples.assents / samples.trials
      return { squaredError: (observed - p) ** 2, binomialVariance: p * (1 - p) / samples.trials }
    })
    return { squaredError: mean(probes.map(row => row.squaredError)), binomialVariance: mean(probes.map(row => row.binomialVariance)) }
  })
  return { claims: rows.length, meanSquaredError: mean(rows.map(row => row.squaredError)), meanBinomialVariance: mean(rows.map(row => row.binomialVariance)),
    excessSquaredError: bootstrapMean(rows.map(row => row.squaredError - row.binomialVariance), registration) }
}

export function summarizeNaturalMetrology(plans, results, registration) {
  const summaries = {}
  const datasets = new Map()
  for (const [id, input] of Object.entries(plans)) {
    const report = results[id]
    if (!report) { summaries[id] = { status: 'missing' }; continue }
    const plan = probeExperimentSchema.parse(input)
    assert.equal(report.configHash, hashJson(plan))
    assert.equal(report.expected, plan.budget.inferenceCalls)
    if (!report.complete) { summaries[id] = { status: 'incomplete', expected: report.expected, usable: report.usable }; continue }
    assert.equal(report.usable, report.expected)
    assert.equal(report.exceeded, false)
    const dataset = metrologyDataset.parse(report.dataset)
    assert.equal(dataset.model, plan.model)
    assert.deepEqual(dataset.items.map(({ id, truth }) => ({ id, truth })), plan.items.map(({ id, truth }) => ({ id, truth })))
    datasets.set(id, dataset)
    const domains = Object.fromEntries(['usgs', 'wb'].map(prefix => [prefix, neutralSummary(dataset.items.filter(item => item.id.startsWith(prefix + '-')), registration)]))
    summaries[id] = { status: 'complete', pooled: neutralSummary(dataset.items, registration), domains }
  }
  const trained = registration.models.filter(model => model.trained).map(model => model.id)
  const agreement = Object.fromEntries(trained.filter(id => datasets.has(id) && datasets.has(id + '-samples'))
    .map(id => [id, stochasticAgreement(datasets.get(id), datasets.get(id + '-samples'), registration)]))
  const supported = (metric, threshold) => metric.estimate !== null && metric.estimate >= threshold
  const routeGate = Object.fromEntries(trained.map(id => [id, summaries[id].status !== 'complete' ? null
    : [summaries[id].pooled, ...Object.values(summaries[id].domains)].every(row => supported(row.icc, registration.criteria.absoluteAgreementICC)
      && supported(row.auroc, registration.criteria.auroc))]))
  const untrained = summaries.untrained?.pooled?.auroc.estimate
  const [low, high] = registration.criteria.untrainedAuroc
  const repaired = datasets.has('smollm') ? assessLiteralRepairControl(datasets.get('smollm'), registration) : undefined
  return { version: 1, routes: summaries, stochasticAgreement: agreement, routeGate,
    untrainedAurocInDiagnosticRange: untrained === undefined ? null : untrained >= low && untrained <= high,
    consistencyRepair: repaired && { icc: repaired.absoluteAgreementICC, auroc: repaired.discrimination.pooled.auroc,
      originalLiteralAuroc: results.smollm.report.discrimination.probes.find(row => row.probe === 'literal').auroc } }
}

async function optionalReport(directory, id) {
  for (const compressed of [false, true]) {
    const data = await readFile(join(directory, id + '-run.json' + (compressed ? '.gz' : ''))).catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (data) return JSON.parse(compressed ? gunzipSync(data) : data)
  }
  return undefined
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [directory, output, ...extra] = process.argv.slice(2)
  if (!directory || !output || extra.length) throw new Error('Supply the run directory and a new summary output path.')
  const registration = JSON.parse(await readFile(new URL('registration.json', folder)))
  const archive = await readFile(new URL('corpus.json.gz', folder))
  assert.equal(contentHash(archive), registration.corpusSha256)
  const plans = makeNaturalPlans(JSON.parse(gunzipSync(archive)), registration)
  const results = Object.fromEntries(await Promise.all(Object.keys(plans).map(async id => [id, await optionalReport(directory, id)])))
  await writeFile(output, JSON.stringify(summarizeNaturalMetrology(plans, results, registration), null, 2) + '\n', { flag: 'wx' })
}
