import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { openReorganizationCheckpoint } from '../build/src/bench/live-reorganization-trial.js'
import { contentHash } from '../build/src/kernel/canonical.js'
import { zeroUsage } from '../build/src/kernel/spec.js'
import { makeMemorySentinelPlans } from '../research/experiments/ibtracs-memory-sentinel/corpus.mjs'

const mac = process.platform === 'darwin'
assert.ok(mac || process.platform === 'linux')
const [entry, evidence] = process.argv.slice(2)
assert.ok(entry && evidence, 'Pass the packaged executable and an evidence directory.')
const executable = await realpath(entry)
const resources = mac ? join(dirname(executable), '../Resources') : join(dirname(executable), 'resources')
const mcpEntry = join(resources, 'app.asar/build/src/daemon/cli.js')
const exec = promisify(execFile)
await mkdir(evidence, { recursive: true })
// Keep the Unix socket path short even when the runner's default temp path is long.
const root = await mkdtemp('/tmp/omnicog-ci-')
const profile = join(root, 'profile')
const directory = join(root, 'data')
const fixturePath = '/packaged-browser-check'
const fixtureTitle = 'Omnicog browser check'
let requests = 0
const fixture = createServer((request, response) => {
  if (request.url !== fixturePath) { response.writeHead(404).end(); return }
  requests += 1
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  response.end(`<!doctype html><title>${fixtureTitle}</title><h1>${fixtureTitle}</h1>`)
})

let child, startError, socket, client, log = ''

async function waitFor(description, check, duration = 40_000) {
  let cause
  for (const deadline = Date.now() + duration; Date.now() < deadline;) {
    if (startError) throw startError
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      throw new Error(`Omnicog exited while waiting for ${description} (${child.exitCode ?? child.signalCode}).`)
    }
    try {
      const result = await check()
      if (result) return result
    } catch (error) { cause = error }
    await delay(200)
  }
  throw new Error(`Timed out waiting for ${description}.`, { cause })
}

let messageId = 0
async function cdp(method, params = {}, connection = socket) {
  const id = ++messageId
  const pending = Promise.withResolvers()
  function receive(event) {
    const message = JSON.parse(event.data)
    if (message.id !== id) return
    if (message.error) pending.reject(new Error(`${method} failed: ${message.error.message}`))
    else pending.resolve(message.result)
  }
  const timeout = setTimeout(() => pending.reject(new Error(`${method} timed out.`)), 15_000)
  connection.addEventListener('message', receive)
  try {
    connection.send(JSON.stringify({ id, method, params }))
    return await pending.promise
  } finally {
    clearTimeout(timeout)
    connection.removeEventListener('message', receive)
  }
}

async function evaluate(expression) {
  const response = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text)
  return response.result.value
}

async function linuxRendererSandbox(debugOrigin) {
  const response = await fetch(`${debugOrigin}/json/version`, { signal: AbortSignal.timeout(1_500) })
  const { webSocketDebuggerUrl } = await response.json()
  const connection = new WebSocket(webSocketDebuggerUrl)
  try {
    await once(connection, 'open', { signal: AbortSignal.timeout(10_000) })
    const { processInfo } = await cdp('SystemInfo.getProcessInfo', {}, connection)
    const renderers = processInfo.filter(process => process.type === 'renderer')
    assert.ok(renderers.length, 'The desktop did not report a Chromium renderer.')
    const filterCount = status => Number(/^Seccomp_filters:\s+(\d+)$/m.exec(status)?.[1] ?? 0)
    const browserFilters = filterCount(await readFile(`/proc/${child.pid}/status`, 'utf8'))
    const appArmorEnabled = (await readFile('/sys/module/apparmor/parameters/enabled', 'utf8').catch(() => '')).trim() === 'Y'
    const appArmorProfile = appArmorEnabled ? (await readFile(`/proc/${child.pid}/attr/current`, 'utf8')).trim() : undefined
    if (appArmorEnabled) assert.match(appArmorProfile, /^omnicog(?:\s|$)/)
    const checks = await Promise.all(renderers.map(async ({ id: pid }) => {
      const status = await readFile(`/proc/${pid}/status`, 'utf8')
      assert.match(status, /^NoNewPrivs:\s+1$/m)
      assert.match(status, /^Seccomp:\s+2$/m)
      const filters = filterCount(status)
      assert.ok(filters > browserFilters, 'The renderer did not install an additional seccomp filter.')
      return { pid, noNewPrivileges: true, seccompFilters: filters }
    }))
    return { appArmorEnabled, appArmorProfile, browserFilters, renderers: checks }
  } finally {
    connection.close()
  }
}

try {
  child = spawn(executable, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`], {
    detached: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '', OMNICOG_DATA_DIR: directory },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.on('error', error => { startError = error })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-100_000) })
  const { target, debugOrigin } = await waitFor('the packaged workbench', async () => {
    const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(log)?.[1] ??
      (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]
    assert.match(port, /^\d+$/)
    const debugOrigin = `http://127.0.0.1:${port}`
    const response = await fetch(`${debugOrigin}/json/list`, { signal: AbortSignal.timeout(1_500) })
    const target = (await response.json()).find(page => page.type === 'page' && page.url.includes('app.asar/dist/index.html'))
    return target && { target, debugOrigin }
  }, 75_000)
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open', { signal: AbortSignal.timeout(10_000) })
  const team = await waitFor('the sample team stations', () => evaluate(`(() => {
    const labels = [...document.querySelectorAll('.agent-stage-label')]
    const label = labels.find(item => item.dataset.agentId === 'coordinator' && !item.hidden)
    if (!label) return null
    label.click()
    return { agents: labels.length, name: label.querySelector('strong').textContent }
  })()`))
  assert.ok(team.agents >= 4)
  const workspace = await waitFor('an open agent workspace', () => evaluate(`(() => {
    const sidebar = document.querySelector('.observation-sidebar')
    if (!sidebar || sidebar.hidden || !sidebar.querySelector('[aria-label="Agent activity"]') ||
      !document.querySelector('.agent-stage-label[aria-pressed="true"]')) return null
    return { agent: sidebar.querySelector('.observed-selected strong').textContent,
      messages: sidebar.querySelectorAll('.observed-post').length }
  })()`))
  assert.equal(workspace.agent, team.name)
  assert.ok(workspace.messages > 0)
  await evaluate(`(() => {
    document.querySelector('[aria-label="Clear selected agent"]').click()
    document.querySelector('[aria-label="Close board"]').click()
  })()`)
  const desktop = await waitFor('the daemon, sample replay, and swarm map', () => evaluate(`(async () => {
    const surface = document.querySelector('.agent-stage-surface')
    if (!window.omnicog || !surface?.clientWidth || !surface.clientHeight ||
      (surface.dataset.renderer === '3D' && !surface.querySelector('canvas')) ||
      !document.querySelector('input[aria-label="Swarm replay time"]')) return null
    const { runs } = await window.omnicog.snapshot()
    const run = runs.find(entry => entry.id === 'sample')
    return run && { title: run.definition.name, status: run.status,
      renderer: surface.dataset.renderer, nodeIntegration: typeof window.require !== 'undefined' }
  })()`))
  assert.equal(desktop.status, 'complete')
  assert.equal(desktop.nodeIntegration, false)
  assert.ok(['List', '3D'].includes(desktop.renderer))
  desktop.agentWorkspace = workspace
  if (!mac) desktop.sandbox = await linuxRendererSandbox(debugOrigin)

  const latest = await evaluate(`(() => {
    const slider = document.querySelector('input[aria-label="Swarm replay time"]')
    slider.focus()
    return Number(slider.value)
  })()`)
  for (const type of ['keyDown', 'keyUp']) {
    await cdp('Input.dispatchKeyEvent', { type, key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
  }
  const replayStart = await waitFor('the first replay event', () => evaluate(`(() => {
    const slider = document.querySelector('input[aria-label="Swarm replay time"]')
    return slider.value === slider.min ? { time: Number(slider.value) } : null
  })()`))
  assert.ok(replayStart.time < latest)

  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  const url = `http://127.0.0.1:${fixture.address().port}${fixturePath}`
  await evaluate(`document.querySelector('button[aria-label="Tools"]').click()`)
  await waitFor('the Browser menu action', () => evaluate(`(() => {
    const action = [...document.querySelectorAll('.workbench-tools button')].find(button => button.textContent.trim() === 'Browser')
    if (!action) return false
    action.click()
    return true
  })()`))
  await waitFor('the optional Browser panel', () => evaluate(`Boolean(document.querySelector('input[aria-label="Browser address"]'))`))
  await evaluate(`window.omnicog.browser({ type: 'navigate', url: ${JSON.stringify(url)} })`)
  await waitFor('the native Browser tab response', () => evaluate(`(async () => {
    const state = await window.omnicog.browser()
    return state.tabs.some(tab => tab.title === ${JSON.stringify(fixtureTitle)} && tab.url === ${JSON.stringify(url)} && !tab.loading)
  })()`))
  assert.ok(requests >= 1)
  await evaluate(`document.querySelector('button[aria-label="Dismiss browser panel"]').click()`)
  const { data: screenshot } = await cdp('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(evidence, 'workbench.png'), Buffer.from(screenshot, 'base64'))

  client = new Client({ name: 'omnicog-package-check', version: '1.0.0' })
  const transport = new StdioClientTransport({ command: executable, args: [mcpEntry, 'mcp'],
    env: { ELECTRON_RUN_AS_NODE: '1', OMNICOG_DATA_DIR: directory } })
  await client.connect(transport, { timeout: 20_000 })
  const shared = await client.callTool({ name: 'observe_swarm', arguments: { id: 'sample' } })
  assert.equal(shared.structuredContent?.id, 'sample')
  const view = await client.readResource({ uri: 'ui://omnicog/swarm.html' })
  assert.ok(view.contents[0]?.text?.includes('<html'))
  const journal = await readFile(new URL('../research/experiments/verified-memory/followup.jsonl', import.meta.url), 'utf8')
  const archive = join(root, 'institution.jsonl')
  const grant = join(root, 'institution-mcp.json')
  const { run: runId, hash: head } = JSON.parse(journal.trim().split('\n').at(-1))
  await writeFile(archive, journal)
  await writeFile(grant, JSON.stringify({ version: 1, runs: [{ id: runId, head, archive }] }))
  await client.close()
  client = new Client({ name: 'omnicog-institution-package-check', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: executable, args: [mcpEntry, 'org', 'mcp', '--manifest', grant],
    env: { ELECTRON_RUN_AS_NODE: '1' } }), { timeout: 20_000 })
  const institutionalRead = await client.callTool({ name: 'inspect_institutional_run', arguments: { id: runId, head } })
  assert.equal(institutionalRead.structuredContent.decision.verdict, 'approved')
  const institutionalDenied = await client.callTool({ name: 'inspect_institutional_run', arguments: { id: 'other-run', head } })
  assert.equal(institutionalDenied.isError, true)
  await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Recording file"]')
    const transfer = new DataTransfer()
    transfer.items.add(new File([${JSON.stringify(journal)}], 'followup.jsonl'))
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  const institution = await waitFor('the institutional journal and completed decision', () => evaluate(`(() => {
    const panel = document.querySelector('.institution-view')
    if (!panel?.textContent.includes('Approval quorum reached')) return null
    return { verdict: panel.querySelector('.institution-verdict')?.textContent, memory: panel.textContent.includes('value total = 42'),
      receipt: panel.textContent.includes('independent-total') }
  })()`))
  assert.deepEqual(institution, { verdict: 'approved', memory: true, receipt: true })
  await evaluate(`document.querySelector('.institution-decision a').focus()`)
  for (const type of ['keyDown', 'keyUp']) {
    await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  }
  const provenance = await waitFor('the focused evidence receipt and its citations', () => evaluate(`(() => {
    const receipt = document.activeElement?.closest('.institution-receipt[open]')
    if (!receipt || !receipt.querySelector('summary')?.textContent.includes('independent-total')) return null
    return { citations: receipt.querySelectorAll('.institution-citations li').length,
      pinnedSource: /^[0-9a-f]{64}$/.test(receipt.querySelector('code')?.textContent) }
  })()`))
  assert.deepEqual(provenance, { citations: 3, pinnedSource: true })
  institution.provenance = provenance
  const { data: institutionScreenshot } = await cdp('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(evidence, 'institution.png'), Buffer.from(institutionScreenshot, 'base64'))
  await evaluate(`document.querySelector('.institution-view input[aria-label="Swarm replay time"]').focus()`)
  for (const type of ['keyDown', 'keyUp']) {
    await cdp('Input.dispatchKeyEvent', { type, key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
  }
  await waitFor('the pre-decision institution replay position', () =>
    evaluate(`document.querySelector('.institution-view')?.textContent.includes('Awaiting a recorded decision')`))
  assert.equal(await evaluate(`document.querySelector('.institution-citations') === null`), true)

  const onlineBackup = new URL('../research/experiments/online-backup-recovery/', import.meta.url)
  const backupSource = join(root, 'source-backup')
  await mkdir(backupSource)
  for (const database of ['ledger.sqlite', 'memory.sqlite']) {
    await writeFile(join(backupSource, database), gunzipSync(await readFile(new URL(database + '.gz', onlineBackup))))
  }
  await writeFile(join(backupSource, 'backup.json'), await readFile(new URL('backup.json', onlineBackup)))
  const recovery = JSON.parse(await readFile(new URL('summary.json', onlineBackup), 'utf8'))
  const packagedCommand = async (...args) => JSON.parse((await exec(executable, [mcpEntry, ...args], {
    timeout: 20_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })).stdout)
  const packagedOrg = (...args) => packagedCommand('org', ...args)
  const restored = await packagedOrg('restore', '--backup', backupSource, '--destination', join(root, 'restored'),
    '--manifest-sha256', recovery.manifestSha256)
  const copied = await packagedOrg('backup', '--ledger', restored.ledger, '--memory', restored.memory,
    '--destination', join(root, 'restored-backup'))
  assert.equal(restored.manifestSha256, recovery.manifestSha256)
  assert.equal(copied.manifest.ledger.journalHeads, restored.manifest.ledger.journalHeads)
  assert.equal(copied.manifest.ledger.events, recovery.captured.sequence)
  assert.equal(copied.manifest.memory.auditHeads, restored.manifest.memory.auditHeads)
  institution.backup = { manifestVerified: true, restoredEvents: copied.manifest.ledger.events, savedJournalHeads: copied.manifest.ledger.journalHeads }

  const sentinelSource = new URL('../research/experiments/ibtracs-memory-sentinel/', import.meta.url)
  const sentinelRegistration = JSON.parse(await readFile(new URL('registration.json', sentinelSource), 'utf8'))
  const windCorpus = JSON.parse(gunzipSync(await readFile(new URL('../ibtracs-memory-history/corpus.json.gz', sentinelSource))))
  const sentinelExpected = JSON.parse(await readFile(new URL('qwen-evidence.json', sentinelSource), 'utf8'))
  const sentinelInput = join(root, 'sentinel-input.json')
  const sentinelReport = join(root, 'sentinel-report.json')
  await Promise.all([
    writeFile(sentinelInput, JSON.stringify(makeMemorySentinelPlans(windCorpus, sentinelRegistration).qwen)),
    writeFile(sentinelReport, gunzipSync(await readFile(new URL('qwen-run.json.gz', sentinelSource)))),
  ])
  const sentinel = await packagedOrg('verify-memory', '--kind', 'memory-sentinel', '--input', sentinelInput,
    '--report', sentinelReport, '--sha256', sentinelExpected.rawSha256)
  assert.equal(sentinel.reportHash, sentinelExpected.reportHash)
  assert.equal(sentinel.measuredCalls, sentinelExpected.measuredCalls)
  assert.equal(sentinel.unresolvedChoiceDigests, 0)
  assert.equal(sentinel.summary.verifiedGate.passed, false)
  institution.memoryReplay = { reportHash: sentinel.reportHash, measuredCalls: sentinel.measuredCalls,
    passedQualification: sentinel.summary.verifiedGate.passed }

  const viabilitySource = new URL('../research/experiments/mirrored-viability/', import.meta.url)
  const [viabilityPlan, savedViability, viabilityProof] = await Promise.all([
    readFile(new URL('plan.json', viabilitySource)), readFile(new URL('run.json.gz', viabilitySource)),
    readFile(new URL('summary.json', viabilitySource), 'utf8').then(JSON.parse),
  ])
  assert.equal(contentHash(viabilityPlan), viabilityProof.planSha256)
  assert.equal(contentHash(savedViability), viabilityProof.reportSha256)
  const viabilityInput = join(root, 'viability-input.json')
  const viabilityReport = join(root, 'viability-report.json')
  await Promise.all([writeFile(viabilityInput, viabilityPlan), writeFile(viabilityReport, gunzipSync(savedViability))])
  const replayedViability = await packagedOrg('verify-viability', '--input', viabilityInput, '--report', viabilityReport)
  assert.equal(replayedViability.reportHash, viabilityProof.reportHash)
  assert.equal(replayedViability.measuredCalls, viabilityProof.inferenceCalls)
  assert.equal(replayedViability.legacyResponses, 0)
  assert.equal(replayedViability.acceptedEnvironments, viabilityProof.acceptedEnvironments)
  institution.viabilityReplay = { reportHash: replayedViability.reportHash, measuredCalls: replayedViability.measuredCalls,
    acceptedEnvironments: replayedViability.acceptedEnvironments }

  const probeSource = new URL('../research/experiments/paired-context-probes/', import.meta.url)
  const probeReplay = await packagedOrg('verify-probe', '--input', fileURLToPath(new URL('plan.json', probeSource)),
    '--report', fileURLToPath(new URL('probe-run.json', probeSource)),
    '--sha256', 'f0bce37a21b564a4762822b19556e3aa1b4c8d3dfae453a74f8b774d443b9967')
  assert.equal(probeReplay.complete, true)
  assert.equal(probeReplay.usable, 220)
  institution.probeReplay = { reportHash: probeReplay.reportHash, usable: probeReplay.usable }

  const handoffSource = new URL('../research/experiments/published-browser-handoff/', import.meta.url)
  const handoffProof = JSON.parse(await readFile(new URL('summary.json', handoffSource), 'utf8'))
  const handoffReport = join(root, 'handoff-report.json')
  await writeFile(handoffReport, gunzipSync(await readFile(new URL('run.json.gz', handoffSource))))
  const handoffReplay = await packagedOrg('verify-handoff', '--input', fileURLToPath(new URL('plan.json', handoffSource)),
    '--report', handoffReport, '--sha256', handoffProof.rawSha256)
  assert.equal(handoffReplay.reportHash, handoffProof.reports[0].reportHash)
  assert.equal(handoffReplay.measuredCalls, handoffProof.measuredCalls)
  assert.equal(handoffReplay.byCoverage.partial.verified.correct, 16)
  institution.handoffReplay = { reportHash: handoffReplay.reportHash, measuredCalls: handoffReplay.measuredCalls,
    partialCoverageCorrect: handoffReplay.byCoverage.partial.verified.correct }

  const checkpointPath = join(root, 'charter-progress.sqlite')
  const checkpointPlan = contentHash('packaged charter checkpoint fixture')
  const checkpoint = openReorganizationCheckpoint(checkpointPath, checkpointPlan)
  try {
    assert.equal(checkpoint.reserve('fixture', { requestHash: contentHash('fixture request'),
      limit: { ...zeroUsage, inputTokens: 20, outputTokens: 10, inferenceCalls: 1 } }), undefined)
    const status = await packagedCommand('bench', '--status', checkpointPath)
    assert.deepEqual(status, { kind: 'live-reorganization-study', planHash: checkpointPlan,
      reserved: 1, settled: 0, unsettled: 1, leaseActive: true, budgetBreached: false })
    institution.benchmarkCheckpoint = status
  } finally { checkpoint.close() }

  const dependencies = JSON.parse((await exec(executable, ['-e', `
    const assert = require('node:assert/strict')
    const { existsSync } = require('node:fs')
    const { createRequire } = require('node:module')
    const { join } = require('node:path')
    const archive = process.argv[1]
    const inside = createRequire(join(archive, 'package.json'))
    const zodManifest = inside.resolve('zod/package.json')
    for (const renderer of ['@a2ui/react', '@a2ui/web_core']) {
      assert.equal(existsSync(join(archive, 'node_modules', renderer, 'node_modules/zod')), false)
      assert.equal(createRequire(inside.resolve(renderer)).resolve('zod/package.json'), zodManifest)
    }
    const { z } = inside('zod/v3')
    let visited = 0
    const bounded = z.array(z.string().transform(value => { visited++; return value })).max(1)
    assert.equal(bounded.safeParse(['a', 'b']).success, false)
    assert.equal(visited, 0)
    assert.deepEqual(bounded.parse(['a']), ['a'])
    assert.equal(inside('@a2ui/web_core/v1_0').CommonSchemas.ComponentId.parse('component-1'), 'component-1')
    console.log(JSON.stringify({ zod: inside('zod/package.json').version, sharedRendererPackage: true, boundedCompatibilityParser: true }))
  `, join(resources, 'app.asar')], { timeout: 20_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })).stdout)
  assert.match(dependencies.zod, /^4\./)
  const result = { platform: process.platform, architecture: process.arch, desktop, replay: { latest, start: replayStart.time }, browser: { title: fixtureTitle, requests },
    institution, dependencies, mcp: { sampleId: shared.structuredContent.id, viewerBytes: Buffer.byteLength(view.contents[0].text), institutionalRun: runId } }
  await writeFile(join(evidence, 'evidence.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(result)
} finally {
  if (client) await client.close()
  socket?.close()
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    try { process.kill(-child.pid, 'SIGTERM') } catch (error) { if (error.code !== 'ESRCH') throw error }
    await Promise.race([exited, delay(3_000)])
  }
  fixture.closeAllConnections()
  fixture.close()
  await writeFile(join(evidence, 'electron.log'), log)
  await rm(root, { recursive: true, force: true })
}
