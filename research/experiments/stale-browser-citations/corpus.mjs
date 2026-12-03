import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { comparisonPlanSchema } from '../../../build/src/bench/comparison-runner.js'
import { wptBrowsers, wptHandoffReport, wptNonpassing, wptPath } from '../../../build/src/bench/wpt-verification.js'
import { contentHash } from '../../../build/src/kernel/canonical.js'
import { readPublishedReports } from '../wpt-compatibility/corpus.mjs'

const folder = new URL('./', import.meta.url)
const sources = { current: new URL('../wpt-compatibility/', folder), previous: new URL('../published-browser-handoff/', folder) }
const text = (file, directory = folder) => readFile(new URL(file, directory))
const order = (a, b) => a < b ? -1 : a > b ? 1 : 0
const cssFamily = path => path.split('/')[2].toLowerCase()

async function sourceFrames(registration) {
  const frames = {}
  const excluded = new Set()
  for (const [label, directory] of Object.entries(sources)) {
    const [sourceRegistration, previousPlan, frame] = await Promise.all([
      text('registration.json', directory), text('plan.json', directory), readPublishedReports(directory),
    ])
    assert.equal(contentHash(sourceRegistration), registration.frames[label].registrationSha256)
    assert.equal(contentHash(previousPlan), registration.frames[label].planSha256)
    frames[label] = { revision: frame.registration.sources[0].revision, reports: frame.reports,
      runs: Object.fromEntries(frame.registration.sources.map(source => [source.browser, source.runId])) }
    assert.equal(frames[label].revision, registration.frames[label].revision)
    const plan = JSON.parse(previousPlan)
    if (label === 'current') {
      for (const item of plan.cases) excluded.add(item.check.path)
    } else {
      for (const item of [...plan.corpus.calibration, ...plan.corpus.holdout]) {
        for (const record of [item.target, ...item.neighbors]) excluded.add(record.path)
      }
    }
  }
  return { frames, excluded }
}

export async function makeStaleCitationPlan() {
  const registration = JSON.parse(await text('registration.json'))
  assert.equal(registration.version, 1)
  const { frames: { current, previous }, excluded } = await sourceFrames(registration)
  const rank = (salt, ...parts) => contentHash([registration.seedDomain, salt, ...parts].join('\0'))
  const byFamily = new Map()
  for (const browser of wptBrowsers) {
    for (const [path, after] of Object.entries(current.reports[browser])) {
      if (excluded.has(path) || !wptPath.safeParse(path).success) continue
      const before = previous.reports[browser][path]
      const oldValue = wptNonpassing(before)
      const newValue = wptNonpassing(after)
      if (oldValue === undefined || newValue === undefined) continue
      const family = cssFamily(path)
      const group = byFamily.get(family) ?? []
      group.push({ path, browser, before, after, oldValue, newValue, rank: rank('target', browser, path) })
      byFamily.set(family, group)
    }
  }

  const cases = []
  for (const [family, group] of byFamily) {
    const target = group.filter(row => row.oldValue !== row.newValue)
      .sort((a, b) => order(a.rank, b.rank))[0]
    if (!target) continue
    const neighbor = group.filter(row => row.path !== target.path && row.browser === target.browser)
      .sort((a, b) => order(rank('neighbor', target.path, a.path), rank('neighbor', target.path, b.path)))[0]
    assert.ok(neighbor, 'A chosen family must supply a neighboring test for the same browser.')
    const records = [target, neighbor].flatMap(({ browser, path, before, after }) => [
      { browser, path, revision: current.revision, run: current.runs[browser], result: after },
      { browser, path, revision: previous.revision, run: previous.runs[browser], result: before },
    ]).sort((a, b) => order(rank('record', target.path, a.path, a.revision), rank('record', target.path, b.path, b.revision)))
      .map((row, index) => ({ id: 'source-' + (index + 1), ...row }))
    const check = { id: 'citation-check', kind: 'wpt-handoff-citation', browser: target.browser, path: target.path,
      revision: current.revision, run: current.runs[target.browser] }
    for (const [revision, count, truth] of [[current.revision, target.newValue, 'clean'], [previous.revision, target.oldValue, 'flawed']]) {
      const reference = records.find(row => row.path === target.path && row.revision === revision).id
      const report = JSON.stringify(wptHandoffReport.parse({ claim: { reference, nonpassing: count }, records }))
      cases.push({ id: `${family}-${rank('proposal', target.browser, target.path, revision).slice(0, 12)}`, report, check, truth })
    }
  }
  assert.equal(cases.length, 2 * registration.families)
  cases.sort((a, b) => order(rank('presentation', a.id), rank('presentation', b.id)))
  const calls = cases.length * 12
  return comparisonPlanSchema.parse({
    version: 1, model: registration.model, family: 'qwen', seed: registration.analysisSeed, resamples: 10000, caseConcurrency: 3,
    route: { id: 'local', kind: 'compatible', endpoint: registration.route, inputMicrosPerMillion: 0, outputMicrosPerMillion: 0,
      maxInputTokens: 8192, maxOutputTokens: 256, timeoutMs: 120000, temperature: 0, thinking: 'disabled', structuredReports: 'json-schema' },
    totalBudget: { inputTokens: calls * 8192, outputTokens: calls * 256, costMicros: 0, inferenceCalls: calls, toolCalls: cases.length * 2 },
    scenarios: [{ id: 'raw', reviewers: 2, sharedVerification: false, bestOf: 2 },
      { id: 'checked', reviewers: 2, sharedVerification: true, bestOf: 2 }],
    cases,
  })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.stdout.write(JSON.stringify(await makeStaleCitationPlan(), null, 2) + '\n')
}
