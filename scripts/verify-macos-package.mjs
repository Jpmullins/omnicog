import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

assert.equal(process.platform, 'darwin')
const [bundle, evidence] = process.argv.slice(2)
assert.ok(bundle && evidence, 'Pass the extracted app bundle and an evidence directory.')
const executable = resolve(bundle, 'Contents/MacOS/Omnicog')
const mcpEntry = resolve(bundle, 'Contents/Resources/app.asar/build/src/daemon/cli.js')
await mkdir(evidence, { recursive: true })
// Keep the Unix socket path short even when the runner's default temp path is long.
const root = await mkdtemp('/tmp/omnicog-ci-')
const profile = join(root, 'profile')
const directory = join(root, 'data')
const fixturePath = '/macos-browser-check'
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
async function cdp(method, params = {}) {
  const id = ++messageId
  const pending = Promise.withResolvers()
  function receive(event) {
    const message = JSON.parse(event.data)
    if (message.id !== id) return
    if (message.error) pending.reject(new Error(`${method} failed: ${message.error.message}`))
    else pending.resolve(message.result)
  }
  const timeout = setTimeout(() => pending.reject(new Error(`${method} timed out.`)), 15_000)
  socket.addEventListener('message', receive)
  try {
    socket.send(JSON.stringify({ id, method, params }))
    return await pending.promise
  } finally {
    clearTimeout(timeout)
    socket.removeEventListener('message', receive)
  }
}

async function evaluate(expression) {
  const response = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text)
  return response.result.value
}

try {
  child = spawn(executable, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`], {
    detached: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '', OMNICOG_DATA_DIR: directory },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.on('error', error => { startError = error })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-100_000) })
  const target = await waitFor('the packaged workbench', async () => {
    const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(log)?.[1] ??
      (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]
    assert.match(port, /^\d+$/)
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1_500) })
    return (await response.json()).find(page => page.type === 'page' && page.url.includes('app.asar/dist/index.html'))
  }, 75_000)
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open', { signal: AbortSignal.timeout(10_000) })
  const desktop = await waitFor('the daemon, sample replay, and swarm map', () => evaluate(`(async () => {
    const surface = document.querySelector('.swarm-map-surface canvas')
    if (!window.omnicog || !surface?.clientWidth || !surface.clientHeight ||
      !document.querySelector('input[aria-label="Swarm replay time"]')) return null
    const { runs } = await window.omnicog.snapshot()
    const run = runs.find(entry => entry.id === 'sample')
    return run && { title: run.definition.name, status: run.status,
      renderer: surface.parentElement.dataset.renderer, nodeIntegration: typeof window.require !== 'undefined' }
  })()`))
  assert.equal(desktop.status, 'complete')
  assert.equal(desktop.nodeIntegration, false)
  assert.ok(['2D', '3D'].includes(desktop.renderer))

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

  client = new Client({ name: 'omnicog-macos-package-check', version: '1.0.0' })
  const transport = new StdioClientTransport({ command: executable, args: [mcpEntry, 'mcp'],
    env: { ELECTRON_RUN_AS_NODE: '1', OMNICOG_DATA_DIR: directory } })
  await client.connect(transport, { timeout: 20_000 })
  const shared = await client.callTool({ name: 'observe_swarm', arguments: { id: 'sample' } })
  assert.equal(shared.structuredContent?.id, 'sample')
  const view = await client.readResource({ uri: 'ui://omnicog/swarm.html' })
  assert.ok(view.contents[0]?.text?.includes('<html'))
  const result = { architecture: process.arch, desktop, replay: { latest, start: replayStart.time }, browser: { title: fixtureTitle, requests },
    mcp: { sampleId: shared.structuredContent.id, viewerBytes: Buffer.byteLength(view.contents[0].text) } }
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
