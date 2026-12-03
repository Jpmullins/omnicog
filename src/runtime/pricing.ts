import type { ModelFamily } from '../kernel/types.js'
import type { Provider } from '../shared/protocol.js'

export type ModelPricingEntry = {
  pattern: RegExp
  inputPerMillionUsd: number
  outputPerMillionUsd: number
  cachedInputPerMillionUsd: number
  /** Estimated active parameters in billions (for approximate active FLOPs = 2 * N_active * tokens). */
  estimatedActiveParamsB: number
}

const DEFAULT_PRICING_TABLE: readonly ModelPricingEntry[] = [
  // Anthropic
  { pattern: /claude-opus-4/i, inputPerMillionUsd: 15.0, outputPerMillionUsd: 75.0, cachedInputPerMillionUsd: 1.5, estimatedActiveParamsB: 175 },
  { pattern: /claude-sonnet-4|claude-3[.-]7-sonnet|claude-3[.-]5-sonnet/i, inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0, cachedInputPerMillionUsd: 0.3, estimatedActiveParamsB: 70 },
  { pattern: /claude-haiku-4|claude-3[.-]5-haiku/i, inputPerMillionUsd: 0.8, outputPerMillionUsd: 4.0, cachedInputPerMillionUsd: 0.08, estimatedActiveParamsB: 20 },
  // OpenAI
  { pattern: /gpt-5\.?2-mini|gpt-5-mini|gpt-4\.1-mini|gpt-4o-mini|o4-mini|o3-mini/i, inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.6, cachedInputPerMillionUsd: 0.1, estimatedActiveParamsB: 24 },
  { pattern: /gpt-5|gpt-4\.1|o3-pro|o3\b/i, inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0, cachedInputPerMillionUsd: 0.625, estimatedActiveParamsB: 120 },
  { pattern: /gpt-4o/i, inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0, cachedInputPerMillionUsd: 1.25, estimatedActiveParamsB: 100 },
  // Google Gemini
  { pattern: /gemini-2\.5-pro|gemini-2\.0-pro/i, inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0, cachedInputPerMillionUsd: 0.31, estimatedActiveParamsB: 110 },
  { pattern: /gemini-2\.5-flash|gemini-2\.0-flash/i, inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5, cachedInputPerMillionUsd: 0.075, estimatedActiveParamsB: 28 },
  // Open-weight (hosted / local equivalent amortized compute estimate)
  { pattern: /qwen.*72b|llama.*70b/i, inputPerMillionUsd: 0.4, outputPerMillionUsd: 0.8, cachedInputPerMillionUsd: 0.1, estimatedActiveParamsB: 70 },
  { pattern: /qwen.*32b|deepseek-r1|deepseek-v3/i, inputPerMillionUsd: 0.3, outputPerMillionUsd: 0.9, cachedInputPerMillionUsd: 0.08, estimatedActiveParamsB: 37 },
  { pattern: /mistral|llama.*8b|qwen.*7b/i, inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.2, cachedInputPerMillionUsd: 0.025, estimatedActiveParamsB: 8 },
]

const FALLBACK_PRICING: Omit<ModelPricingEntry, 'pattern'> = {
  inputPerMillionUsd: 1.5,
  outputPerMillionUsd: 6.0,
  cachedInputPerMillionUsd: 0.3,
  estimatedActiveParamsB: 50,
}

export function safeTokenInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.trunc(value)
}

export function lookupModelPricing(model: string, overrides?: readonly ModelPricingEntry[]): Omit<ModelPricingEntry, 'pattern'> {
  if (overrides) {
    for (const entry of overrides) {
      if (entry.pattern.test(model)) return entry
    }
  }
  for (const entry of DEFAULT_PRICING_TABLE) {
    if (entry.pattern.test(model)) return entry
  }
  return FALLBACK_PRICING
}

/**
 * Computes inference cost in USD using standardized token semantics:
 * - inputTokens: total input tokens (including cached read + cache creation tokens)
 * - outputTokens: visible (non-reasoning) output tokens
 * - reasoningTokens: separate reasoning/thought tokens billed at output rate
 * - cachedTokens: subset of inputTokens read from prompt cache (billed at cachedInputPerMillionUsd)
 * - cacheCreationTokens: optional subset of inputTokens written to prompt cache (billed at 1.25x input rate)
 */
export function computeInferenceCostUsd(params: {
  model: string
  inputTokens: number
  outputTokens: number
  reasoningTokens?: number
  cachedTokens?: number
  cacheCreationTokens?: number
  overrides?: readonly ModelPricingEntry[]
}): number {
  const pricing = lookupModelPricing(params.model, params.overrides)
  const totalInput = safeTokenInt(params.inputTokens)
  const cachedRead = Math.min(totalInput, safeTokenInt(params.cachedTokens))
  const cacheCreate = Math.min(Math.max(0, totalInput - cachedRead), safeTokenInt(params.cacheCreationTokens))
  const uncachedInput = Math.max(0, totalInput - cachedRead - cacheCreate)
  const outputAndReasoning = safeTokenInt(params.outputTokens) + safeTokenInt(params.reasoningTokens)
  const usd =
    (uncachedInput / 1_000_000) * pricing.inputPerMillionUsd +
    (cachedRead / 1_000_000) * pricing.cachedInputPerMillionUsd +
    (cacheCreate / 1_000_000) * (pricing.inputPerMillionUsd * 1.25) +
    (outputAndReasoning / 1_000_000) * pricing.outputPerMillionUsd
  return Number(Math.max(0, usd).toFixed(8))
}

/**
 * Estimates active transformer FLOPs using the standard 2 * N_active * T_total approximation.
 * Clearly labeled as an estimate because closed-weight active parameter counts are proprietary.
 */
export function estimateActiveFlops(model: string, totalTokens: number, overrides?: readonly ModelPricingEntry[]): number {
  const pricing = lookupModelPricing(model, overrides)
  const tokens = safeTokenInt(totalTokens)
  return 2 * pricing.estimatedActiveParamsB * 1e9 * tokens
}

export function inferModelFamily(providerKind: Provider['kind'], model: string): ModelFamily {
  if (providerKind === 'anthropic') return 'anthropic'
  if (providerKind === 'openai' || providerKind === 'openai-plan') return 'openai'
  if (providerKind === 'gemini') return 'google'
  const lower = model.toLowerCase()
  if (lower.includes('claude')) return 'anthropic'
  if (lower.includes('gpt-') || /\bo[134](?:-|$)/.test(lower)) return 'openai'
  if (lower.includes('gemini')) return 'google'
  if (/(qwen|llama|deepseek|mistral|gemma|phi)/.test(lower)) return 'open-weight'
  return 'custom'
}
