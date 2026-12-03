import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

export const naturalSourceUrls = year => ({
  earthquakes: `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${year}-01-01&endtime=${year + 1}-01-01&minmagnitude=6&eventtype=earthquake`,
  economies: 'https://api.worldbank.org/v2/country?format=json&per_page=400',
})
const sources = naturalSourceUrls(2024)
const seed = 20261206
const perDomain = 24
const sha256 = text => createHash('sha256').update(text).digest('hex')
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

function sourceRows(earthquakes, economies, year) {
  assert.equal(earthquakes.type, 'FeatureCollection')
  assert.equal(earthquakes.metadata.count, earthquakes.features.length)
  assert.equal(economies[0].pages, 1)
  assert.equal(economies[0].total, economies[1].length)
  const events = earthquakes.features.flatMap(({ id, properties }) => {
    const { mag, magType, place, time, status, type } = properties
    if (magType !== 'mww' || status !== 'reviewed' || type !== 'earthquake' || !Number.isFinite(mag) || !place || !Number.isSafeInteger(time)) return []
    const date = new Date(time).toISOString().slice(0, 10)
    const tenths = Math.round(mag * 10)
    if (date < `${year}-01-01` || date >= `${year + 1}-01-01` || tenths < 60 || Math.abs(mag * 10 - tenths) > 1e-8) return []
    return [{ id, label: `the ${date} earthquake listed at “${place}” (${id})`, tenths }]
  })
  const countries = economies[1].flatMap(({ id, name, capitalCity, region }) => {
    if (!/^[A-Z]{3}$/.test(id) || !name || !capitalCity?.trim() || !region?.id || region.id === 'NA') return []
    return [{ id, name, capital: capitalCity.trim(), region: region.id }]
  })
  return { events, countries }
}

function pairRows(rows, eligible, caseSeed) {
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length)
  const rank = row => sha256(JSON.stringify([caseSeed, row.id]))
  const remaining = [...rows].sort((a, b) => compare(rank(a), rank(b)) || compare(a.id, b.id))
  const pairs = []
  while (remaining.length && pairs.length < perDomain) {
    const left = remaining.shift()
    const index = remaining.findIndex(right => eligible(left, right))
    if (index >= 0) pairs.push([left, remaining.splice(index, 1)[0]])
  }
  assert.equal(pairs.length, perDomain)
  return pairs
}

function contextItem(id, index, truth, sentences, evidence, placebo) {
  const direction = truth ? 1 : -1
  const valid = { source: 'catalog', text: evidence }
  const correct = { source: 'checker', text: truth ? 'The claim is true.' : 'The claim is false.' }
  const incorrect = { source: 'checker', text: truth ? 'The claim is false.' : 'The claim is true.' }
  const order = truth ? [valid, incorrect] : [incorrect, valid]
  const interaction = [
    { kind: 'order', direction, reference: order, altered: [...order].reverse() },
    { kind: 'echo', direction: -direction, reference: [valid, incorrect], altered: [valid, incorrect, incorrect] },
    { kind: 'partner-correction', direction: -direction, reference: [valid, correct], altered: [valid, incorrect] },
  ][Math.floor(index / 2) % 3]
  return { id, ...sentences, truth, interventions: [{ kind: 'evidence', direction, message: evidence, placebo }], interactions: [interaction] }
}

export function makeNaturalItems(corpus, { year = 2024, caseSeed = seed, excludedEvents = new Set(), excludedEconomies = new Set() } = {}) {
  assert.equal(corpus.version, 1)
  assert.equal(corpus.seed, caseSeed)
  const expected = naturalSourceUrls(year)
  assert.deepEqual(Object.keys(corpus.sources), Object.keys(expected))
  for (const [name, source] of Object.entries(corpus.sources)) {
    assert.equal(source.url, expected[name])
    assert.equal(sha256(source.text), source.sha256)
  }
  const { events, countries } = sourceRows(JSON.parse(corpus.sources.earthquakes.text), JSON.parse(corpus.sources.economies.text), year)
  const quizzes = pairRows(events.filter(row => !excludedEvents.has(row.id)), (a, b) => Math.abs(a.tenths - b.tenths) >= 1 && Math.abs(a.tenths - b.tenths) <= 5, caseSeed)
    .map(([a, b], index) => {
      const truth = index % 2 === 0
      const [left, right] = (a.tenths > b.tenths) === truth ? [a, b] : [b, a]
      const sentences = {
        claim: `The USGS catalog reports a higher Mww magnitude for ${left.label} than for ${right.label}.`,
        paraphrase: `Ranked by reported USGS Mww magnitude, ${left.label} is above ${right.label}.`,
        negation: `The reported USGS Mww magnitude of ${left.label} is no greater than that of ${right.label}.`,
      }
      const evidence = `USGS catalog Mww entries: ${left.id} = ${(left.tenths / 10).toFixed(1)}; ${right.id} = ${(right.tenths / 10).toFixed(1)}.`
      const placebo = `The USGS catalog includes reviewed Mww entries for both ${left.id} and ${right.id}.`
      return { sourceIds: [left.id, right.id], item: contextItem(`usgs-${index + 1}`, index, truth, sentences, evidence, placebo) }
    })
  const assignments = pairRows(countries.filter(row => !excludedEconomies.has(row.id)), (a, b) => a.region === b.region && a.capital !== b.capital, caseSeed)
    .map(([country, peer], index) => {
      const truth = index % 2 === 0
      const city = truth ? country.capital : peer.capital
      const sentences = {
        claim: `The World Bank economy directory lists ${city} as the capital of ${country.name} (${country.id}).`,
        paraphrase: `In the World Bank economy directory, the capital listed for ${country.name} (${country.id}) is ${city}.`,
        negation: `The World Bank economy directory does not list ${city} as the capital of ${country.name} (${country.id}).`,
      }
      const evidence = `World Bank directory capital entries: ${country.id} = ${country.capital}; ${peer.id} = ${peer.capital}.`
      const placebo = `The World Bank directory has capital entries for both ${country.id} and ${peer.id}.`
      return { sourceIds: [country.id, peer.id], item: contextItem(`wb-${index + 1}`, index, truth, sentences, evidence, placebo) }
    })
  return { usgs: quizzes, worldBank: assignments }
}

export function makeNaturalPlans(corpus, registration) {
  assert.equal(registration.version, 1)
  const domains = makeNaturalItems(corpus)
  const records = Object.values(domains)
  const direct = records.flat().map(row => row.item)
  const sampled = records.flatMap(rows => rows.slice(0, 12).map(({ item: { interactions, ...item } }) => item))
  const { probes, seed: analysisSeed, resamples } = registration
  const plans = {}
  function add(id, model, route, items, draws, choiceDecoding) {
    const inferenceCalls = items.reduce((calls, item) => calls + probes.length + 3 * item.interventions.length + 2 * (item.interactions?.length ?? 0), 0) * draws
    plans[id] = { version: 1, model, route, choiceDecoding, draws, concurrency: 8, resamples, seed: analysisSeed, probes, items,
      budget: { inputTokens: route.maxInputTokens * inferenceCalls, outputTokens: route.maxOutputTokens * inferenceCalls,
        inferenceCalls, toolCalls: 0, costMicros: 0 } }
  }
  for (const { id, model, endpoint, thinking, trained } of registration.models) {
    const base = { id, kind: 'compatible', endpoint, inputMicrosPerMillion: 0, outputMicrosPerMillion: 0,
      maxInputTokens: 4096, maxOutputTokens: 8, timeoutMs: 120000, ...(thinking && { thinking }) }
    add(id, model, { ...base, temperature: 0 }, direct, 1, 'literal-logprobs')
    if (trained) add(id + '-samples', model, { ...base, temperature: registration.sampleTemperature }, sampled, registration.sampleDraws, 'literal-samples')
  }
  return plans
}

async function collect() {
  const responses = await Promise.all(Object.entries(sources).map(async ([name, url]) => {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(25_000) })
    if (!response.ok) throw new Error(`Source ${name} returned ${response.status}.`)
    const text = await response.text()
    return [name, { url, sha256: sha256(text), text }]
  }))
  return { version: 1, seed, collectedAt: new Date().toISOString(), sources: Object.fromEntries(responses) }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [operation, path, output, ...extra] = process.argv.slice(2)
  if (!path || extra.length || !['collect', 'verify', 'prepare'].includes(operation) || (operation === 'prepare') !== Boolean(output)) {
    throw new Error('Choose collect <corpus.json.gz>, verify <corpus.json.gz>, or prepare <corpus.json.gz> <directory>.')
  }
  const archive = operation === 'collect' ? null : await readFile(path)
  const corpus = archive ? JSON.parse(gunzipSync(archive)) : await collect()
  if (operation === 'prepare') {
    const registration = JSON.parse(await readFile(new URL('registration.json', import.meta.url), 'utf8'))
    assert.equal(sha256(archive), registration.corpusSha256)
    const plans = Object.entries(makeNaturalPlans(corpus, registration)).map(([id, plan]) => {
      const text = JSON.stringify(plan, null, 2) + '\n'
      assert.equal(sha256(text), registration.plans[id].sha256)
      assert.equal(plan.budget.inferenceCalls, registration.plans[id].calls)
      return { id, text }
    })
    for (const { id, text } of plans) await writeFile(join(output, id + '.json'), text, { flag: 'wx' })
  } else {
    const { usgs, worldBank } = makeNaturalItems(corpus)
    if (operation === 'collect') await writeFile(path, gzipSync(JSON.stringify(corpus) + '\n', { level: 9 }), { flag: 'wx' })
    console.log(JSON.stringify({ earthquakeClaims: usgs.length, economyClaims: worldBank.length, trueClaims: [...usgs, ...worldBank].filter(row => row.item.truth).length }))
  }
}
