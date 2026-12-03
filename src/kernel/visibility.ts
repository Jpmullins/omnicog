import { sha256Hex } from './spec.js'
import type { DisclosedPeerView, EvidenceReceipt, InternalClaimRecord, RoleSpec, VisibilityMask } from './types.js'

const PROHIBITED_METADATA_PATTERNS = [
  /\b(claude[\w.-]*|anthropic|openai|gpt-[\w.-]+|chatgpt|gemini[\w.-]*|google|llama[\w.-]*|qwen[\w.-]*|deepseek[\w.-]*|mistral[\w.-]*|grok[\w.-]*|sonnet|opus|haiku|codex|vllm|o[134]-?mini|o[134]-?pro)\b/gi,
  /\b(i am (100%|extremely|very|completely|absolutely) (sure|confident|certain))\b/gi,
  /\b(as an? (senior|lead|principal|expert|authority|chief|staff))\b/gi,
]

const PROHIBITED_FIELD_KEY_PATTERN = /(author|agent|model|family|provider|role|confidence|certainty|prestige|identity|lineage|slot)/i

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

export function sanitizePremiseDeterministic(
  text: string,
  redactedIdentifiers: readonly string[],
  maxChars: number,
): string {
  let cleaned = text.replace(/\s+/g, ' ').trim()
  const sortedIdents = [...redactedIdentifiers].sort((a, b) => b.length - a.length)
  for (const ident of sortedIdents) {
    if (ident.length < 3) continue
    const escaped = ident.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    cleaned = cleaned.replace(new RegExp(escaped, 'gi'), '[REDACTED_ID]')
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
  roster?: readonly RoleSpec[]
  receipts?: Record<string, EvidenceReceipt>
}): DisclosedPeerView[] {
  const { claims, mask, requestingAgentId, seedKey, maxPremiseChars, roster, receipts } = params
  if (mask === 'evidence_receipts_only') return []

  // Strict zero-prose checked-evidence packet mode: projects claims solely to pinned,
  // verified receipt digests & outcomes, deduplicated per receipt ID (eliminating draft prose injection).
  if (mask === 'checked_evidence_packets') {
    const receiptMap = receipts ?? {}
    const seenReceiptIds = new Set<string>()
    const shuffled = deterministicShuffle(claims, seedKey)
    const packets: DisclosedPeerView[] = []
    for (const claim of shuffled) {
      const candidateIds = [
        ...(claim.reproducerReceiptId ? [claim.reproducerReceiptId] : []),
        ...claim.evidenceReceiptIds,
      ]
      const validIds: string[] = []
      for (const id of candidateIds) {
        if (Object.hasOwn(receiptMap, id) && !seenReceiptIds.has(id)) {
          seenReceiptIds.add(id)
          validIds.push(id)
        }
      }
      if (validIds.length === 0) continue
      const firstReceipt = receiptMap[validIds[0]]
      const packetLines = validIds.map(id => {
        const r = receiptMap[id]
        const outcome = r.oracleIntegrityFlag ? 'ORACLE_TAMPER' : r.passed ? 'PASS' : 'FAIL'
        return `${r.id} [${r.kind}:${outcome}] pin=${r.versionPin} hash=${r.rawOutputHash.slice(0, 12)}`
      })
      const packetFields: Record<string, string | number | boolean | null> = {
        packetMode: 'checked_evidence_only',
        receiptCount: validIds.length,
        allPassed: validIds.every(id => receiptMap[id].passed && !receiptMap[id].oracleIntegrityFlag),
        artifactRef: firstReceipt.artifactRef,
        versionPin: firstReceipt.versionPin,
      }
      packets.push({
        anonymizedSlotId: 'Packet-' + (packets.length + 1),
        claimId: claim.claimId,
        phaseId: claim.phaseId,
        round: claim.round,
        claimClass: 'checked_evidence_packet',
        scopeRef: firstReceipt.artifactRef,
        stance: claim.stance,
        targetClaimId: claim.targetClaimId,
        neutralPremise: packetLines.join(' ; ').slice(0, maxPremiseChars),
        structuredFields: packetFields,
        evidenceReceiptIds: validIds,
        reproducerReceiptId: claim.reproducerReceiptId && validIds.includes(claim.reproducerReceiptId)
          ? claim.reproducerReceiptId
          : undefined,
      })
    }
    return packets
  }

  const filtered = mask === 'self_only'
    ? claims.filter(claim => claim.authorAgentId === requestingAgentId)
    : [...claims]

  // Build full list of peer agent IDs, display names, providers, and model names to redact
  const redactedIdents = new Set<string>()
  for (const c of claims) {
    redactedIdents.add(c.authorAgentId)
    redactedIdents.add(c.modelFamily)
  }
  for (const r of roster ?? []) {
    redactedIdents.add(r.id)
    redactedIdents.add(r.name)
    redactedIdents.add(r.providerId)
    redactedIdents.add(r.model)
    redactedIdents.add(r.family)
  }
  const redactList = [...redactedIdents]

  const shuffled = mask === 'self_only' ? filtered : deterministicShuffle(filtered, seedKey)

  const authorToSlot = new Map<string, string>()
  return shuffled.map(claim => {
    let slot = authorToSlot.get(claim.authorAgentId)
    if (!slot) {
      slot = slotLabel(authorToSlot.size)
      authorToSlot.set(claim.authorAgentId, slot)
    }
    const cleanStructured: Record<string, string | number | boolean | null> = {}
    for (const [k, v] of Object.entries(claim.structuredFields)) {
      if (PROHIBITED_FIELD_KEY_PATTERN.test(k)) continue
      if (typeof v === 'string') {
        cleanStructured[k] = sanitizePremiseDeterministic(v, redactList, maxPremiseChars)
      } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
        cleanStructured[k] = v
      }
    }
    return {
      anonymizedSlotId: slot,
      claimId: claim.claimId,
      phaseId: claim.phaseId,
      round: claim.round,
      claimClass: sanitizePremiseDeterministic(claim.claimClass, redactList, 80),
      scopeRef: sanitizePremiseDeterministic(claim.scopeRef, redactList, 240),
      stance: claim.stance,
      targetClaimId: claim.targetClaimId,
      neutralPremise: sanitizePremiseDeterministic(claim.neutralPremise, redactList, maxPremiseChars),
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
  if (internal.modelFamily.length >= 3 && serialized.includes(internal.modelFamily.toLowerCase())) {
    throw new Error('Visibility leak: modelFamily found in DisclosedPeerView for claim ' + internal.claimId)
  }
  if ('rawText' in view || 'authorAgentId' in view || 'modelFamily' in view) {
    throw new Error('Visibility leak: prohibited internal field present on DisclosedPeerView.')
  }
}
