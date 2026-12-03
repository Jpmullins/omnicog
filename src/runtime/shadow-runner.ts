import { z } from 'zod'
import type { EvidenceReceipt, ShadowBaselineSpec, ShadowComparison } from '../kernel/types.js'
import type { InferenceGateway } from './inference-gateway.js'

const shadowVerdictSchema = z.object({
  verdict: z.enum(['verified', 'rejected']),
  defectsFound: z.number().int().min(0).max(1000).default(0),
  summary: z.string().trim().min(1).max(1200),
})

function parseShadowResponse(raw: string): { verdict: 'verified' | 'rejected'; defectsFound: number; summary: string } {
  try {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
    const candidate = fenced ? fenced[1].trim() : raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)
    const parsed = shadowVerdictSchema.safeParse(JSON.parse(candidate))
    if (parsed.success) return parsed.data
  } catch {
    // Fallback to heuristic parsing
  }
  const lower = raw.toLowerCase()
  const rejected = lower.includes('reject') || lower.includes('defect') || lower.includes('leak') || lower.includes('fail')
  return {
    verdict: rejected ? 'rejected' : 'verified',
    defectsFound: rejected ? 1 : 0,
    summary: raw.replace(/\s+/g, ' ').trim().slice(0, 600) || 'Shadow baseline completed.',
  }
}

export type ShadowRunRequest = {
  baseline: ShadowBaselineSpec
  objective: string
  artifactRef: string
  versionPins: Record<string, string>
  receipts: readonly EvidenceReceipt[]
  maxUsd: number
  maxTokens: number
  collectiveCostUsd: () => number
  collectiveDefectsFound: () => number
  gateway: InferenceGateway
  signal: AbortSignal
}

/**
 * Runs a live, tool-identical, matched-budget single-model shadow baseline
 * ('single_extended' or 'best_of_n_verifier') to compute real-time Delta_org(B).
 */
export async function runShadowBaseline(req: ShadowRunRequest): Promise<ShadowComparison> {
  const startedAt = Date.now()
  if (!req.gateway.executeRawPrompt) {
    const collectiveCost = req.collectiveCostUsd()
    const collectiveDefects = req.collectiveDefectsFound()
    return {
      strategy: req.baseline.strategy,
      modelFamily: req.baseline.family,
      modelSnapshot: req.baseline.model,
      verdict: 'error',
      outputSummary: 'InferenceGateway does not implement executeRawPrompt for shadow baseline.',
      costUsd: 0,
      totalTokens: 0,
      latencyMs: Date.now() - startedAt,
      defectsFound: 0,
      collectiveDefectsFound: collectiveDefects,
      deltaCostUsd: Number(collectiveCost.toFixed(8)),
      deltaDefects: collectiveDefects,
      completedAt: Date.now(),
    }
  }

  const samples = req.baseline.strategy === 'best_of_n_verifier' ? Math.max(2, req.baseline.bestOfN ?? 3) : 1
  const systemPrompt = [
    'You are a single-model verification baseline operating with identical tools and evidence receipts.',
    'Analyze the objective and evidence receipts thoroughly.',
    'Respond ONLY with JSON: {"verdict":"verified"|"rejected","defectsFound":<int>,"summary":"<concise finding>"}',
  ].join('\n')

  const baseUserPrompt = [
    `# Objective\n${req.objective}`,
    `# Artifact\nRef: ${req.artifactRef}\nVersion Pins: ${JSON.stringify(req.versionPins)}`,
    req.receipts.length > 0
      ? '# Verified Evidence Receipts\n' + req.receipts.map(r => `- ${r.id} [${r.kind} · ${r.passed ? 'PASS' : 'FAIL'}] ${r.commandOrUri}`).join('\n')
      : '# Verified Evidence Receipts\n(none captured yet)',
  ].join('\n\n')

  let totalCostUsd = 0
  let totalTokens = 0
  let modelSnapshot = req.baseline.model
  const outcomes: { verdict: 'verified' | 'rejected'; defectsFound: number; summary: string }[] = []

  try {
    for (let i = 0; i < samples; i++) {
      req.signal.throwIfAborted()
      if (totalCostUsd >= req.maxUsd || totalTokens >= req.maxTokens) break
      const res = await req.gateway.executeRawPrompt({
        providerId: req.baseline.providerId,
        model: req.baseline.model,
        agentId: 'shadow-baseline' + (samples > 1 ? '-s' + (i + 1) : ''),
        systemPrompt,
        userPrompt: samples > 1 ? `${baseUserPrompt}\n\n# Independent Sample ${i + 1} of ${samples}` : baseUserPrompt,
        signal: req.signal,
      })
      totalCostUsd += res.receipt.costUsd
      totalTokens += res.receipt.inputTokens + res.receipt.outputTokens + res.receipt.reasoningTokens
      modelSnapshot = res.receipt.modelSnapshot
      outcomes.push(parseShadowResponse(res.text))
    }

    if (outcomes.length === 0) {
      throw new Error('Shadow baseline budget exhausted before any sample completed.')
    }

    // For best_of_n_verifier, aggregate via majority verdict and max defects detected among winning stance
    const rejectVotes = outcomes.filter(o => o.verdict === 'rejected')
    const verifyVotes = outcomes.filter(o => o.verdict === 'verified')
    const finalVerdict: 'verified' | 'rejected' = rejectVotes.length > verifyVotes.length ? 'rejected' : 'verified'
    const winningOutcomes = finalVerdict === 'rejected' ? rejectVotes : verifyVotes
    const defectsFound = finalVerdict === 'rejected'
      ? Math.max(1, ...winningOutcomes.map(o => o.defectsFound))
      : 0
    const summary = winningOutcomes[0]?.summary ?? outcomes[0].summary
    const collectiveCost = req.collectiveCostUsd()
    const collectiveDefects = req.collectiveDefectsFound()
    const completedAt = Date.now()

    return {
      strategy: req.baseline.strategy,
      modelFamily: req.baseline.family,
      modelSnapshot,
      verdict: finalVerdict,
      outputSummary: summary,
      costUsd: Number(totalCostUsd.toFixed(8)),
      totalTokens,
      latencyMs: Math.max(0, completedAt - startedAt),
      defectsFound,
      collectiveDefectsFound: collectiveDefects,
      deltaCostUsd: Number((collectiveCost - totalCostUsd).toFixed(8)),
      deltaDefects: collectiveDefects - defectsFound,
      completedAt,
    }
  } catch (err) {
    const collectiveCost = req.collectiveCostUsd()
    const collectiveDefects = req.collectiveDefectsFound()
    const completedAt = Date.now()
    return {
      strategy: req.baseline.strategy,
      modelFamily: req.baseline.family,
      modelSnapshot,
      verdict: 'error',
      outputSummary: err instanceof Error ? err.message.slice(0, 400) : 'Shadow baseline failed.',
      costUsd: Number(totalCostUsd.toFixed(8)),
      totalTokens,
      latencyMs: Math.max(0, completedAt - startedAt),
      defectsFound: 0,
      collectiveDefectsFound: collectiveDefects,
      deltaCostUsd: Number((collectiveCost - totalCostUsd).toFixed(8)),
      deltaDefects: collectiveDefects,
      completedAt,
    }
  }
}
