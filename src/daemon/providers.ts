import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { sha256Hex } from '../kernel/spec.js'
import { inferenceReceiptSchema } from '../kernel/types.js'
import type { DecodingParams, InferenceReceipt, TokenLogprob } from '../kernel/types.js'
import { computeInferenceCostUsd, estimateActiveFlops, inferModelFamily, safeTokenInt } from '../runtime/pricing.js'
import { providerSchema } from '../shared/protocol.js'
import type { Discovery, Provider, ProviderModel, ProviderRoute } from '../shared/protocol.js'

const origins = {
  openai: 'https://api.openai.com/v1',
  'openai-plan': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
}

type ProviderEndpoint = Pick<Provider, 'kind' | 'baseUrl'>

export function providerUrl(provider: ProviderEndpoint): string {
  if (provider.kind !== 'compatible') return origins[provider.kind]
  const url = new URL(provider.baseUrl)
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Enter an endpoint URL without credentials, a query, or a fragment.')
  }
  return url.href.replace(/\/+$/, '')
}

export function validateKey(provider: ProviderEndpoint, key?: string): void {
  if (!key) return
  const url = new URL(providerUrl(provider))
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Use HTTPS or an SSH-forwarded loopback endpoint when sending an API key.')
  }
}

function modelHeaders(kind: Provider['kind'], key?: string): Record<string, string> {
  if (kind === 'anthropic') return { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01' }
  if (kind === 'gemini') return { 'x-goog-api-key': key ?? '' }
  return key ? { authorization: 'Bearer ' + key } : {}
}

async function request(url: string, signal: AbortSignal, options: RequestInit = {}, timeoutMs = 120_000): Promise<unknown> {
  const response = await fetch(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
  })
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 429) throw new Error('Provider quota or rate limit reached.')
    if (response.status === 401 || response.status === 403) throw new Error('Provider credentials or model access need attention.')
    throw new Error('Provider returned HTTP ' + response.status + '.')
  }
  const reader = response.body?.getReader()
  if (!reader) throw new Error('The provider returned an empty response.')
  const decoder = new TextDecoder()
  let size = 0
  let body = ''
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > 4_000_000) throw new Error('The provider response exceeded the size limit.')
      body += decoder.decode(next.value, { stream: true })
    }
    return JSON.parse(body + decoder.decode())
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

const catalogId = providerSchema.shape.model
const catalogLabel = z.string().trim().min(1).max(160)
const modelEntry = z.object({ id: catalogId, display_name: z.unknown().optional(), lifecycle: z.unknown().optional() })
const geminiEntry = z.object({ name: z.string().startsWith('models/').transform(name => name.slice(7)).pipe(catalogId),
  displayName: z.unknown().optional(), supportedGenerationMethods: z.array(z.string()).optional() })
const modelPage = z.object({ data: z.array(z.unknown()), has_more: z.boolean().optional(), last_id: z.string().max(2048).nullish() })
const geminiPage = z.object({ models: z.array(z.unknown()).default([]), nextPageToken: z.string().max(2048).optional() })

export async function listProviderModels(provider: Omit<ProviderRoute, 'ssh'>, key: string, signal: AbortSignal): Promise<ProviderModel[]> {
  validateKey(provider, key)
  if (provider.kind !== 'compatible' && !key) throw new Error('Enter an API key to load models.')
  const url = new URL(providerUrl(provider) + '/models')
  const headers = { accept: 'application/json', ...modelHeaders(provider.kind, key) }
  const models = new Map<string, ProviderModel>()
  const cursors = new Set<string>()
  const gemini = provider.kind === 'gemini'
  const anthropic = provider.kind === 'anthropic'
  if (gemini) url.searchParams.set('pageSize', '100')
  if (anthropic) url.searchParams.set('limit', '100')

  function add(id: string, label?: unknown) {
    if (models.has(id)) return
    if (models.size >= 2500) throw new Error('The model catalog exceeded the lookup limit. Enter a model ID directly.')
    models.set(id, { id, label: catalogLabel.safeParse(label).data })
  }

  for (let page = 0; page < 16; page++) {
    const response = await request(url.href, signal, { headers })
    let cursor: string | undefined | null
    if (gemini) {
      const result = geminiPage.safeParse(response)
      if (!result.success) throw new Error('The provider did not return a recognized model catalog.')
      for (const entry of result.data.models) {
        const model = geminiEntry.safeParse(entry).data
        if (model?.supportedGenerationMethods?.includes('generateContent')) add(model.name, model.displayName)
      }
      cursor = result.data.nextPageToken
    } else {
      const result = modelPage.safeParse(response)
      if (!result.success) throw new Error('The provider did not return a recognized model catalog.')
      for (const entry of result.data.data) {
        const model = modelEntry.safeParse(entry).data
        if (model && model.lifecycle !== 'retired') add(model.id, model.display_name)
      }
      if (anthropic && result.data.has_more) {
        cursor = result.data.last_id
        if (!cursor) throw new Error('The provider returned an incomplete model catalog.')
      }
    }
    if (!cursor) return [...models.values()]
    if (cursors.has(cursor)) throw new Error('The provider repeated a model catalog page.')
    cursors.add(cursor)
    url.searchParams.set(gemini ? 'pageToken' : 'after_id', cursor)
  }
  throw new Error('The model catalog exceeded the lookup limit. Enter a model ID directly.')
}

export type ProviderInferRequest = {
  provider: Provider
  key?: string
  agentId?: string
  systemPrompt?: string
  userPrompt: string
  decoding?: DecodingParams
  signal: AbortSignal
  timeoutMs?: number
  retry?: { maxAttempts?: number; baseDelayMs?: number }
}

export type ProviderInferResult = {
  text: string
  reasoningText?: string
  receipt: InferenceReceipt
}

async function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'))
    }
    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function requestJsonWithRetry(
  url: string,
  signal: AbortSignal,
  options: RequestInit,
  timeoutMs = 120_000,
  retry: { maxAttempts?: number; baseDelayMs?: number } = {},
): Promise<{ data: unknown; requestId?: string }> {
  const maxAttempts = Math.max(1, Math.min(6, retry.maxAttempts ?? 3))
  const baseDelayMs = Math.max(50, retry.baseDelayMs ?? 350)
  const overallDeadline = Date.now() + Math.max(1_000, timeoutMs)

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remainingMs = overallDeadline - Date.now()
    if (remainingMs <= 0) throw new Error('Provider request exceeded overall timeout.')
    let response: Response
    try {
      response = await fetch(url, {
        ...options,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(remainingMs)]),
      })
    } catch (err) {
      if (signal.aborted || attempt >= maxAttempts) throw err
      const jitter = 0.5 + Math.random() * 0.5
      const backoff = Math.min(remainingMs, Math.min(15_000, Math.round(baseDelayMs * (2 ** (attempt - 1)) * jitter)))
      await sleepWithAbort(backoff, signal)
      continue
    }

    const requestId = response.headers.get('x-request-id') ?? response.headers.get('request-id') ?? undefined
    if (!response.ok) {
      const retryAfterHeader = response.headers.get('retry-after')
      await response.body?.cancel()
      const transient = response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504
      if (transient && attempt < maxAttempts && !signal.aborted) {
        const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN
        const jitter = 0.5 + Math.random() * 0.5
        const rawBackoff = Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(15_000, retryAfterSec * 1000)
          : Math.min(15_000, Math.round(baseDelayMs * (2 ** (attempt - 1)) * jitter))
        const sleepMs = Math.min(Math.max(0, overallDeadline - Date.now()), rawBackoff)
        await sleepWithAbort(sleepMs, signal)
        continue
      }
      if (response.status === 429) throw new Error('Provider quota or rate limit reached.')
      if (response.status === 401 || response.status === 403) throw new Error('Provider credentials or model access need attention.')
      throw new Error('Provider returned HTTP ' + response.status + '.')
    }
    const reader = response.body?.getReader()
    if (!reader) throw new Error('The provider returned an empty response.')
    const decoder = new TextDecoder()
    let size = 0
    let body = ''
    try {
      while (true) {
        const next = await reader.read()
        if (next.done) break
        size += next.value.byteLength
        if (size > 4_000_000) throw new Error('The provider response exceeded the size limit.')
        body += decoder.decode(next.value, { stream: true })
      }
      return { data: JSON.parse(body + decoder.decode()), requestId }
    } finally {
      await reader.cancel().catch(() => undefined)
    }
  }
  throw new Error('Provider request failed after retries.')
}

function extractOpenAiLogprobs(raw: unknown): TokenLogprob[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: TokenLogprob[] = []
  for (const item of raw.slice(0, 64)) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.token !== 'string' || typeof rec.logprob !== 'number') continue
    const topRaw = Array.isArray(rec.top_logprobs) ? rec.top_logprobs : undefined
    const topLogprobs = topRaw
      ?.slice(0, 10)
      .filter((t): t is { token: string; logprob: number } =>
        Boolean(t && typeof t === 'object' && typeof (t as Record<string, unknown>).token === 'string' && typeof (t as Record<string, unknown>).logprob === 'number'),
      )
      .map(t => ({ token: t.token, logprob: t.logprob }))
    out.push({ token: rec.token, logprob: rec.logprob, ...(topLogprobs && topLogprobs.length > 0 ? { topLogprobs } : {}) })
  }
  return out.length > 0 ? out : undefined
}

/**
 * Full-telemetry multi-provider inference returning both text and a schema-compliant InferenceReceipt
 * (tokens, reasoning/cached tokens, USD cost, estimated active FLOPs, latency, logprobs, hashes, retry).
 */
export async function infer(req: ProviderInferRequest): Promise<ProviderInferResult> {
  const { provider, key, systemPrompt, userPrompt, decoding, signal, timeoutMs, retry } = req
  validateKey(provider, key)
  if (provider.kind !== 'compatible' && !key) throw new Error('Reconnect this provider to supply its API key.')

  const startedAt = Date.now()
  const promptHash = sha256Hex((systemPrompt ?? '') + '\n---\n' + userPrompt)
  const modelFamily = inferModelFamily(provider.kind, provider.model)
  const agentId = req.agentId ?? 'daemon'

  if (provider.kind === 'openai-plan' && key) {
    const plan = await planResponseWithUsage(provider.model, key, userPrompt, signal, undefined, timeoutMs, systemPrompt, decoding, retry)
    const now = Date.now()
    const visibleOutputTokens = Math.max(0, plan.outputTokens - plan.reasoningTokens)
    const totalTokens = plan.inputTokens + visibleOutputTokens + plan.reasoningTokens
    return {
      text: plan.text,
      receipt: inferenceReceiptSchema.parse({
        requestId: 'inf-' + randomUUID(),
        providerRequestId: plan.requestId,
        agentId,
        modelFamily,
        modelSnapshot: provider.model,
        inputTokens: plan.inputTokens,
        outputTokens: visibleOutputTokens,
        reasoningTokens: plan.reasoningTokens,
        cachedTokens: Math.min(plan.inputTokens, plan.cachedTokens),
        estimatedFlops: estimateActiveFlops(provider.model, totalTokens),
        costUsd: computeInferenceCostUsd({
          model: provider.model,
          inputTokens: plan.inputTokens,
          outputTokens: visibleOutputTokens,
          reasoningTokens: plan.reasoningTokens,
          cachedTokens: Math.min(plan.inputTokens, plan.cachedTokens),
        }),
        latencyMs: Math.max(0, now - startedAt),
        decoding,
        promptHash,
        outputHash: sha256Hex(plan.text),
        at: now,
      }),
    }
  }

  const headers = { 'content-type': 'application/json', ...modelHeaders(provider.kind, key) }
  const baseUrl = providerUrl(provider)
  let url = baseUrl + '/chat/completions'
  let body: Record<string, unknown>

  if (provider.kind === 'anthropic') {
    url = baseUrl + '/messages'
    body = {
      model: provider.model,
      max_tokens: decoding?.maxTokens ?? 4096,
      ...(systemPrompt ? { system: systemPrompt } : {}),
      messages: [{ role: 'user', content: userPrompt }],
      ...(decoding?.temperature !== undefined ? { temperature: decoding.temperature } : {}),
      ...(decoding?.topP !== undefined ? { top_p: decoding.topP } : {}),
    }
  } else if (provider.kind === 'gemini') {
    url = baseUrl + '/models/' + encodeURIComponent(provider.model.replace(/^models\//, '')) + ':generateContent'
    const generationConfig: Record<string, unknown> = {}
    if (decoding?.temperature !== undefined) generationConfig.temperature = decoding.temperature
    if (decoding?.topP !== undefined) generationConfig.topP = decoding.topP
    if (decoding?.maxTokens !== undefined) generationConfig.maxOutputTokens = decoding.maxTokens
    if (decoding?.seed !== undefined) generationConfig.seed = decoding.seed
    body = {
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    }
  } else {
    const messages = [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      { role: 'user', content: userPrompt },
    ]
    const usesMaxCompletionTokens = provider.kind === 'openai' && /\b(?:o[134](?:-|$)|gpt-5)/i.test(provider.model)
    body = {
      model: provider.model,
      messages,
      ...(decoding?.temperature !== undefined ? { temperature: decoding.temperature } : {}),
      ...(decoding?.topP !== undefined ? { top_p: decoding.topP } : {}),
      ...(decoding?.maxTokens !== undefined
        ? (usesMaxCompletionTokens ? { max_completion_tokens: decoding.maxTokens } : { max_tokens: decoding.maxTokens })
        : {}),
      ...(decoding?.seed !== undefined ? { seed: decoding.seed } : {}),
      ...(decoding?.reasoningEffort ? { reasoning_effort: decoding.reasoningEffort } : {}),
      ...(decoding?.requestLogprobs ? { logprobs: true, top_logprobs: 5 } : {}),
      ...(provider.kind === 'compatible' && provider.thinking === 'disabled' ? { chat_template_kwargs: { enable_thinking: false } } : {}),
    }
  }

  const { data, requestId } = await requestJsonWithRetry(
    url,
    signal,
    { method: 'POST', headers, body: JSON.stringify(body) },
    timeoutMs,
    retry,
  )

  const result = data as {
    id?: string
    model?: string
    choices?: { message?: { content?: string; reasoning_content?: string }; logprobs?: { content?: unknown } }[]
    usage?: {
      prompt_tokens?: number
      completion_tokens?: number
      input_tokens?: number
      output_tokens?: number
      cache_read_input_tokens?: number
      cache_creation_input_tokens?: number
      completion_tokens_details?: { reasoning_tokens?: number }
      prompt_tokens_details?: { cached_tokens?: number }
    }
    content?: { type?: string; text?: string; thinking?: string }[]
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]
    usageMetadata?: {
      promptTokenCount?: number
      candidatesTokenCount?: number
      thoughtsTokenCount?: number
      cachedContentTokenCount?: number
    }
  }

  let text = ''
  let reasoningText: string | undefined
  let inputTokens = 0
  let outputTokens = 0
  let reasoningTokens = 0
  let cachedTokens = 0
  let cacheCreationTokens = 0
  let logprobs: TokenLogprob[] | undefined

  if (provider.kind === 'anthropic') {
    text = (result.content?.filter(part => part.type !== 'thinking').map(part => part.text).filter(Boolean).join('\n') ?? '').trim()
    const thoughts = result.content?.filter(part => part.type === 'thinking').map(part => part.thinking ?? part.text).filter(Boolean).join('\n').trim()
    if (thoughts) reasoningText = thoughts
    const rawInput = safeTokenInt(result.usage?.input_tokens)
    cachedTokens = safeTokenInt(result.usage?.cache_read_input_tokens)
    cacheCreationTokens = safeTokenInt(result.usage?.cache_creation_input_tokens)
    // Anthropic input_tokens excludes cache_read and cache_creation -> sum to canonical total inputTokens
    inputTokens = rawInput + cachedTokens + cacheCreationTokens
    outputTokens = safeTokenInt(result.usage?.output_tokens)
  } else if (provider.kind === 'gemini') {
    const parts = result.candidates?.[0]?.content?.parts ?? []
    text = parts.filter(part => !part.thought).map(part => part.text).filter(Boolean).join('\n').trim()
    const thoughts = parts.filter(part => part.thought).map(part => part.text).filter(Boolean).join('\n').trim()
    if (thoughts) reasoningText = thoughts
    inputTokens = safeTokenInt(result.usageMetadata?.promptTokenCount)
    outputTokens = safeTokenInt(result.usageMetadata?.candidatesTokenCount)
    reasoningTokens = safeTokenInt(result.usageMetadata?.thoughtsTokenCount)
    cachedTokens = Math.min(inputTokens, safeTokenInt(result.usageMetadata?.cachedContentTokenCount))
  } else {
    text = (result.choices?.[0]?.message?.content ?? '').trim()
    const rc = result.choices?.[0]?.message?.reasoning_content?.trim()
    if (rc) reasoningText = rc
    inputTokens = safeTokenInt(result.usage?.prompt_tokens ?? result.usage?.input_tokens)
    const rawOutput = safeTokenInt(result.usage?.completion_tokens ?? result.usage?.output_tokens)
    reasoningTokens = safeTokenInt(result.usage?.completion_tokens_details?.reasoning_tokens)
    // OpenAI completion_tokens INCLUDES reasoning_tokens -> store visible non-reasoning tokens in outputTokens
    outputTokens = Math.max(0, rawOutput - reasoningTokens)
    cachedTokens = Math.min(inputTokens, safeTokenInt(result.usage?.prompt_tokens_details?.cached_tokens))
    logprobs = extractOpenAiLogprobs(result.choices?.[0]?.logprobs?.content)
  }

  if (!text) throw new Error('The provider returned no text for this task.')

  const now = Date.now()
  const modelSnapshot = typeof result.model === 'string' && result.model.trim() ? result.model.trim() : provider.model
  const totalTokens = inputTokens + outputTokens + reasoningTokens
  const receipt: InferenceReceipt = inferenceReceiptSchema.parse({
    requestId: 'inf-' + randomUUID(),
    providerRequestId: requestId ?? (typeof result.id === 'string' ? result.id : undefined),
    agentId,
    modelFamily,
    modelSnapshot,
    inputTokens,
    outputTokens,
    reasoningTokens,
    cachedTokens,
    estimatedFlops: estimateActiveFlops(modelSnapshot, totalTokens),
    costUsd: computeInferenceCostUsd({
      model: modelSnapshot,
      inputTokens,
      outputTokens,
      reasoningTokens,
      cachedTokens,
      cacheCreationTokens,
    }),
    latencyMs: Math.max(0, now - startedAt),
    decoding,
    logprobs,
    promptHash,
    outputHash: sha256Hex(text),
    at: now,
  })
  return { text, reasoningText, receipt }
}

export async function generate(provider: Provider, key: string | undefined, prompt: string, signal: AbortSignal, timeoutMs?: number): Promise<string> {
  validateKey(provider, key)
  if (provider.kind !== 'compatible' && !key) throw new Error('Reconnect this provider to supply its API key.')
  const headers = { 'content-type': 'application/json', ...modelHeaders(provider.kind, key) }
  const baseUrl = providerUrl(provider)
  if (provider.kind === 'openai-plan' && key) return planResponse(provider.model, key, prompt, signal, undefined, timeoutMs)
  let url = baseUrl + '/chat/completions'
  let body: unknown = {
    model: provider.model,
    messages: [{ role: 'user', content: prompt }],
    ...(provider.kind === 'compatible' && provider.thinking === 'disabled' ? { chat_template_kwargs: { enable_thinking: false } } : {}),
  }
  if (provider.kind === 'anthropic') {
    url = baseUrl + '/messages'
    body = { model: provider.model, max_tokens: 4096, messages: [{ role: 'user', content: prompt }] }
  }
  if (provider.kind === 'gemini') {
    url = baseUrl + '/models/' + encodeURIComponent(provider.model.replace(/^models\//, '')) + ':generateContent'
    body = { contents: [{ role: 'user', parts: [{ text: prompt }] }] }
  }
  const result = await request(url, signal, { method: 'POST', headers, body: JSON.stringify(body) }, timeoutMs) as {
    choices?: { message?: { content?: string } }[]
    content?: { text?: string }[]
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]
  }
  const answer = (
    provider.kind === 'anthropic' ? result.content?.map(part => part.text).filter(Boolean).join('\n') :
    provider.kind === 'gemini' ? result.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text).filter(Boolean).join('\n') :
    result.choices?.[0]?.message?.content
  )?.trim()
  if (!answer) throw new Error('The provider returned no text for this task.')
  return answer
}

export async function generateResponseObject(provider: Provider, key: string | undefined, prompt: string, schema: object, signal: AbortSignal): Promise<string> {
  validateKey(provider, key)
  const format = { type: 'json_schema', name: 'omnicog_coding_report', schema, strict: true }
  if (provider.kind === 'openai-plan') {
    if (!key) throw new Error('Reconnect this ChatGPT account in Connections.')
    return planResponse(provider.model, key, prompt, signal, format)
  }
  const response = await request(providerUrl(provider) + '/responses', signal, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) },
    body: JSON.stringify({
      model: provider.model, input: prompt, store: false,
      text: { format },
      ...(provider.kind === 'compatible' && provider.thinking === 'disabled' ? { chat_template_kwargs: { enable_thinking: false } } : {}),
    }),
  }) as { output?: { content?: { type: string; text?: string }[] }[]; output_text?: string }
  const output = response.output_text ?? response.output?.flatMap(item => item.content ?? [])
    .filter(item => item.type === 'output_text').map(item => item.text ?? '').join('')
  if (!output?.trim()) throw new Error('The provider returned no structured report.')
  return output
}

export class ChatgptPlanError extends Error {
  constructor(message: string, readonly suspend: boolean) { super(message) }
}

function planError(status: number, code: unknown, id: string | null): Error {
  const modes: Record<string, string> = {
    subscription_sharing_user_not_eligible: 'This account or workspace is ineligible for ChatGPT plan usage.',
    subscription_sharing_usage_limit_exceeded: 'ChatGPT plan usage limit reached. Review Manage usage in Connections.',
    subscription_sharing_usage_unavailable: 'ChatGPT plan usage is temporarily unavailable.',
    subscription_sharing_user_unavailable: 'ChatGPT account information is temporarily unavailable.',
    subscription_sharing_unsupported_capability: 'This feature or model is unavailable through ChatGPT plan usage.',
    subscription_sharing_route_not_supported: 'This API route is unavailable through ChatGPT plan usage.',
    subscription_sharing_invalid_user: 'Reconnect this ChatGPT account in Connections.',
    chatpass_v2_scope_not_authorized: 'This ChatGPT data scope needs permission. Check the account grant in Connections.',
    chatpass_v2_invalid_authorization_context: 'This ChatGPT data scope needs permission. Check the account grant in Connections.',
  }
  const message = typeof code === 'string' && Object.hasOwn(modes, code) ? modes[code] : status === 401 || status === 403
    ? 'ChatGPT did not accept this account or its permissions.' : status === 429
      ? 'ChatGPT rate limit reached. Review Manage usage in Connections.'
      : status === 503 ? 'ChatGPT plan routing is temporarily unavailable.'
        : status >= 400 ? 'ChatGPT plan inference returned HTTP ' + status + '.' : 'ChatGPT plan inference did not complete.'
  return new ChatgptPlanError(
    message + (id && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? ' Request ' + id + '.' : ''),
    code === 'subscription_sharing_usage_limit_exceeded' || code === 'subscription_sharing_user_not_eligible',
  )
}

export async function readPlanResponse(response: Response): Promise<string> {
  const requestId = response.headers.get('x-request-id')
  if (!response.ok || !response.body) {
    const reader = response.body?.getReader()
    let code: unknown
    if (reader) {
      try {
        const decoder = new TextDecoder()
        let body = ''
        let length = 0
        while (length < 16000) {
          const chunk = await reader.read()
          if (chunk.done) break
          length += chunk.value.length
          if (length > 16000) break
          body += decoder.decode(chunk.value, { stream: true })
        }
        code = JSON.parse(body + decoder.decode())?.error?.code
      } catch { /* Admission errors may not have a structured code. */ }
      finally { await reader.cancel().catch(() => undefined) }
    }
    throw planError(response.status, code, requestId)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  let length = 0
  const data: string[] = []
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      length += chunk.value.byteLength
      if (length > 4_000_000) throw new Error('ChatGPT plan response exceeded the size limit.')
      buffer += decoder.decode(chunk.value, { stream: true })
      const streamLines = buffer.split('\n')
      buffer = streamLines.pop() ?? ''
      for (const line of streamLines) {
        if (line.startsWith('data:')) data.push(line.slice(5).trimStart().replace(/\r$/, ''))
        if ((line !== '' && line !== '\r') || !data.length) continue
        const eventData = data.splice(0).join('\n')
        if (eventData === '[DONE]') continue
        const event = JSON.parse(eventData)
        if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') text += event.delta
        if (event.type === 'response.completed') {
          const output = event.response?.output as { content?: { type: string; text?: string }[] }[] | undefined
          const final = output?.flatMap(item => item.content ?? []).filter(item => item.type === 'output_text').map(item => item.text ?? '').join('')
          const answer = (final?.trim() || text.trim())
          if (!answer) throw new Error('The ChatGPT response completed without text.')
          return answer
        }
        if (['response.failed', 'response.incomplete', 'error'].includes(event.type)) {
          throw planError(response.status, event.response?.error?.code ?? event.code, requestId)
        }
      }
    }
    throw new Error('ChatGPT plan inference ended without a completed response.')
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

async function planResponse(model: string, key: string, prompt: string, signal: AbortSignal, format?: object, timeoutMs = 120_000): Promise<string> {
  const response = await fetch(origins['openai-plan'] + '/responses', {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model, input: [{ role: 'user', content: prompt }], stream: true, store: false,
      ...(format ? { text: { format } } : {}),
    }),
  })
  return readPlanResponse(response)
}

async function planResponseWithUsage(
  model: string,
  key: string,
  prompt: string,
  signal: AbortSignal,
  format?: object,
  timeoutMs = 120_000,
  systemPrompt?: string,
  decoding?: DecodingParams,
  retry: { maxAttempts?: number; baseDelayMs?: number } = {},
): Promise<{ text: string; requestId?: string; inputTokens: number; outputTokens: number; reasoningTokens: number; cachedTokens: number }> {
  const maxAttempts = Math.max(1, Math.min(4, retry.maxAttempts ?? 3))
  const baseDelayMs = Math.max(50, retry.baseDelayMs ?? 350)
  const overallDeadline = Date.now() + Math.max(1_000, timeoutMs)

  let response: Response | undefined
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remainingMs = overallDeadline - Date.now()
    if (remainingMs <= 0) throw new Error('ChatGPT plan request exceeded overall timeout.')
    response = await fetch(origins['openai-plan'] + '/responses', {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(remainingMs)]),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model,
        ...(systemPrompt ? { instructions: systemPrompt } : {}),
        input: [{ role: 'user', content: prompt }],
        stream: true,
        store: false,
        ...(decoding?.maxTokens !== undefined ? { max_output_tokens: decoding.maxTokens } : {}),
        ...(decoding?.temperature !== undefined ? { temperature: decoding.temperature } : {}),
        ...(decoding?.topP !== undefined ? { top_p: decoding.topP } : {}),
        ...(decoding?.reasoningEffort ? { reasoning: { effort: decoding.reasoningEffort } } : {}),
        ...(format ? { text: { format } } : {}),
      }),
    })
    const transient = response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504
    if (transient && attempt < maxAttempts && !signal.aborted) {
      await response.body?.cancel()
      const jitter = 0.5 + Math.random() * 0.5
      await sleepWithAbort(Math.min(Math.max(0, overallDeadline - Date.now()), Math.round(baseDelayMs * (2 ** (attempt - 1)) * jitter)), signal)
      continue
    }
    break
  }

  const requestId = response!.headers.get('x-request-id') ?? undefined
  if (!response!.ok || !response!.body) {
    await readPlanResponse(response!)
  }
  const reader = response!.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  let length = 0
  const data: string[] = []
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      length += chunk.value.byteLength
      if (length > 4_000_000) throw new Error('ChatGPT plan response exceeded the size limit.')
      buffer += decoder.decode(chunk.value, { stream: true })
      const streamLines = buffer.split('\n')
      buffer = streamLines.pop() ?? ''
      for (const line of streamLines) {
        if (line.startsWith('data:')) data.push(line.slice(5).trimStart().replace(/\r$/, ''))
        if ((line !== '' && line !== '\r') || !data.length) continue
        const eventData = data.splice(0).join('\n')
        if (eventData === '[DONE]') continue
        let event: Record<string, unknown>
        try {
          event = JSON.parse(eventData) as Record<string, unknown>
        } catch {
          continue
        }
        if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') text += event.delta
        if (event.type === 'response.completed') {
          const resp = event.response as Record<string, unknown> | undefined
          const output = resp?.output as { content?: { type: string; text?: string }[] }[] | undefined
          const final = output?.flatMap(item => item.content ?? []).filter(item => item.type === 'output_text').map(item => item.text ?? '').join('')
          const answer = (final?.trim() || text.trim())
          if (!answer) throw new Error('The ChatGPT response completed without text.')
          const usage = resp?.usage as {
            input_tokens?: number
            output_tokens?: number
            output_tokens_details?: { reasoning_tokens?: number }
            input_tokens_details?: { cached_tokens?: number }
          } | undefined
          return {
            text: answer,
            requestId: requestId ?? (typeof resp?.id === 'string' ? resp.id : undefined),
            inputTokens: safeTokenInt(usage?.input_tokens),
            outputTokens: safeTokenInt(usage?.output_tokens),
            reasoningTokens: safeTokenInt(usage?.output_tokens_details?.reasoning_tokens),
            cachedTokens: safeTokenInt(usage?.input_tokens_details?.cached_tokens),
          }
        }
        if (typeof event.type === 'string' && ['response.failed', 'response.incomplete', 'error'].includes(event.type)) {
          const resp = event.response as { error?: { code?: unknown } } | undefined
          throw planError(response!.status, resp?.error?.code ?? event.code, requestId ?? null)
        }
      }
    }
    throw new Error('ChatGPT plan inference ended without a completed response.')
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

async function dockerEndpoints(): Promise<Omit<Discovery, 'models'>[]> {
  const sockets = ['/var/run/docker.sock', join(homedir(), '.docker', 'run', 'docker.sock')]
  if (process.env.XDG_RUNTIME_DIR?.startsWith('/')) sockets.push(join(process.env.XDG_RUNTIME_DIR, 'docker.sock'))
  const list = promisify(execFile)
  const outputs = await Promise.allSettled(sockets.map(socket => list('docker', ['-H', 'unix://' + socket, 'ps',
    '--format', '{{.Image}}\t{{.Names}}\t{{.Ports}}'], { timeout: 1300, maxBuffer: 192_000, windowsHide: true })))
  const candidates = new Map<string, Omit<Discovery, 'models'>>()
  for (const output of outputs) {
    if (output.status !== 'fulfilled') continue
    for (const line of output.value.stdout.split('\n')) {
      const [image, name, ports] = line.split('\t')
      if (!ports || !name || !/(?:^|[/.:-])(?:vllm|ollama|sglang|llama[.-]cpp|localai)(?:[/.:-]|$)/i.test(image)) continue
      for (const port of ports.matchAll(/(?:^|,\s*)(127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]):(\d{1,5})->\d{1,5}\/tcp(?=,|$)/g)) {
        const address = port[1].startsWith('[') ? '[::1]' : '127.0.0.1'
        if (+port[2] > 0 && +port[2] <= 65535) {
          const baseUrl = 'http://' + address + ':' + port[2] + '/v1'
          candidates.set(baseUrl, { name, baseUrl, server: /(?:^|[/.:-])vllm(?:[/.:-]|$)/i.test(image) ? 'vllm' : undefined })
        }
      }
    }
  }
  return [...candidates.values()].slice(0, 24)
}

export async function discover(): Promise<Discovery[]> {
  const presets = [
    { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
    { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
    { name: 'vLLM', baseUrl: 'http://127.0.0.1:8000/v1' },
  ]
  const probe = async (preset: Omit<Discovery, 'models'>) => {
    try {
      const models = (await listProviderModels({ kind: 'compatible', baseUrl: preset.baseUrl }, '', AbortSignal.timeout(1300))).map(model => model.id)
      return models.length ? { ...preset, models } : null
    } catch {
      return null
    }
  }
  const [defaultResults, containers] = await Promise.all([Promise.all(presets.map(probe)), dockerEndpoints()])
  const found = defaultResults.filter((item): item is Discovery => item !== null)
  const results = await Promise.all(containers.filter(candidate => !found.some(item => item.baseUrl === candidate.baseUrl)).map(probe))
  for (const item of found) item.server = containers.find(candidate => candidate.baseUrl === item.baseUrl)?.server
  return [...found, ...results.filter((item): item is Discovery => item !== null)]
}

export function modelJson(text: string): unknown {
  return JSON.parse(text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, ''))
}
