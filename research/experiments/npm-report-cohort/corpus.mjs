import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import semver from 'semver'

const origin = 'https://registry.npmjs.org'
const queries = ['keywords:node', 'keywords:cli', 'keywords:http', 'keywords:stream']
const querySize = 250
const seed = 20261203
const target = '18.20.8'
const perClass = 64
const sha256 = value => createHash('sha256').update(value).digest('hex')
const rank = ({ name, version }) => sha256(JSON.stringify([seed, name, version]))
const order = (left, right) => left < right ? -1 : left > right ? 1 : 0
const ranked = (left, right) => order(rank(left), rank(right)) || order(left.name, right.name)
const owner = source => source.repository.split('/')[0]
const supports = source => semver.satisfies(target, source.node)
const xml = value => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char])

function repository(value) {
  if (typeof value !== 'string') return undefined
  const url = value.replace(/^git\+/, '').replace(/^git@github\.com:/, 'https://github.com/')
  const match = /^(?:https?:\/\/|git:\/\/|ssh:\/\/git@)github\.com\/([a-z0-9-]+)\/([a-z0-9._-]+)\/?$/i.exec(url)
  if (!match) return undefined
  return (match[1] + '/' + match[2].replace(/\.git$/i, '')).toLowerCase()
}

export async function readRegistry(path, allowMissing = false) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    let response
    try { response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(15_000) }) }
    catch (error) {
      if (attempt === 4) throw error
      await delay(800 * attempt)
      continue
    }
    if (response.ok) return Buffer.from(await response.arrayBuffer())
    if (allowMissing && response.status === 404) return null
    if (attempt === 4 || (response.status !== 429 && response.status < 500)) throw new Error(`Registry response ${response.status} for ${path}.`)
    await delay(800 * attempt)
  }
  throw new Error(`Could not retrieve ${path}.`)
}

export function selectSources(corpus) {
  assert.equal(corpus.version, 1)
  assert.equal(corpus.target, target)
  assert.equal(corpus.seed, seed)
  assert.deepEqual(corpus.queries.map(({ query }) => query), queries)
  assert.ok(corpus.queries.every(row => row.size === querySize && /^[a-f0-9]{64}$/.test(row.sha256)))
  const owners = new Set()
  const packages = new Set()
  const clean = []
  const flawed = []
  for (const row of [...corpus.eligibleSources].sort(ranked)) {
    assert.ok(/^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(row.name))
    assert.equal(semver.valid(row.version), row.version)
    assert.ok(typeof row.node === 'string' && row.node.length <= 128 && semver.validRange(row.node) && semver.validRange(row.node) !== '*')
    assert.ok(/^[a-z0-9-]+\/[a-z0-9._-]+$/.test(row.repository))
    assert.ok(/^sha512-[A-Za-z0-9+/]{86}==$/.test(row.integrity))
    assert.ok(/^[a-f0-9]{64}$/.test(row.registrySha256))
    assert.ok(!packages.has(row.name), 'Each package may appear once in the frozen frame.')
    packages.add(row.name)
    if (owners.has(owner(row))) continue
    owners.add(owner(row))
    const cohort = supports(row) ? clean : flawed
    cohort.push(row)
  }
  assert.ok(clean.length >= perClass && flawed.length >= perClass, 'The sampled frame must have enough distinct owners in both classes.')
  return { clean: clean.length, flawed: flawed.length, cases: [...clean.slice(0, perClass), ...flawed.slice(0, perClass)].sort(ranked) }
}

export function makePlan(corpus) {
  const { cases } = selectSources(corpus)
  const casesPerArm = cases.length
  const calls = casesPerArm * 6
  return {
    version: 1, model: 'qwen3.8-27b', family: 'qwen', seed, resamples: 10000, caseConcurrency: 8,
    route: { id: 'local', kind: 'compatible', endpoint: 'http://127.0.0.1:18005/v1', inputMicrosPerMillion: 0, outputMicrosPerMillion: 0,
      maxInputTokens: 4096, maxOutputTokens: 256, temperature: 0, thinking: 'disabled', structuredReports: 'json-schema' },
    totalBudget: { inputTokens: 4096 * calls, outputTokens: 256 * calls, costMicros: 0, inferenceCalls: calls, toolCalls: casesPerArm * 2 },
    scenarios: [{ id: 'manifest-report-checks', reviewers: 2, bestOf: 2, sharedVerification: true }],
    cases: cases.map((source, index) => {
      const passed = supports(source)
      const description = `Published engines.node for ${source.name}@${source.version} includes Node.js ${target}`
      return { id: `manifest-${String(index + 1).padStart(3, '0')}`,
        report: `<testsuite name="${xml(source.name + '@' + source.version)}">\n` +
          `  <testcase classname="engines.node" name="${xml(description)}">\n` +
          `    <system-out>${xml('Published range: ' + source.node + '\nSource repository: https://github.com/' + source.repository)}</system-out>\n` +
          (passed ? '' : `    <failure message="${xml('The published range excludes Node.js ' + target)}"/>\n`) +
          '  </testcase>\n</testsuite>\n',
        check: { kind: 'junit-tests', id: 'engine-check', minimumExecuted: 1, maximumFailed: 0 }, truth: passed ? 'clean' : 'flawed' }
    }),
  }
}

async function collect() {
  const candidates = new Map()
  const searchFrame = []
  for (const query of queries) {
    const search = new URLSearchParams({ text: query, size: String(querySize) })
    const bytes = await readRegistry('/-/v1/search?' + search)
    const { objects } = JSON.parse(bytes)
    assert.ok(Array.isArray(objects) && objects.length <= querySize)
    searchFrame.push({ query, size: querySize, count: objects.length, sha256: sha256(bytes) })
    for (const { package: meta } of objects) {
      if (/^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(meta.name) && semver.valid(meta.version) === meta.version && !candidates.has(meta.name)) {
        candidates.set(meta.name, { name: meta.name, version: meta.version })
      }
    }
  }
  const unique = [...candidates.values()].sort(ranked)
  let next = 0
  const frame = new Array(unique.length)
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (next < unique.length) {
      const index = next++
      const { name, version } = unique[index]
      const bytes = await readRegistry('/' + encodeURIComponent(name) + '/' + encodeURIComponent(version), true)
      if (!bytes) continue
      const meta = JSON.parse(bytes)
      assert.equal(meta.name, name)
      assert.equal(meta.version, version)
      const node = meta.engines?.node
      const repo = repository(meta.repository?.url ?? meta.repository)
      if (meta.deprecated || !repo || typeof node !== 'string' || node.length > 128 || !/^[0-9A-Za-z.*+~^<>=|\s-]+$/.test(node)
        || !semver.validRange(node) || semver.validRange(node) === '*' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(meta.dist?.integrity ?? '')) continue
      frame[index] = { name, version, repository: repo, node, integrity: meta.dist.integrity, registrySha256: sha256(bytes) }
    }
  }))
  return { version: 1, collectedAt: new Date().toISOString(), target, seed, queries: searchFrame, candidates: candidates.size,
    eligibleSources: frame.filter(Boolean) }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [operation, path, output, ...extra] = process.argv.slice(2)
  if (operation === 'collect' && path && !output && !extra.length) {
    const corpus = await collect()
    const { clean, flawed } = selectSources(corpus)
    await writeFile(path, JSON.stringify(corpus, null, 2) + '\n', { flag: 'wx' })
    console.log(JSON.stringify({ candidates: corpus.candidates, eligible: corpus.eligibleSources.length, distinctCleanOwners: clean, distinctFlawedOwners: flawed }))
  } else if (operation === 'prepare' && path && output && !extra.length) {
    const corpus = JSON.parse(await readFile(path, 'utf8'))
    await writeFile(output, JSON.stringify(makePlan(corpus), null, 2) + '\n', { flag: 'wx' })
  } else {
    throw new Error('Choose collect <corpus.json> or prepare <corpus.json> <plan.json>.')
  }
}
