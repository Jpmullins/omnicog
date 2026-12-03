import { randomUUID } from 'node:crypto'
import { Transform } from 'node:stream'
import { sha256Hex } from '../kernel/spec.js'
import { inferenceReceiptSchema } from '../kernel/types.js'
import type { InferenceReceipt, ModelFamily } from '../kernel/types.js'
import { computeInferenceCostUsd, estimateActiveFlops, safeTokenInt } from './pricing.js'

export type RelayProtocol = 'messages' | 'responses' | 'completions' | 'gemini'

export type RelayMeterOptions = {
  protocol: RelayProtocol
  model: string
  modelFamily: ModelFamily
  agentId: string
  promptHash: string
  startedAt: number
  contentType: string
  onReceipt: (receipt: InferenceReceipt) => void
}

type ParsedUsage = {
  rawInputTokens: number
  rawOutputTokens: number
  reasoningTokens: number
  cachedTokens: number
  cacheCreationTokens: number
  providerRequestId?: string
}

function extractUsageFromObject(protocol: RelayProtocol, obj: Record<string, unknown>, acc: ParsedUsage): void {
  if (typeof obj.id === 'string' && !acc.providerRequestId) {
    acc.providerRequestId = obj.id
  }

  if (protocol === 'messages') {
    const msg = obj.message as Record<string, unknown> | undefined
    if (msg && typeof msg.id === 'string' && !acc.providerRequestId) acc.providerRequestId = msg.id
    const usage = (obj.usage ?? msg?.usage) as Record<string, unknown> | undefined
    if (usage) {
      acc.rawInputTokens = Math.max(acc.rawInputTokens, safeTokenInt(usage.input_tokens))
      acc.rawOutputTokens = Math.max(acc.rawOutputTokens, safeTokenInt(usage.output_tokens))
      acc.cachedTokens = Math.max(acc.cachedTokens, safeTokenInt(usage.cache_read_input_tokens))
      acc.cacheCreationTokens = Math.max(acc.cacheCreationTokens, safeTokenInt(usage.cache_creation_input_tokens))
    }
    return
  }

  if (protocol === 'responses') {
    const resp = (obj.response ?? obj) as Record<string, unknown>
    if (typeof resp.id === 'string' && !acc.providerRequestId) acc.providerRequestId = resp.id
    const usage = resp.usage as Record<string, unknown> | undefined
    if (usage) {
      acc.rawInputTokens = Math.max(acc.rawInputTokens, safeTokenInt(usage.input_tokens))
      acc.rawOutputTokens = Math.max(acc.rawOutputTokens, safeTokenInt(usage.output_tokens))
      const outDet = usage.output_tokens_details as Record<string, unknown> | undefined
      acc.reasoningTokens = Math.max(acc.reasoningTokens, safeTokenInt(outDet?.reasoning_tokens))
      const inDet = usage.input_tokens_details as Record<string, unknown> | undefined
      acc.cachedTokens = Math.max(acc.cachedTokens, safeTokenInt(inDet?.cached_tokens))
    }
    return
  }

  if (protocol === 'completions') {
    const usage = obj.usage as Record<string, unknown> | undefined
    if (usage) {
      acc.rawInputTokens = Math.max(acc.rawInputTokens, safeTokenInt(usage.prompt_tokens))
      acc.rawOutputTokens = Math.max(acc.rawOutputTokens, safeTokenInt(usage.completion_tokens))
      const compDet = usage.completion_tokens_details as Record<string, unknown> | undefined
      acc.reasoningTokens = Math.max(acc.reasoningTokens, safeTokenInt(compDet?.reasoning_tokens))
      const promptDet = usage.prompt_tokens_details as Record<string, unknown> | undefined
      acc.cachedTokens = Math.max(acc.cachedTokens, safeTokenInt(promptDet?.cached_tokens))
    }
    return
  }

  if (protocol === 'gemini') {
    const meta = obj.usageMetadata as Record<string, unknown> | undefined
    if (meta) {
      acc.rawInputTokens = Math.max(acc.rawInputTokens, safeTokenInt(meta.promptTokenCount))
      acc.rawOutputTokens = Math.max(acc.rawOutputTokens, safeTokenInt(meta.candidatesTokenCount))
      acc.reasoningTokens = Math.max(acc.reasoningTokens, safeTokenInt(meta.thoughtsTokenCount))
      acc.cachedTokens = Math.max(acc.cachedTokens, safeTokenInt(meta.cachedContentTokenCount))
    }
  }
}

/**
 * Normalizes provider-specific token semantics into standardized InferenceReceipt fields:
 * - Anthropic: input_tokens is uncached only -> total inputTokens = rawInput + cacheRead + cacheCreation.
 * - OpenAI (responses/completions): output_tokens / completion_tokens INCLUDES reasoning_tokens -> visible outputTokens = max(0, rawOutput - reasoningTokens).
 * - Gemini: promptTokenCount includes cached; candidatesTokenCount excludes thoughtsTokenCount -> pass through directly.
 */
export function normalizeProtocolTokens(protocol: RelayProtocol, acc: ParsedUsage): {
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cachedTokens: number
  cacheCreationTokens: number
} {
  if (protocol === 'messages') {
    return {
      inputTokens: acc.rawInputTokens + acc.cachedTokens + acc.cacheCreationTokens,
      outputTokens: acc.rawOutputTokens,
      reasoningTokens: acc.reasoningTokens,
      cachedTokens: acc.cachedTokens,
      cacheCreationTokens: acc.cacheCreationTokens,
    }
  }
  if (protocol === 'responses' || protocol === 'completions') {
    return {
      inputTokens: acc.rawInputTokens,
      outputTokens: Math.max(0, acc.rawOutputTokens - acc.reasoningTokens),
      reasoningTokens: acc.reasoningTokens,
      cachedTokens: Math.min(acc.rawInputTokens, acc.cachedTokens),
      cacheCreationTokens: 0,
    }
  }
  return {
    inputTokens: acc.rawInputTokens,
    outputTokens: acc.rawOutputTokens,
    reasoningTokens: acc.reasoningTokens,
    cachedTokens: Math.min(acc.rawInputTokens, acc.cachedTokens),
    cacheCreationTokens: 0,
  }
}

/**
 * Lossless passthrough Transform stream that tees JSON or SSE responses flowing through
 * serveCodingRelay() (Telemetry Path 2) to extract exact token usage and USD cost receipts
 * without altering a single byte delivered to the containerized coding agent.
 * Handles >4 MB SSE streams (bounding per-event buffers rather than total stream length),
 * multi-line SSE `data:` frames per spec, and partial usage emission on stream abort/destroy.
 */
export function createRelayMeterTransform(options: RelayMeterOptions): Transform {
  const isSse = /^text\/event-stream\b/i.test(options.contentType)
  const usage: ParsedUsage = {
    rawInputTokens: 0,
    rawOutputTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    cacheCreationTokens: 0,
  }
  const decoder = new TextDecoder()
  let sseLineBuffer = ''
  let sseEventDataLines: string[] = []
  let sseEventChars = 0
  let jsonBuffer = ''
  let totalBytes = 0
  let emitted = false
  const maxEventChars = 4_000_000

  const consumeJson = (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed || trimmed === '[DONE]') return
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        extractUsageFromObject(options.protocol, parsed as Record<string, unknown>, usage)
      }
    } catch {
      // Ignore non-JSON SSE keepalives
    }
  }

  const flushSseEvent = () => {
    if (sseEventDataLines.length === 0) return
    const payload = sseEventDataLines.join('\n')
    sseEventDataLines = []
    sseEventChars = 0
    consumeJson(payload)
  }

  const processSseLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line === '') {
      flushSseEvent()
      return
    }
    if (line.startsWith('data:')) {
      const value = line.slice(5).trimStart()
      if (sseEventChars + value.length <= maxEventChars) {
        sseEventDataLines.push(value)
        sseEventChars += value.length
      }
    }
  }

  const emitReceiptOnce = (onlyIfNonZero: boolean) => {
    if (emitted) return
    const norm = normalizeProtocolTokens(options.protocol, usage)
    const totalTokens = norm.inputTokens + norm.outputTokens + norm.reasoningTokens
    if (onlyIfNonZero && totalTokens === 0) return
    emitted = true
    const now = Date.now()
    const costUsd = computeInferenceCostUsd({
      model: options.model,
      inputTokens: norm.inputTokens,
      outputTokens: norm.outputTokens,
      reasoningTokens: norm.reasoningTokens,
      cachedTokens: norm.cachedTokens,
      cacheCreationTokens: norm.cacheCreationTokens,
    })
    const receipt = inferenceReceiptSchema.parse({
      requestId: 'relay-' + randomUUID(),
      providerRequestId: usage.providerRequestId,
      agentId: options.agentId,
      modelFamily: options.modelFamily,
      modelSnapshot: options.model,
      inputTokens: norm.inputTokens,
      outputTokens: norm.outputTokens,
      reasoningTokens: norm.reasoningTokens,
      cachedTokens: norm.cachedTokens,
      estimatedFlops: estimateActiveFlops(options.model, totalTokens),
      costUsd,
      latencyMs: Math.max(0, now - options.startedAt),
      promptHash: options.promptHash,
      outputHash: sha256Hex(isSse ? String(totalBytes) + '|' + norm.outputTokens + '|' + norm.reasoningTokens : jsonBuffer.slice(0, 65536)),
      at: now,
    })
    try {
      options.onReceipt(receipt)
    } catch {
      // Telemetry callback must never corrupt the underlying relay stream
    }
  }

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      totalBytes += chunk.byteLength
      if (isSse) {
        const text = decoder.decode(chunk, { stream: true })
        sseLineBuffer += text
        const lines = sseLineBuffer.split('\n')
        sseLineBuffer = lines.pop() ?? ''
        // Bound pathological newline-free SSE lines
        if (sseLineBuffer.length > maxEventChars) sseLineBuffer = ''
        for (const line of lines) processSseLine(line)
      } else if (jsonBuffer.length < maxEventChars) {
        jsonBuffer += decoder.decode(chunk, { stream: true })
        if (jsonBuffer.length > maxEventChars) jsonBuffer = jsonBuffer.slice(0, maxEventChars)
      }
      callback(null, chunk)
    },
    flush(callback) {
      const tail = decoder.decode()
      if (isSse) {
        sseLineBuffer += tail
        if (sseLineBuffer) {
          for (const line of sseLineBuffer.split('\n')) processSseLine(line)
        }
        flushSseEvent()
      } else {
        if (jsonBuffer.length < maxEventChars) jsonBuffer += tail
        consumeJson(jsonBuffer)
      }
      emitReceiptOnce(false)
      callback()
    },
    destroy(err, callback) {
      if (isSse) flushSseEvent()
      emitReceiptOnce(true)
      callback(err)
    },
  })
}
