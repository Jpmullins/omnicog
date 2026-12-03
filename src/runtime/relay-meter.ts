import { randomUUID } from 'node:crypto'
import { Transform } from 'node:stream'
import { sha256Hex } from '../kernel/spec.js'
import type { InferenceReceipt, ModelFamily } from '../kernel/types.js'
import { computeInferenceCostUsd, estimateActiveFlops } from './pricing.js'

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
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cachedTokens: number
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
      if (typeof usage.input_tokens === 'number') acc.inputTokens = Math.max(acc.inputTokens, usage.input_tokens)
      if (typeof usage.output_tokens === 'number') acc.outputTokens = Math.max(acc.outputTokens, usage.output_tokens)
      if (typeof usage.cache_read_input_tokens === 'number') {
        acc.cachedTokens = Math.max(acc.cachedTokens, usage.cache_read_input_tokens)
      }
    }
    return
  }

  if (protocol === 'responses') {
    const resp = (obj.response ?? obj) as Record<string, unknown>
    if (typeof resp.id === 'string' && !acc.providerRequestId) acc.providerRequestId = resp.id
    const usage = resp.usage as Record<string, unknown> | undefined
    if (usage) {
      if (typeof usage.input_tokens === 'number') acc.inputTokens = Math.max(acc.inputTokens, usage.input_tokens)
      if (typeof usage.output_tokens === 'number') acc.outputTokens = Math.max(acc.outputTokens, usage.output_tokens)
      const outDet = usage.output_tokens_details as Record<string, unknown> | undefined
      if (typeof outDet?.reasoning_tokens === 'number') {
        acc.reasoningTokens = Math.max(acc.reasoningTokens, outDet.reasoning_tokens)
      }
      const inDet = usage.input_tokens_details as Record<string, unknown> | undefined
      if (typeof inDet?.cached_tokens === 'number') {
        acc.cachedTokens = Math.max(acc.cachedTokens, inDet.cached_tokens)
      }
    }
    return
  }

  if (protocol === 'completions') {
    const usage = obj.usage as Record<string, unknown> | undefined
    if (usage) {
      if (typeof usage.prompt_tokens === 'number') acc.inputTokens = Math.max(acc.inputTokens, usage.prompt_tokens)
      if (typeof usage.completion_tokens === 'number') acc.outputTokens = Math.max(acc.outputTokens, usage.completion_tokens)
      const compDet = usage.completion_tokens_details as Record<string, unknown> | undefined
      if (typeof compDet?.reasoning_tokens === 'number') {
        acc.reasoningTokens = Math.max(acc.reasoningTokens, compDet.reasoning_tokens)
      }
      const promptDet = usage.prompt_tokens_details as Record<string, unknown> | undefined
      if (typeof promptDet?.cached_tokens === 'number') {
        acc.cachedTokens = Math.max(acc.cachedTokens, promptDet.cached_tokens)
      }
    }
    return
  }

  if (protocol === 'gemini') {
    const meta = obj.usageMetadata as Record<string, unknown> | undefined
    if (meta) {
      if (typeof meta.promptTokenCount === 'number') acc.inputTokens = Math.max(acc.inputTokens, meta.promptTokenCount)
      if (typeof meta.candidatesTokenCount === 'number') acc.outputTokens = Math.max(acc.outputTokens, meta.candidatesTokenCount)
      if (typeof meta.thoughtsTokenCount === 'number') acc.reasoningTokens = Math.max(acc.reasoningTokens, meta.thoughtsTokenCount)
      if (typeof meta.cachedContentTokenCount === 'number') acc.cachedTokens = Math.max(acc.cachedTokens, meta.cachedContentTokenCount)
    }
  }
}

/**
 * Lossless passthrough Transform stream that tees JSON or SSE responses flowing through
 * serveCodingRelay() (Telemetry Path 2) to extract exact token usage and USD cost receipts
 * without altering a single byte delivered to the containerized coding agent.
 */
export function createRelayMeterTransform(options: RelayMeterOptions): Transform {
  const isSse = /^text\/event-stream\b/i.test(options.contentType)
  const usage: ParsedUsage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0 }
  const decoder = new TextDecoder()
  let sseBuffer = ''
  let jsonBuffer = ''
  let totalBytes = 0
  const maxCaptureBytes = 4_000_000

  const consumeJson = (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed || trimmed === '[DONE]') return
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        extractUsageFromObject(options.protocol, parsed as Record<string, unknown>, usage)
      }
    } catch {
      // Ignore partial or non-JSON SSE keepalives
    }
  }

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      totalBytes += chunk.byteLength
      if (totalBytes <= maxCaptureBytes) {
        const text = decoder.decode(chunk, { stream: true })
        if (isSse) {
          sseBuffer += text
          const lines = sseBuffer.split('\n')
          sseBuffer = lines.pop() ?? ''
          for (const line of lines) {
            if (line.startsWith('data:')) {
              consumeJson(line.slice(5))
            }
          }
        } else {
          jsonBuffer += text
        }
      }
      callback(null, chunk)
    },
    flush(callback) {
      const tail = decoder.decode()
      if (isSse) {
        sseBuffer += tail
        for (const line of sseBuffer.split('\n')) {
          if (line.startsWith('data:')) consumeJson(line.slice(5))
        }
      } else {
        jsonBuffer += tail
        consumeJson(jsonBuffer)
      }

      const now = Date.now()
      const totalTokens = usage.inputTokens + usage.outputTokens + usage.reasoningTokens
      const costUsd = computeInferenceCostUsd({
        model: options.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningTokens,
        cachedTokens: usage.cachedTokens,
      })
      const receipt: InferenceReceipt = {
        requestId: 'relay-' + randomUUID(),
        providerRequestId: usage.providerRequestId,
        agentId: options.agentId,
        modelFamily: options.modelFamily,
        modelSnapshot: options.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningTokens,
        cachedTokens: usage.cachedTokens,
        estimatedFlops: estimateActiveFlops(options.model, totalTokens),
        costUsd,
        latencyMs: Math.max(0, now - options.startedAt),
        promptHash: options.promptHash,
        outputHash: sha256Hex(isSse ? String(totalBytes) + '|' + usage.outputTokens : jsonBuffer.slice(0, 65536)),
        at: now,
      }
      try {
        options.onReceipt(receipt)
      } catch {
        // Telemetry callback must never corrupt the underlying relay stream
      }
      callback()
    },
  })
}
