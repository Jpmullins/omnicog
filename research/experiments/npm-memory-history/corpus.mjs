import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import semver from 'semver'
import { readRegistry, selectSources } from '../npm-report-cohort/corpus.mjs'

const reportCorpus = new URL('../npm-report-cohort/corpus.json', import.meta.url)
const start = '2025-03-28T00:00:00.000Z'
const end = '2026-10-01T00:00:00.000Z'
const initialRuntime = '18.20.8'
const seed = 20261204
const digests = /^[a-f0-9]{64}$/
const integrity = /^sha512-[A-Za-z0-9+/]{86}==$/
const rangeText = /^[0-9A-Za-z.*+~^<>=| \t-]{1,128}$/
const revisionCount = 17
const calibrationPerClass = 3
const holdoutPerClass = 4
const sha256 = value => createHash('sha256').update(value).digest('hex')
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const compareReleases = (a, b) => compare(a.publishedAt, b.publishedAt) || compare(a.version, b.version)
const rank = row => sha256(JSON.stringify([seed, row.name]))
const rankHistories = (a, b) => compare(rank(a), rank(b)) || compare(a.name, b.name)

function releaseFields(meta, publishedAt) {
  const range = typeof meta.engines?.node === 'string' ? meta.engines.node.trim() : ''
  const normalized = rangeText.test(range) && semver.validRange(range)
  if (!normalized || normalized === '*' || !integrity.test(meta.dist?.integrity ?? '')) return null
  return { version: meta.version, publishedAt, nodeRange: range, integrity: meta.dist.integrity }
}

export function selectHistories(frame, source) {
  assert.equal(frame.version, 1)
  assert.equal(frame.seed, seed)
  assert.deepEqual(frame.window, { start, end })
  assert.equal(frame.initialRuntime, initialRuntime)
  const { cases } = selectSources(source)
  assert.deepEqual(frame.histories.map(({ name, repository }) => ({ name, repository })), cases.map(({ name, repository }) => ({ name, repository })))
  for (const row of frame.histories) {
    assert.match(row.registrySha256, digests)
    assert.deepEqual(row.history, [...row.history].sort(compareReleases))
    assert.equal(new Set(row.history.map(release => release.version)).size, row.history.length)
    for (const release of row.history) {
      assert.equal(semver.valid(release.version), release.version)
      assert.equal(semver.prerelease(release.version), null)
      assert.ok(release.publishedAt >= start && release.publishedAt < end && new Date(release.publishedAt).toISOString() === release.publishedAt)
      assert.deepEqual(release, releaseFields({ version: release.version, engines: { node: release.nodeRange }, dist: { integrity: release.integrity } }, release.publishedAt))
    }
  }
  const eligible = frame.histories.filter(row => row.history.length >= revisionCount).sort(rankHistories)
  const groups = [true, false].map(initiallyAdmitted => eligible.filter(row => semver.satisfies(initialRuntime, row.history[0].nodeRange) === initiallyAdmitted))
  assert.ok(groups.every(group => group.length >= calibrationPerClass + holdoutPerClass), 'Too few histories in one initial compatibility class.')
  const select = (from, count) => groups.flatMap(group => group.slice(from, from + count)).sort(rankHistories).map(row => {
    const releases = Array.from({ length: revisionCount }, (_, index) => row.history[Math.floor(index * (row.history.length - 1) / (revisionCount - 1))])
    return { name: row.name, repository: row.repository, releases }
  })
  return { eligible: groups.map(group => group.length), calibration: select(0, calibrationPerClass), holdout: select(calibrationPerClass, holdoutPerClass) }
}

export function verifyHistoryCorpus(corpus, sourceBytes) {
  assert.equal(corpus.sourceSha256, sha256(sourceBytes))
  const groups = selectHistories(corpus, JSON.parse(sourceBytes))
  const selected = [...groups.calibration, ...groups.holdout]
  const releases = selected.flatMap(row => row.releases.map(release => ({ ...release, name: row.name })))
  assert.equal(corpus.manifests.length, releases.length)
  for (const [index, manifest] of corpus.manifests.entries()) {
    const { name, ...release } = releases[index]
    assert.equal(manifest.sourceSha256, sha256(manifest.text))
    const meta = JSON.parse(manifest.text)
    assert.equal(meta.name, name)
    assert.deepEqual(releaseFields(meta, release.publishedAt), release)
  }
  return { ...groups, manifests: releases.length }
}

export function makeNpmMemoryPlan(corpus, sourceBytes, configuration) {
  const { calibration, holdout } = verifyHistoryCorpus(corpus, sourceBytes)
  let manifestIndex = 0
  const npmHistories = [...calibration, ...holdout].map((row, index) => ({ seed: index + 1, packageName: row.name, repository: row.repository,
    releases: row.releases.map(release => ({ packageVersion: release.version, publishedAt: release.publishedAt,
      expectedRange: release.nodeRange, ...corpus.manifests[manifestIndex++] })) }))
  return { ...configuration, calibrationSeeds: npmHistories.slice(0, calibration.length).map(row => row.seed),
    holdoutSeeds: npmHistories.slice(calibration.length).map(row => row.seed), npmHistories }
}

async function collectConcurrently(items, work) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index])
    }
  }))
  return results
}

async function collect(sourceBytes) {
  const source = JSON.parse(sourceBytes)
  const { cases } = selectSources(source)
  const histories = await collectConcurrently(cases, async ({ name, repository }) => {
    const data = await readRegistry('/' + encodeURIComponent(name))
    const packument = JSON.parse(data)
    assert.equal(packument.name, name)
    const history = Object.entries(packument.versions).flatMap(([version, meta]) => {
      const publishedAt = packument.time[version]
      if (meta.name !== name || meta.version !== version || semver.valid(version) !== version || semver.prerelease(version) !== null
        || !(publishedAt >= start && publishedAt < end)) return []
      const fields = releaseFields(meta, publishedAt)
      return fields ? [fields] : []
    }).sort(compareReleases)
    return { name, repository, registrySha256: sha256(data), history }
  })
  const frame = { version: 1, seed, window: { start, end }, initialRuntime, histories }
  const { calibration, holdout } = selectHistories(frame, source)
  const selected = [...calibration, ...holdout].flatMap(row => row.releases.map(release => ({ name: row.name, version: release.version })))
  const manifests = await collectConcurrently(selected, async ({ name, version }) => {
    const bytes = await readRegistry('/' + encodeURIComponent(name) + '/' + encodeURIComponent(version))
    return { text: bytes.toString('utf8'), sourceSha256: sha256(bytes) }
  })
  return { ...frame, sourceSha256: sha256(sourceBytes), collectedAt: new Date().toISOString(), manifests }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [operation, path, output, ...extra] = process.argv.slice(2)
  if (!path || extra.length || !['collect', 'verify', 'prepare'].includes(operation) || (operation === 'prepare') !== Boolean(output)) {
    throw new Error('Choose collect <corpus.json.gz>, verify <corpus.json.gz>, or prepare <corpus.json.gz> <study-input.json>.')
  }
  const sourceBytes = await readFile(reportCorpus)
  const archive = operation === 'collect' ? null : await readFile(path)
  const corpus = archive ? JSON.parse(gunzipSync(archive)) : await collect(sourceBytes)
  if (operation === 'prepare') {
    const registration = JSON.parse(await readFile(new URL('registration.json', import.meta.url), 'utf8'))
    assert.equal(sha256(archive), registration.corpusSha256)
    const plan = JSON.stringify(makeNpmMemoryPlan(corpus, sourceBytes, registration.configuration), null, 2) + '\n'
    assert.equal(sha256(plan), registration.planSha256)
    await writeFile(output, plan, { flag: 'wx' })
  } else {
    const report = verifyHistoryCorpus(corpus, sourceBytes)
    if (operation === 'collect') await writeFile(path, gzipSync(JSON.stringify(corpus) + '\n', { level: 9 }), { flag: 'wx' })
    console.log(JSON.stringify({ frame: corpus.histories.length, eligibleByInitialOutcome: report.eligible,
      calibration: report.calibration.length, holdout: report.holdout.length, exactReleaseManifests: report.manifests }))
  }
}
