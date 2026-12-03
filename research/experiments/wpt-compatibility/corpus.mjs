import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { comparisonPlanSchema } from '../../../build/src/bench/comparison-runner.js'
import { wptBrowsers, wptCase, wptPath, wptVerdict } from '../../../build/src/bench/wpt-verification.js'
import { contentHash } from '../../../build/src/kernel/canonical.js'

const outcomes = ['clean', 'flawed', 'incomplete']
const order = (left, right) => left.rank < right.rank ? -1 : left.rank > right.rank ? 1 : 0

export function selectPublishedCases(reports, registration) {
  const paths = new Set(wptBrowsers.flatMap(browser => Object.keys(reports[browser]).filter(path => wptPath.safeParse(path).success)))
  const families = new Map()
  for (const path of paths) {
    const browsers = Object.fromEntries(wptBrowsers.filter(browser => Object.hasOwn(reports[browser], path))
      .map(browser => [browser, reports[browser][path]]))
    const test = wptCase.parse({ path, browsers })
    const { finding } = wptVerdict(test)
    const truth = finding === 'supports' ? 'clean' : finding === 'contradicts' ? 'flawed' : 'incomplete'
    const family = path.split('/')[2].toLowerCase()
    const rank = contentHash(registration.selectionSeed + '\0' + path)
    const candidates = families.get(family) ?? {}
    if (!candidates[truth] || rank < candidates[truth].rank) candidates[truth] = { family, rank, truth, test }
    families.set(family, candidates)
  }
  const balanced = [...families.values()].filter(group => outcomes.every(outcome => group[outcome]))
  assert.equal(balanced.length, registration.expectedFamilies)
  return balanced.flatMap(group => outcomes.map(outcome => group[outcome])).sort(order)
}

export async function readPublishedReports(folder) {
  const registration = JSON.parse(await readFile(new URL('registration.json', folder), 'utf8'))
  assert.equal(registration.version, 1)
  assert.deepEqual(registration.sources.map(source => source.browser), [...wptBrowsers])
  assert.equal(new Set(registration.sources.map(source => source.revision)).size, 1)
  const reports = Object.fromEntries(await Promise.all(registration.sources.map(async source => {
    assert.match(source.url, /^https:\/\/storage\.googleapis\.com\/wptd\//)
    const archive = await readFile(new URL(source.archive, folder))
    assert.equal(contentHash(archive), source.sha256, 'A published WPT archive differs from its registered digest.')
    return [source.browser, JSON.parse(gunzipSync(archive))]
  })))
  return { registration, reports }
}

export async function readPublishedCases(folder = new URL('./', import.meta.url)) {
  const { registration, reports } = await readPublishedReports(folder)
  return { registration, cases: selectPublishedCases(reports, registration) }
}

export async function makePublishedPlan(folder) {
  const { cases, registration } = await readPublishedCases(folder)
  const calls = cases.length * 12
  return comparisonPlanSchema.parse({
    version: 1, model: 'qwen3.8-27b', family: 'qwen', seed: 20261203, resamples: 10000, caseConcurrency: 2,
    route: { id: 'local', kind: 'compatible', endpoint: registration.route, timeoutMs: 120000,
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 8192, maxOutputTokens: 256,
      temperature: 0, thinking: 'disabled', structuredReports: 'json-schema' },
    totalBudget: { inputTokens: calls * 8192, outputTokens: calls * 256, costMicros: 0, inferenceCalls: calls, toolCalls: 2 * cases.length },
    scenarios: [{ id: 'raw', reviewers: 2, bestOf: 2, sharedVerification: false }, { id: 'checked', reviewers: 2, bestOf: 2, sharedVerification: true }],
    cases: cases.map(({ family, truth, rank, test }) => ({ id: `${family}-${truth}-${rank.slice(0, 10)}`, truth,
      report: JSON.stringify(test), check: { id: 'browser-gate', kind: 'wpt-cross-browser', path: test.path } })),
  })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.stdout.write(JSON.stringify(await makePublishedPlan(), null, 2) + '\n')
}
