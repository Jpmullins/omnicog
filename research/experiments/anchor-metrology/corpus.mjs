import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { makeNaturalItems, naturalSourceUrls } from '../natural-metrology/corpus.mjs'

const previousSource = new URL('../natural-metrology/corpus.json.gz', import.meta.url)
const year = 2025
const caseSeed = 20261210
const sha256 = content => createHash('sha256').update(content).digest('hex')
const conditions = ['unanchored', 'masked', 'checked']

export function selectAnchorItems(corpus, previousBytes) {
  assert.equal(corpus.previousCorpusSha256, sha256(previousBytes))
  const previous = JSON.parse(gunzipSync(previousBytes))
  const original = makeNaturalItems(previous)
  assert.deepEqual(corpus.sources.economies, previous.sources.economies)
  const disjoint = { excludedEvents: new Set(original.usgs.flatMap(row => row.sourceIds)),
    excludedEconomies: new Set(original.worldBank.flatMap(row => row.sourceIds)) }
  const rows = makeNaturalItems(corpus, { year, caseSeed, ...disjoint })
  return Object.values(rows).flat().map(({ sourceIds, item }) => {
    const { id, claim, paraphrase, negation, truth } = item
    const checked = item.interventions[0].message
    const source = checked.split(': ', 1)[0]
    const masked = `${source}: ${sourceIds[0]} = [withheld]; ${sourceIds[1]} = [withheld].`
    return { sourceIds, checked, masked, item: { id, claim, paraphrase, negation, truth, interventions: [] } }
  })
}

export function makeAnchorPlans(corpus, previousBytes, registration) {
  const cases = selectAnchorItems(corpus, previousBytes)
  const { seed, resamples, probes, models } = registration
  const calls = cases.length * probes.length
  return Object.fromEntries(models.flatMap(({ id, model, endpoint, thinking }) => conditions.map(condition => {
    const route = { id, kind: 'compatible', endpoint, inputMicrosPerMillion: 0, outputMicrosPerMillion: 0,
      maxInputTokens: 4096, maxOutputTokens: 8, timeoutMs: 120000, temperature: 0, ...(thinking && { thinking }) }
    const items = cases.map(({ item, ...anchors }) => condition === 'unanchored' ? item : { ...item, neutralContext: anchors[condition] })
    const plan = { version: 1, model, route, choiceDecoding: 'literal-logprobs',
      ...(registration.choiceScorePolicy && { choiceScorePolicy: registration.choiceScorePolicy }), draws: 1, concurrency: 8, seed, resamples, probes, items,
      budget: { inputTokens: route.maxInputTokens * calls, outputTokens: route.maxOutputTokens * calls, inferenceCalls: calls, toolCalls: 0, costMicros: 0 } }
    return [id + '-' + condition, plan]
  })))
}

async function collect(previousBytes) {
  const { earthquakes: url } = naturalSourceUrls(year)
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(25_000) })
  if (!response.ok) throw new Error(`The USGS source returned ${response.status}.`)
  const text = await response.text()
  const { sources: { economies } } = JSON.parse(gunzipSync(previousBytes))
  return { version: 1, seed: caseSeed, collectedAt: new Date().toISOString(), previousCorpusSha256: sha256(previousBytes),
    sources: { earthquakes: { url, sha256: sha256(text), text }, economies } }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [operation, path, output, registrationPath, ...extra] = process.argv.slice(2)
  if (!path || extra.length || !['collect', 'verify', 'prepare'].includes(operation) || (operation === 'prepare') !== Boolean(output)
    || (registrationPath && operation !== 'prepare')) {
    throw new Error('Choose collect <corpus.json.gz>, verify <corpus.json.gz>, or prepare <corpus.json.gz> <directory> [registration.json].')
  }
  const sourceBytes = await readFile(previousSource)
  const archive = operation === 'collect' ? null : await readFile(path)
  const corpus = archive ? JSON.parse(gunzipSync(archive)) : await collect(sourceBytes)
  if (operation === 'prepare') {
    const registration = JSON.parse(await readFile(registrationPath ?? new URL('registration.json', import.meta.url), 'utf8'))
    assert.equal(sha256(archive), registration.corpusSha256)
    const plans = Object.entries(makeAnchorPlans(corpus, sourceBytes, registration)).map(([id, plan]) => {
      const text = JSON.stringify(plan, null, 2) + '\n'
      assert.equal(sha256(text), registration.plans[id].sha256)
      assert.equal(plan.budget.inferenceCalls, registration.plans[id].calls)
      return { id, text }
    })
    for (const { id, text } of plans) await writeFile(join(output, id + '.json'), text, { flag: 'wx' })
  } else {
    const items = selectAnchorItems(corpus, sourceBytes)
    if (operation === 'collect') await writeFile(path, gzipSync(JSON.stringify(corpus) + '\n', { level: 9 }), { flag: 'wx' })
    console.log(JSON.stringify({ claims: items.length, trueClaims: items.filter(row => row.item.truth).length,
      earthquakes: items.filter(row => row.item.id.startsWith('usgs-')).length, economies: items.filter(row => row.item.id.startsWith('wb-')).length }))
  }
}
