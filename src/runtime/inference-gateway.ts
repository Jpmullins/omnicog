import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { infer } from '../daemon/providers.js'
import { sha256Hex } from '../kernel/spec.js'
import { claimStanceSchema } from '../kernel/types.js'
import type {
  ClaimStance,
  DisclosedPeerView,
  EvidenceReceipt,
  HumanPrecedent,
  InferenceReceipt,
  InternalClaimRecord,
  KnowledgeCrystal,
  RoleSpec,
} from '../kernel/types.js'
import type { Provider } from '../shared/protocol.js'

export type RoleExecutionInput = {
  runId: string
  phaseId: string
  round: number
  role: RoleSpec
  objective: string
  artifactRef: string
  versionPins: Record<string, string>
  visibleClaims: DisclosedPeerView[]
  visibleReceipts: EvidenceReceipt[]
  relevantCrystals: KnowledgeCrystal[]
  relevantPrecedents: HumanPrecedent[]
  signal: AbortSignal
}

export type RoleExecutionOutput = {
  claim: InternalClaimRecord
  inference: InferenceReceipt
  newReceipts?: EvidenceReceipt[]
}

export type ProviderRegistryEntry = {
  provider: Provider
  key?: string
}

export type InferenceGateway = {
  executeRole(input: RoleExecutionInput): Promise<RoleExecutionOutput>
  executeRawPrompt?(params: {
    providerId: string
    model: string
    agentId: string
    systemPrompt: string
    userPrompt: string
    signal: AbortSignal
  }): Promise<{ text: string; receipt: InferenceReceipt }>
}

const structuredClaimOutputSchema = z.object({
  stance: claimStanceSchema,
  scopeRef: z.string().trim().min(1).max(240).optional(),
  claimClass: z.string().trim().min(1).max(80).optional(),
  neutralPremise: z.string().trim().min(1).max(1200),
  evidenceReceiptIds: z.array(z.string().min(1)).max(32).optional(),
  reproducerReceiptId: z.string().min(1).optional(),
  targetClaimId: z.string().min(1).optional(),
  structuredFields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
})

function extractJsonCandidate(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) return fenced[1].trim()
  const firstBrace = raw.indexOf('{')
  const lastBrace = raw.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return raw.slice(firstBrace, lastBrace + 1)
  }
  return raw.trim()
}

/**
 * Parses model output into a strict, schema-validated claim payload while restricting
 * cited evidenceReceiptIds strictly to known verified receipts (preventing receipt fabrication).
 */
export function parseStructuredClaimOutput(
  rawText: string,
  allowedReceiptIds: ReadonlySet<string>,
  fallbackScopeRef: string,
  defaultStance: ClaimStance = 'abstain',
): {
  stance: ClaimStance
  scopeRef: string
  claimClass: string
  neutralPremise: string
  evidenceReceiptIds: string[]
  reproducerReceiptId?: string
  targetClaimId?: string
  structuredFields: Record<string, string | number | boolean | null>
} {
  try {
    const candidate = extractJsonCandidate(rawText)
    const parsed = structuredClaimOutputSchema.safeParse(JSON.parse(candidate))
    if (parsed.success) {
      const data = parsed.data
      const validIds = (data.evidenceReceiptIds ?? []).filter(id => allowedReceiptIds.has(id))
      const reproId = data.reproducerReceiptId && allowedReceiptIds.has(data.reproducerReceiptId)
        ? data.reproducerReceiptId
        : undefined
      return {
        stance: data.stance,
        scopeRef: data.scopeRef ?? fallbackScopeRef,
        claimClass: data.claimClass ?? 'technical_finding',
        neutralPremise: data.neutralPremise,
        evidenceReceiptIds: validIds,
        reproducerReceiptId: reproId,
        targetClaimId: data.targetClaimId,
        structuredFields: data.structuredFields ?? {},
      }
    }
  } catch {
    // Fall back to sanitized prose extraction
  }

  const trimmed = rawText.replace(/\s+/g, ' ').trim().slice(0, 1100) || 'No structured claim returned.'
  return {
    stance: defaultStance,
    scopeRef: fallbackScopeRef,
    claimClass: 'unstructured_fallback',
    neutralPremise: trimmed,
    evidenceReceiptIds: [],
    structuredFields: { parseFallback: true },
  }
}

export function buildRolePrompt(input: RoleExecutionInput): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    input.role.systemPrompt,
    '',
    'Respond ONLY with a single JSON object matching this exact schema:',
    '{"stance":"support"|"refute"|"abstain"|"propose","scopeRef":"<artifact or section>","claimClass":"<short_class>","neutralPremise":"<concise evidence-anchored finding without self-identification>","evidenceReceiptIds":["<id>"],"reproducerReceiptId":"<optional_id>","structuredFields":{}}',
    'NEVER cite an evidenceReceiptId that was not provided in the Verified Evidence Receipts section.',
  ].join('\n')

  const sections: string[] = [
    `# Objective\n${input.objective}`,
    `# Artifact\nRef: ${input.artifactRef}\nVersion Pins: ${JSON.stringify(input.versionPins)}`,
  ]

  if (input.relevantCrystals.length > 0) {
    sections.push(
      '# Verified Knowledge Crystals (Institutional Memory)\n' +
      input.relevantCrystals.map(c => `- [${c.id} · ${c.scopeRef}] ${c.claimPredicate}`).join('\n'),
    )
  }

  if (input.relevantPrecedents.length > 0) {
    sections.push(
      '# Binding Human Precedents\n' +
      input.relevantPrecedents.map(p => `- [${p.ruling} · ${p.scopeRef}] ${p.rationale}`).join('\n'),
    )
  }

  if (input.visibleClaims.length > 0) {
    sections.push(
      '# Anonymized Peer Claims (Identity-Redacted)\n' +
      input.visibleClaims.map(v =>
        `- ${v.anonymizedSlotId} (${v.stance.toUpperCase()} · ${v.scopeRef}): ${v.neutralPremise}` +
        (v.evidenceReceiptIds.length > 0 ? ` [receipts: ${v.evidenceReceiptIds.join(', ')}]` : ''),
      ).join('\n'),
    )
  }

  if (input.visibleReceipts.length > 0) {
    sections.push(
      '# Verified Evidence Receipts\n' +
      input.visibleReceipts.map(r =>
        `- ${r.id} [${r.kind} · ${r.passed ? 'PASS' : 'FAIL'}] ${r.commandOrUri} -> ${JSON.stringify(r.structuredSummary).slice(0, 400)}`,
      ).join('\n'),
    )
  }

  return { systemPrompt, userPrompt: sections.join('\n\n') }
}

export class ProviderInferenceGateway implements InferenceGateway {
  private readonly registry: Map<string, ProviderRegistryEntry>

  constructor(entries: Record<string, ProviderRegistryEntry>) {
    this.registry = new Map(Object.entries(entries))
  }

  private resolveEntry(providerId: string, modelOverride?: string): ProviderRegistryEntry {
    const entry = this.registry.get(providerId)
    if (!entry) {
      throw new Error(`Provider "${providerId}" is not configured in the InferenceGateway registry.`)
    }
    if (modelOverride && modelOverride !== entry.provider.model) {
      return {
        provider: { ...entry.provider, model: modelOverride },
        key: entry.key,
      }
    }
    return entry
  }

  async executeRawPrompt(params: {
    providerId: string
    model: string
    agentId: string
    systemPrompt: string
    userPrompt: string
    signal: AbortSignal
  }): Promise<{ text: string; receipt: InferenceReceipt }> {
    const entry = this.resolveEntry(params.providerId, params.model)
    const res = await infer({
      provider: entry.provider,
      key: entry.key,
      agentId: params.agentId,
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      signal: params.signal,
    })
    return { text: res.text, receipt: res.receipt }
  }

  async executeRole(input: RoleExecutionInput): Promise<RoleExecutionOutput> {
    const entry = this.resolveEntry(input.role.providerId, input.role.model)
    const { systemPrompt, userPrompt } = buildRolePrompt(input)
    const res = await infer({
      provider: entry.provider,
      key: entry.key,
      agentId: input.role.id,
      systemPrompt,
      userPrompt,
      decoding: input.role.decoding,
      signal: input.signal,
    })

    const allowedIds = new Set(input.visibleReceipts.map(r => r.id))
    const parsed = parseStructuredClaimOutput(res.text, allowedIds, input.artifactRef)
    const now = Date.now()
    const claim: InternalClaimRecord = {
      claimId: 'claim-' + randomUUID().slice(0, 12),
      phaseId: input.phaseId,
      round: input.round,
      authorAgentId: input.role.id,
      modelFamily: input.role.family,
      claimClass: parsed.claimClass,
      scopeRef: parsed.scopeRef,
      stance: parsed.stance,
      targetClaimId: parsed.targetClaimId,
      neutralPremise: parsed.neutralPremise,
      structuredFields: parsed.structuredFields,
      evidenceReceiptIds: parsed.evidenceReceiptIds,
      reproducerReceiptId: parsed.reproducerReceiptId,
      rawTextHash: sha256Hex(res.text),
      rawText: res.text.slice(0, 40_000),
      inferenceReceiptId: res.receipt.requestId,
      submittedAt: now,
    }
    return { claim, inference: res.receipt }
  }
}
