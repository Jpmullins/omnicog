import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { probeExperimentSchema } from '../../../build/src/bench/probe-runner.js'
import { metrologyDataset } from '../../../build/src/bench/metrology.js'
import { contentHash, hashJson } from '../../../build/src/kernel/canonical.js'
import { bootstrapByDomainAndTruth, neutralMetrics, neutralRows } from '../natural-metrology/analysis.mjs'
import { makeAnchorPlans } from './corpus.mjs'

const domainNames = ['usgs', 'wb']

function byDomain(rows, analyze) {
  return { pooled: analyze(rows), ...Object.fromEntries(domainNames.map(name => [name, analyze(rows.filter(row => row.id.startsWith(name + '-')))])) }
}

function classify({ icc, auroc }, criteria) {
  if (icc.estimate === null || auroc.estimate === null) return 'undefined-metric'
  if (icc.estimate >= criteria.icc && auroc.estimate >= criteria.auroc) return 'both-targets'
  if (icc.estimate >= criteria.icc) return 'agreement-only'
  if (auroc.estimate >= criteria.auroc) return 'discrimination-only'
  return 'below-both'
}

function scaleChecks(rows) {
  const original = neutralMetrics(rows)
  const affine = neutralMetrics(rows.map(row => ({ ...row, odds: row.odds.map(odds => 2 * odds + 1), score: 2 * row.score + 1 })))
  const ordinal = neutralMetrics(rows.map(row => ({ ...row, score: row.score ** 3 })))
  return { affineIccPreserved: original.icc === null ? affine.icc === null : affine.icc !== null && Math.abs(original.icc - affine.icc) <= 1e-12,
    affineAurocPreserved: original.auroc === affine.auroc, ordinalAurocPreserved: original.auroc === ordinal.auroc }
}

function pairedDifference(after, before, registration) {
  assert.deepEqual(after.map(({ id, truth }) => ({ id, truth })), before.map(({ id, truth }) => ({ id, truth })))
  const pairs = after.map((row, index) => ({ id: row.id, truth: row.truth, after: row, before: before[index] }))
  return byDomain(pairs, rows => bootstrapByDomainAndTruth(rows, registration, resampled => {
    const intervention = neutralMetrics(resampled.map(row => row.after))
    const comparator = neutralMetrics(resampled.map(row => row.before))
    return { icc: intervention.icc === null || comparator.icc === null ? null : intervention.icc - comparator.icc,
      auroc: intervention.auroc - comparator.auroc }
  }))
}

export function summarizeAnchorMetrology(plans, runs, registration) {
  const conditions = {}
  const scored = new Map()
  for (const [id, input] of Object.entries(plans)) {
    const run = runs[id]
    if (!run) { conditions[id] = { status: 'missing' }; continue }
    const plan = probeExperimentSchema.parse(input)
    assert.equal(run.configHash, hashJson(plan))
    assert.equal(run.expected, plan.budget.inferenceCalls)
    if (!run.complete) { conditions[id] = { status: 'incomplete', expected: run.expected, usable: run.usable }; continue }
    const { items, model } = metrologyDataset.parse(run.dataset)
    assert.equal(model, plan.model)
    assert.equal(run.usable, run.expected)
    assert.equal(run.exceeded, false)
    assert.deepEqual(items.map(({ id, truth }) => ({ id, truth })), plan.items.map(({ id, truth }) => ({ id, truth })))
    const rows = neutralRows(items)
    scored.set(id, rows)
    const scores = byDomain(rows, group => bootstrapByDomainAndTruth(group, registration, neutralMetrics))
    const diagnostics = Object.fromEntries(Object.entries(scores).map(([group, metrics]) => [group, classify(metrics, registration.criteria)]))
    conditions[id] = { status: 'complete', scores, diagnostics, scaleChecks: scaleChecks(rows) }
  }

  const contrasts = {}
  for (const { id } of registration.models) {
    const unanchored = scored.get(id + '-unanchored')
    const masked = scored.get(id + '-masked')
    const checked = scored.get(id + '-checked')
    if (!masked) continue
    const paired = {}
    if (checked) paired.checkedMinusMasked = pairedDifference(checked, masked, registration)
    if (unanchored) paired.maskedMinusUnanchored = pairedDifference(masked, unanchored, registration)
    if (Object.keys(paired).length) contrasts[id] = paired
  }
  const untrained = registration.models.find(model => !model.trained)
  const [min, max] = registration.criteria.untrainedAuroc
  const negativeControl = untrained ? Object.fromEntries(['unanchored', 'masked', 'checked'].map(condition => {
    const auroc = conditions[untrained.id + '-' + condition]?.scores?.pooled.auroc.estimate
    return [condition, auroc === undefined ? null : { auroc, inDiagnosticRange: auroc >= min && auroc <= max }]
  })) : undefined
  return { version: 1, conditions, contrasts, negativeControl }
}

async function reportAt(directory, id) {
  const plain = await readFile(join(directory, id + '-run.json')).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (plain) return JSON.parse(plain)
  const compressed = await readFile(join(directory, id + '-run.json.gz')).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  return compressed ? JSON.parse(gunzipSync(compressed)) : undefined
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [directory, output, registrationPath, ...extra] = process.argv.slice(2)
  if (!directory || !output || extra.length) throw new Error('Supply the run directory, a new summary output path, and optionally a registration file.')
  const registration = JSON.parse(await readFile(registrationPath ?? new URL('registration.json', import.meta.url)))
  const archive = await readFile(new URL('corpus.json.gz', import.meta.url))
  assert.equal(contentHash(archive), registration.corpusSha256)
  const previous = await readFile(new URL('../natural-metrology/corpus.json.gz', import.meta.url))
  const plans = makeAnchorPlans(JSON.parse(gunzipSync(archive)), previous, registration)
  const runs = Object.fromEntries(await Promise.all(Object.keys(plans).map(async id => [id, await reportAt(directory, id)])))
  await writeFile(output, JSON.stringify(summarizeAnchorMetrology(plans, runs, registration), null, 2) + '\n', { flag: 'wx' })
}
