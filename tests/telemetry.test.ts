import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import type { RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { serveA2aWorker } from '../src/daemon/a2a-worker.js'
import { serveCodingRelay } from '../src/daemon/coding-container.js'
import { infer } from '../src/daemon/providers.js'
import { Store } from '../src/daemon/store.js'
import { WorkerPool } from '../src/daemon/worker-pool.js'
import type { InferenceReceipt } from '../src/kernel/types.js'
import { computeInferenceCostUsd, createRelayMeterTransform, estimateActiveFlops } from '../src/runtime/index.js'

async function startHttpServer(handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP address')
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }),
  }
}

test('providers.infer captures exact non-double-counted OpenAI reasoning tokens, system separation, logprobs, and retries HTTP 429', async () => {
  let attempts = 0
  let capturedBody: Record<string, unknown> | undefined

  const mock = await startHttpServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    capturedBody = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
    attempts += 1
    if (attempts === 1) {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' })
      res.end(JSON.stringify({ error: { message: 'rate limited' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req-upstream-42' })
    res.end(JSON.stringify({
      id: 'chatcmpl-99',
      model: 'gpt-5-mini-2026-01',
      choices: [{
        message: { content: 'Verified result.', reasoning_content: 'Checked bounds.' },
        logprobs: { content: [{ token: 'Verified', logprob: -0.05, top_logprobs: [{ token: 'Verified', logprob: -0.05 }] }] },
      }],
      usage: {
        prompt_tokens: 1000,
        completion_tokens: 250, // OpenAI completion_tokens INCLUDES the 150 reasoning tokens!
        completion_tokens_details: { reasoning_tokens: 150 },
        prompt_tokens_details: { cached_tokens: 400 },
      },
    }))
  })

  try {
    const result = await infer({
      provider: { id: 'p1', name: 'Mock', kind: 'compatible', baseUrl: mock.baseUrl + '/v1', model: 'gpt-5-mini' },
      agentId: 'analyst-beta',
      systemPrompt: 'You are an independent verifier.',
      userPrompt: 'Check theorem 1.',
      decoding: { temperature: 0.2, seed: 7, maxTokens: 512, requestLogprobs: true },
      signal: AbortSignal.timeout(10_000),
      retry: { maxAttempts: 3, baseDelayMs: 50 },
    })

    assert.equal(attempts, 2, 'Should retry transient HTTP 429 once and succeed')
    assert.equal(result.text, 'Verified result.')
    assert.equal(result.reasoningText, 'Checked bounds.')
    assert.equal(result.receipt.providerRequestId, 'req-upstream-42')
    assert.equal(result.receipt.modelSnapshot, 'gpt-5-mini-2026-01')
    assert.equal(result.receipt.inputTokens, 1000)
    // OpenAI completion_tokens=250 with reasoning_tokens=150 -> visible outputTokens=100, reasoningTokens=150 (total output=250, NEVER 400!)
    assert.equal(result.receipt.outputTokens, 100)
    assert.equal(result.receipt.reasoningTokens, 150)
    assert.equal(result.receipt.cachedTokens, 400)
    // Exact USD check for gpt-5-mini ($0.40/M uncached in, $0.10/M cached in, $1.60/M out):
    // (600 * 0.4 + 400 * 0.1 + 250 * 1.6) / 1e6 = (240 + 40 + 400) / 1e6 = 0.00068
    assert.equal(result.receipt.costUsd, 0.00068)
    assert.ok(result.receipt.estimatedFlops > 0)
    assert.equal(result.receipt.logprobs?.[0]?.token, 'Verified')

    const msgs = capturedBody?.messages as { role: string; content: string }[]
    assert.equal(msgs[0].role, 'system')
    assert.equal(msgs[1].role, 'user')
    assert.equal(capturedBody?.seed, 7)
    assert.equal(capturedBody?.logprobs, true)
  } finally {
    await mock.close()
  }
})

test('RelayMeterTransform normalizes Anthropic cache tokens, handles chunked multi-line SSE and >4MB streams losslessly', async () => {
  const runChunkedCase = async (protocol: 'messages' | 'responses' | 'completions' | 'gemini', contentType: string, chunks: Buffer[]) => {
    let captured: InferenceReceipt | undefined
    const meter = createRelayMeterTransform({
      protocol,
      model: protocol === 'messages' ? 'claude-sonnet-4-20250514' : protocol === 'gemini' ? 'gemini-2.5-pro' : 'gpt-5',
      modelFamily: protocol === 'messages' ? 'anthropic' : protocol === 'gemini' ? 'google' : 'openai',
      agentId: 'coder-1',
      promptHash: 'a'.repeat(64),
      startedAt: Date.now() - 25,
      contentType,
      onReceipt: r => { captured = r },
    })
    const out: Buffer[] = []
    await pipeline(
      Readable.from(chunks),
      meter,
      async function (source) { for await (const chunk of source) out.push(Buffer.from(chunk)) },
    )
    assert.equal(Buffer.concat(out).toString('utf8'), Buffer.concat(chunks).toString('utf8'), 'Relay meter must be byte-for-byte lossless')
    assert.ok(captured)
    return captured!
  }

  // 1. Anthropic multi-line data: SSE split across tiny chunks with cache_read + cache_creation!
  const anthropicSse = [
    'event: message_start',
    'data: {"type":"message_start",',
    'data: "message":{"id":"msg_1","usage":{"input_tokens":50,"cache_read_input_tokens":10000,"cache_creation_input_tokens":200}}}',
    '',
    'event: message_delta',
    'data: {"type":"message_delta","usage":{"output_tokens":120}}',
    '',
  ].join('\n')
  const tinyChunks: Buffer[] = []
  for (let i = 0; i < anthropicSse.length; i += 17) tinyChunks.push(Buffer.from(anthropicSse.slice(i, i + 17)))
  const r1 = await runChunkedCase('messages', 'text/event-stream', tinyChunks)
  assert.equal(r1.inputTokens, 10250, 'Anthropic inputTokens must include uncached + cache_read + cache_creation')
  assert.equal(r1.cachedTokens, 10000)
  assert.equal(r1.outputTokens, 120)
  assert.equal(r1.providerRequestId, 'msg_1')
  // claude-sonnet-4: (50*3 + 10000*0.3 + 200*3.75 + 120*15) / 1e6 = (150 + 3000 + 750 + 1800) / 1e6 = 0.0057
  assert.equal(r1.costUsd, 0.0057)

  // 2. OpenAI Responses SSE > 4.2 MB stream must STILL capture final response.completed usage!
  const fillerChunk = Buffer.from('data: {"type":"response.output_text.delta","delta":"' + 'x'.repeat(65_000) + '"}\n\n')
  const bigStream: Buffer[] = Array.from({ length: 68 }, () => fillerChunk) // ~4.4 MB
  bigStream.push(Buffer.from(
    'event: response.completed\n' +
    'data: {"type":"response.completed","response":{"id":"resp_big","usage":{"input_tokens":800,"output_tokens":300,"output_tokens_details":{"reasoning_tokens":90}}}}\n\n',
  ))
  const r2 = await runChunkedCase('responses', 'text/event-stream', bigStream)
  assert.equal(r2.inputTokens, 800)
  assert.equal(r2.outputTokens, 210, 'Visible outputTokens = 300 - 90 reasoning')
  assert.equal(r2.reasoningTokens, 90)

  // 3. Gemini JSON (candidatesTokenCount excludes thoughtsTokenCount)
  const geminiJson = JSON.stringify({
    usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 200, thoughtsTokenCount: 50, cachedContentTokenCount: 120 },
  })
  const r3 = await runChunkedCase('gemini', 'application/json', [Buffer.from(geminiJson)])
  assert.equal(r3.inputTokens, 600)
  assert.equal(r3.outputTokens, 200)
  assert.equal(r3.reasoningTokens, 50)
  assert.equal(r3.cachedTokens, 120)

  assert.ok(computeInferenceCostUsd({ model: 'claude-sonnet-4', inputTokens: 1000, outputTokens: 500 }) > 0)
  assert.ok(estimateActiveFlops('qwen-32b', 1000) > 1e13)
})

test('Telemetry Path 2: serveCodingRelay meters SSE over Unix socket, enforces budget cutoff, and catches throwing checkBudget', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-relay-'))
  const mockUpstream = await startHttpServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('event: response.completed\n')
    res.write('data: {"type":"response.completed","response":{"id":"resp_relay","usage":{"input_tokens":420,"output_tokens":80}}}\n\n')
    res.end()
  })

  try {
    const sockPath = join(dir, 'relay.sock')
    const receipts: InferenceReceipt[] = []
    let mode: 'allow' | 'deny' | 'throw' = 'allow'
    const stop = await serveCodingRelay(
      sockPath,
      'codex',
      { provider: { id: 'p', name: 'Mock', kind: 'compatible', baseUrl: mockUpstream.baseUrl + '/v1', model: 'gpt-5-mini' } },
      'gpt-5-mini',
      AbortSignal.timeout(10_000),
      {
        agentId: 'coder-codex',
        onReceipt: r => receipts.push(r),
        checkBudget: () => {
          if (mode === 'throw') throw new Error('db offline')
          return mode === 'allow' ? { allowed: true } : { allowed: false, reason: 'USD cap reached' }
        },
      },
    )

    const postUnix = (body: object) => new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = httpRequest({ socketPath: sockPath, path: '/v1/responses', method: 'POST', headers: { 'content-type': 'application/json' } }, res => {
        const chunks: Buffer[] = []
        res.on('data', c => chunks.push(c as Buffer))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }))
      })
      req.on('error', reject)
      req.end(JSON.stringify(body))
    })

    const first = await postUnix({ model: 'gpt-5-mini', input: 'hi' })
    assert.equal(first.status, 200)
    assert.equal(receipts.length, 1)
    assert.equal(receipts[0].inputTokens, 420)
    assert.equal(receipts[0].outputTokens, 80)

    mode = 'deny'
    const second = await postUnix({ model: 'gpt-5-mini', input: 'over budget' })
    assert.equal(second.status, 429)
    assert.match(second.text, /USD cap reached/)

    mode = 'throw'
    const third = await postUnix({ model: 'gpt-5-mini', input: 'throws' })
    assert.equal(third.status, 500)

    await stop()
  } finally {
    await mockUpstream.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Telemetry Path 3: remote A2A worker emits validated InferenceReceipt verified locally by WorkerPool', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-a2a-'))
  const mockLlm = await startHttpServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      id: 'chat-a2a-1',
      model: 'qwen-32b',
      choices: [{ message: { content: 'Remote worker evidence report.' } }],
      usage: { prompt_tokens: 300, completion_tokens: 90 },
    }))
  })

  const token = 'cie-worker-token-1234567890abcdef'
  const worker = await serveA2aWorker({
    provider: { id: 'p-a2a', name: 'Local', kind: 'compatible', baseUrl: mockLlm.baseUrl + '/v1', model: 'qwen-32b' },
    token,
    name: 'CIE Telemetry Worker',
    slots: 2,
  })
  const store = new Store(join(dir, 'state.json'))
  const pool = new WorkerPool(store)

  try {
    await pool.connect({ id: 'w1', baseUrl: worker.url }, token)
    const lease = pool.take(['w1'])
    assert.ok(lease)
    const captured: InferenceReceipt[] = []
    const answer = await lease.generate('Analyze dataset.', AbortSignal.timeout(10_000), () => undefined, r => captured.push(r))
    lease.release()

    assert.equal(answer, 'Remote worker evidence report.')
    assert.equal(captured.length, 1, 'WorkerPool must deduplicate and emit exactly one verified InferenceReceipt')
    assert.equal(captured[0].inputTokens, 300)
    assert.equal(captured[0].outputTokens, 90)
    assert.equal(captured[0].modelFamily, 'open-weight')
    assert.ok(captured[0].costUsd > 0)
  } finally {
    await worker.close()
    await mockLlm.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
