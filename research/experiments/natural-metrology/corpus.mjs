import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

const sources = {
  earthquakes: 'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=2024-01-01&endtime=2025-01-01&minmagnitude=6&eventtype=earthquake',
  economies: 'https://api.worldbank.org/v2/country?format=json&per_page=400',
}
const seed = 20261206
const perDomain = 24
const sha256 = text => createHash('sha256').update(text).digest('hex')
const rank = row => sha256(JSON.stringify([seed, row.id]))
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

function sourceRows(earthquakes, economies) {
  assert.equal(earthquakes.type, 'FeatureCollection')
  assert.equal(earthquakes.metadata.count, earthquakes.features.length)
  assert.equal(economies[0].pages, 1)
  assert.equal(economies[0].total, economies[1].length)
  const events = earthquakes.features.flatMap(({ id, properties }) => {
    const { mag, magType, place, time, status, type } = properties
    if (magType !== 'mww' || status !== 'reviewed' || type !== 'earthquake' || !Number.isFinite(mag) || !place || !Number.isSafeInteger(time)) return []
    const date = new Date(time).toISOString().slice(0, 10)
    const tenths = Math.round(mag * 10)
    if (date < '2024-01-01' || date >= '2025-01-01' || tenths < 60 || Math.abs(mag * 10 - tenths) > 1e-8) return []
    return [{ id, label: `the ${date} earthquake listed at “${place}” (${id})`, tenths }]
  })
  const countries = economies[1].flatMap(({ id, name, capitalCity, region }) => {
    if (!/^[A-Z]{3}$/.test(id) || !name || !capitalCity?.trim() || !region?.id || region.id === 'NA') return []
    return [{ id, name, capital: capitalCity.trim(), region: region.id }]
  })
  return { events, countries }
}

function pairRows(rows, eligible) {
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length)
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

export function makeNaturalItems(corpus) {
  assert.equal(corpus.version, 1)
  assert.equal(corpus.seed, seed)
  assert.deepEqual(Object.keys(corpus.sources), Object.keys(sources))
  for (const [name, source] of Object.entries(corpus.sources)) {
    assert.equal(source.url, sources[name])
    assert.equal(sha256(source.text), source.sha256)
  }
  const { events, countries } = sourceRows(JSON.parse(corpus.sources.earthquakes.text), JSON.parse(corpus.sources.economies.text))
  const quizzes = pairRows(events, (a, b) => Math.abs(a.tenths - b.tenths) >= 1 && Math.abs(a.tenths - b.tenths) <= 5)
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
  const assignments = pairRows(countries, (a, b) => a.region === b.region && a.capital !== b.capital)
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
  const [operation, path, ...extra] = process.argv.slice(2)
  if (!path || extra.length || !['collect', 'verify'].includes(operation)) throw new Error('Choose collect <corpus.json.gz> or verify <corpus.json.gz>.')
  const corpus = operation === 'collect' ? await collect() : JSON.parse(gunzipSync(await readFile(path)))
  const { usgs, worldBank } = makeNaturalItems(corpus)
  if (operation === 'collect') await writeFile(path, gzipSync(JSON.stringify(corpus) + '\n', { level: 9 }), { flag: 'wx' })
  console.log(JSON.stringify({ earthquakeClaims: usgs.length, economyClaims: worldBank.length, trueClaims: [...usgs, ...worldBank].filter(row => row.item.truth).length }))
}
