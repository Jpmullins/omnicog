import { sha256Hex } from './spec.js'
import type { DisclosedPeerView, InternalClaimRecord, VisibilityMask } from './types.js'

const PROHIBITED_METADATA_PATTERNS = [
  /\b(claude|anthropic|openai|gpt-\d|chatgpt|gemini|google|llama|qwen|deepseek|mistral)\b/gi,
  /\b(i am (100%|extremely|very|completely) (sure|confident|certain))\b/gi,
  /\b(as an? (senior|lead|principal|expert|authority))\b/gi,
]

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function deterministicSeed(key: string): number {
  const hex = sha256Hex(key).slice(0, 8)
  return Number.parseInt(hex, 16) >>> 0
}

export function deterministicShuffle<T>(items: readonly T[], seedKey: string): T[] {
  const copy = [...items]
  const rand = mulberry32(deterministicSeed(seedKey))
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = copy[i]
    copy[i] = copy[j]
    copy[j] = tmp
  }
  return copy
}

export function sanitizePremiseDeterministic(text: string, authorAgentId: string, maxChars: number): string {
  let cleaned = text.replace(/\s+/g, ' ').trim()
  if (authorAgentId.length > 0) {
    const escaped = authorAgentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    cleaned = cleaned.replace(new RegExp(escaped, 'gi'), '[REDACTED_AGENT]')
  }
  for (const pattern of PROHIBITED_METADATA_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[REDACTED_CUE]')
  }
  if (cleaned.length > maxChars) {
    cleaned = cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd() + '…'
  }
  return cleaned || '[EMPTY_PREMISE]'
}

function slotLabel(index: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  if (index < alphabet.length) return 'Slot-' + alphabet[index]
  return 'Slot-' + (index + 1)
}

export function projectDisclosedViews(params: {
  claims: readonly InternalClaimRecord[]
  mask: VisibilityMask
  requestingAgentId: string
  seedKey: string
  maxPremiseChars: number
}): DisclosedPeerView[] {
  const { claims, mask, requestingAgentId, seedKey, maxPremiseChars } = params
  if (mask === 'evidence_receipts_only') return []
  const filtered = mask === 'self_only'
    ? claims.filter(claim => claim.authorAgentId === requestingAgentId)
    : [...claims]

  // Deterministically shuffle order to defeat recency / order non-commutativity (kappa_i)
  const shuffled = mask === 'self_only' ? filtered : deterministicShuffle(filtered, seedKey)

  // Assign opaque per-projection slot IDs so peers cannot correlate author identity across phases
  const authorToSlot = new Map<string, string>()
  return shuffled.map(claim => {
    let slot = authorToSlot.get(claim.authorAgentId)
    if (!slot) {
      slot = slotLabel(authorToSlot.size)
      authorToSlot.set(claim.authorAgentId, slot)
    }
    const cleanStructured: Record<string, string | number | boolean | null> = {}
    for (const [k, v] of Object.entries(claim.structuredFields)) {
      if (['author', 'authorAgentId', 'model', 'modelFamily', 'provider', 'confidence'].includes(k)) continue
      cleanStructured[k] = typeof v === 'string'
        ? sanitizePremiseDeterministic(v, claim.authorAgentId, maxPremiseChars)
        : v
    }
    return {
      anonymizedSlotId: slot,
      claimId: claim.claimId,
      phaseId: claim.phaseId,
      round: claim.round,
      claimClass: claim.claimClass,
      scopeRef: claim.scopeRef,
      stance: claim.stance,
      targetClaimId: claim.targetClaimId,
      neutralPremise: sanitizePremiseDeterministic(claim.neutralPremise, claim.authorAgentId, maxPremiseChars),
      structuredFields: cleanStructured,
      evidenceReceiptIds: [...claim.evidenceReceiptIds],
      reproducerReceiptId: claim.reproducerReceiptId,
    }
  })
}

export function assertNoIdentityLeak(view: DisclosedPeerView, internal: InternalClaimRecord): void {
  const serialized = JSON.stringify(view).toLowerCase()
  if (internal.authorAgentId.length >= 3 && serialized.includes(internal.authorAgentId.toLowerCase())) {
    throw new Error('Visibility leak: authorAgentId found in DisclosedPeerView for claim ' + internal.claimId)
  }
  if ('rawText' in view || 'authorAgentId' in view || 'modelFamily' in view) {
    throw new Error('Visibility leak: prohibited internal field present on DisclosedPeerView.')
  }
}
