import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { parse } from 'csv-parse'
import { parse as parseSync } from 'csv-parse/sync'

const sourceUrl = 'https://www.ncei.noaa.gov/data/international-best-track-archive-for-climate-stewardship-ibtracs/v04r01/access/csv/ibtracs.since1980.list.v04r01.csv'
const day = 86_400_000
const seed = 20261208
const threshold = 40
const revisionCount = 17
const calibrationPairs = 6
const holdoutPairs = 12
const frameColumns = ['storm', 'season', 'basin', 'observedUtc', 'windKnots']
const rawColumns = ['SID', 'SEASON', 'BASIN', 'ISO_TIME', 'TRACK_TYPE', 'USA_WIND']
const stormId = /^\d{7}[NS]\d{5}$/
const basinCode = /^(EP|NA|NI|SI|SP|WP|SA)$/
const observationTime = /^\d{4}-\d{2}-\d{2}T(00|06|12|18):00:00Z$/
const digest = /^[a-f0-9]{64}$/
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const rank = row => sha256(JSON.stringify([seed, row.storm]))
const compareRank = (a, b) => compare(rank(a), rank(b)) || compare(a.storm, b.storm)

function frameRow({ SID, SEASON, BASIN, ISO_TIME, TRACK_TYPE, USA_WIND }) {
  const observedUtc = ISO_TIME.replace(' ', 'T') + 'Z'
  if (TRACK_TYPE !== 'main' || !stormId.test(SID) || !basinCode.test(BASIN) || !observationTime.test(observedUtc)
    || !/^\d{4}$/.test(SEASON) || +SEASON < 1990 || +SEASON > 2020 || !/^\d{1,3}$/.test(USA_WIND)
    || +USA_WIND < 5 || +USA_WIND > 250) return null
  return { storm: SID, season: Number(SEASON), basin: BASIN, observedUtc, windKnots: Number(USA_WIND) }
}

function groupTracks(frame) {
  const tracks = new Map()
  for (const row of parseSync(frame, { columns: frameColumns, from_line: 2, skip_empty_lines: true, max_record_size: 128 })) {
    const { storm, basin, observedUtc } = row
    const normalized = frameRow({ SID: storm, SEASON: row.season, BASIN: basin,
      ISO_TIME: observedUtc.slice(0, -1).replace('T', ' '), TRACK_TYPE: 'main', USA_WIND: row.windKnots })
    assert.ok(normalized && normalized.observedUtc === observedUtc && Number.isFinite(Date.parse(observedUtc)))
    const group = tracks.get(storm) ?? []
    group.push(normalized)
    tracks.set(storm, group)
  }
  return tracks
}

export function windSourceTracks(corpus) {
  assert.equal(corpus.version, 1)
  assert.equal(corpus.source.url, sourceUrl)
  assert.match(corpus.source.sha256, digest)
  assert.equal(corpus.source.version, 'v04r01')
  assert.equal(sha256(corpus.frameCsv), corpus.frameSha256)
  assert.equal(corpus.frameCsv.split('\n', 1)[0], frameColumns.join(','))
  const tracks = groupTracks(corpus.frameCsv)
  for (const [storm, rows] of tracks) {
    rows.sort((a, b) => compare(a.observedUtc, b.observedUtc))
    assert.equal(new Set(rows.map(row => row.observedUtc)).size, rows.length, `Duplicate observations for ${storm}.`)
  }
  return tracks
}

export function selectWindHistories(corpus) {
  const tracks = windSourceTracks(corpus)
  const eligible = []
  for (const [storm, rows] of tracks) {
    const start = Date.parse(rows[0].observedUtc) + 3 * day
    const observations = rows.filter(row => Date.parse(row.observedUtc) >= start)
    if (observations.length < revisionCount || Date.parse(observations.at(-1).observedUtc) - Date.parse(observations[0].observedUtc) < 14 * day) continue
    const { basin, season, windKnots } = observations[0]
    eligible.push({ storm, basin, season, aboveThreshold: windKnots >= threshold, observations })
  }
  const basins = [...new Set(eligible.map(row => row.basin))].sort(compare)
  const grouped = basins.map(basin => {
    const high = eligible.filter(row => row.basin === basin && row.aboveThreshold).sort(compareRank)
    const low = eligible.filter(row => row.basin === basin && !row.aboveThreshold).sort(compareRank)
    return { basin, high, low, pairs: Math.min(high.length, low.length) }
  })
  const matched = []
  for (let index = 0; index < Math.max(...grouped.map(group => group.pairs)); index++) {
    for (const group of grouped) if (index < group.pairs) matched.push([group.high[index], group.low[index]])
  }
  assert.ok(matched.length >= calibrationPairs + holdoutPairs, 'Insufficient basin-matched tracks for both partitions.')
  const select = pairs => pairs.flatMap(pair => [...pair].sort(compareRank)).map(({ observations, ...row }) => ({
    ...row, observations: Array.from({ length: revisionCount }, (_, index) => {
      const observation = observations[Math.floor(index * (observations.length - 1) / (revisionCount - 1))]
      return { observedUtc: observation.observedUtc, windKnots: observation.windKnots }
    }),
  }))
  return { tracks: tracks.size, observations: [...tracks.values()].reduce((count, rows) => count + rows.length, 0), eligible: eligible.length,
    basinFrame: grouped.map(({ basin, high, low, pairs }) => ({ basin, above: high.length, below: low.length, pairs })),
    calibration: select(matched.slice(0, calibrationPairs)), holdout: select(matched.slice(calibrationPairs, calibrationPairs + holdoutPairs)) }
}

export function makeIbtracsMemoryPlan(corpus, configuration) {
  const { calibration, holdout } = selectWindHistories(corpus)
  const ibtracsHistories = [...calibration, ...holdout].map(({ storm, observations }, index) => ({ seed: index + 1, storm, observations }))
  return { ...configuration, calibrationSeeds: ibtracsHistories.slice(0, calibration.length).map(row => row.seed),
    holdoutSeeds: ibtracsHistories.slice(calibration.length).map(row => row.seed), ibtracsHistories }
}

async function collect(path) {
  const hash = createHash('sha256')
  const source = createReadStream(path)
  source.on('data', bytes => hash.update(bytes))
  const stream = source.pipe(parse({ trim: true, skip_empty_lines: true, max_record_size: 4096, columns: fields => {
    assert.ok(rawColumns.every(name => fields.includes(name)))
    return fields.map(name => rawColumns.includes(name) ? name : false)
  } }))
  source.on('error', error => stream.destroy(error))
  const lines = [frameColumns.join(',')]
  for await (const row of stream) {
    const normalized = frameRow(row)
    if (normalized) lines.push(frameColumns.map(column => normalized[column]).join(','))
  }
  const frameCsv = lines.join('\n') + '\n'
  return { version: 1, source: { url: sourceUrl, version: 'v04r01', sha256: hash.digest('hex') }, frameCsv, frameSha256: sha256(frameCsv) }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [operation, path, output, ...extra] = process.argv.slice(2)
  if (!path || extra.length || !['collect', 'verify', 'prepare'].includes(operation) || (operation !== 'verify') !== Boolean(output)) {
    throw new Error('Choose collect <NOAA-source.csv> <corpus.json.gz>, verify <corpus.json.gz>, or prepare <corpus.json.gz> <study-input.json>.')
  }
  const archive = operation === 'collect' ? null : await readFile(path)
  const corpus = archive ? JSON.parse(gunzipSync(archive)) : await collect(path)
  if (operation === 'prepare') {
    const registration = JSON.parse(await readFile(new URL('registration.json', import.meta.url), 'utf8'))
    assert.equal(sha256(archive), registration.corpusSha256)
    const plan = JSON.stringify(makeIbtracsMemoryPlan(corpus, registration.configuration), null, 2) + '\n'
    assert.equal(sha256(plan), registration.planSha256)
    await writeFile(output, plan, { flag: 'wx' })
  } else {
    const { tracks, observations, eligible, basinFrame, calibration, holdout } = selectWindHistories(corpus)
    if (operation === 'collect') await writeFile(output, gzipSync(JSON.stringify(corpus) + '\n', { level: 9 }), { flag: 'wx' })
    console.log(JSON.stringify({ sourceSha256: corpus.source.sha256, tracks, observations, eligible, basinFrame,
      calibration: calibration.length, holdout: holdout.length }))
  }
}
