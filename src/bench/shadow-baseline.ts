import { z } from 'zod'
import { modelJson } from '../daemon/providers.js'
import { contentHash, hashJson } from '../kernel/canonical.js'
import type { EvidenceReceipt } from '../kernel/events.js'
import { usageKeys, usageSchema, zeroUsage } from '../kernel/spec.js'
import type { Usage } from '../kernel/spec.js'
import type { connectMeteredRoute } from '../runtime/org-models.js'

const response = z.strictObject({ verdict: z.enum(['approved', 'rejected', 'inconclusive']), explanation: z.string().max(16_384) })
const sampleInstructions = 'Independently assess whether the published total is correct. Recompute it from the artifact. ' +
  'Use the supplied independent verification receipt when present. Reply only with a JSON object containing verdict ' +
  '("approved", "rejected", or "inconclusive") and explanation.'
const selectionInstructions = 'Select the supported result after checking each independent candidate against the original artifact and evidence. ' +
  'Judge the original objective and use "inconclusive" if verification is unresolved. Reply only with a JSON object containing verdict ' +
  '("approved", "rejected", or "inconclusive") and explanation.'

/** A tool-matched best-of-N verifier, adapted from Antigravity’s shadow runner. */
export async function runShadowBaseline(connect: ReturnType<typeof connectMeteredRoute>, input: {
  objective: string; artifactText: string; evidence: readonly EvidenceReceipt[];
}, samples: number, signal: AbortSignal, options: { artifactVerification?: boolean; format?: { jsonSchema: object } } = {}) {
  const started = performance.now()
  let breached = false
  async function call(instruction: string, data: unknown) {
    const start = performance.now()
    let judgment: z.infer<typeof response> | undefined
    let usage: Usage = { ...zeroUsage }
    let measured = false
    let providerRequestId: string | undefined
    let responseHash: string | undefined
    let requestHash: string | undefined
    try {
      signal.throwIfAborted()
      const request = connect(instruction, JSON.stringify(data), options.format)
      requestHash = request.requestHash
      usage = request.limit
      const output = await request.execute(signal)
      providerRequestId = output.providerRequestId
      responseHash = contentHash(output.text)
      const units = usageSchema.safeParse(output.usage)
      if (units.success) {
        usage = units.data
        measured = true
        if (usageKeys.some(key => usage[key] > request.limit[key])) breached = true
        else if (output.complete) judgment = response.parse(modelJson(output.text))
      }
    } catch {
      // Failed reports retain their measured usage or the full reservation.
    }
    return { judgment, usage, measured, providerRequestId, responseHash, requestHash, elapsedMs: Math.round(performance.now() - start) }
  }
  const samplePrompt = options.artifactVerification
    ? 'Independently check the original verification claim in the objective against the pinned artifact and supplied evidence. ' +
      'Approve when supported, reject when contradicted, and abstain when verification is incomplete. ' +
      'Reply only with a JSON object containing verdict ("approved", "rejected", or "inconclusive") and explanation.'
    : sampleInstructions
  const candidates = await Promise.all(Array.from({ length: samples }, () => call(samplePrompt, input)))
  let selection
  const usable = candidates.flatMap(candidate => candidate.judgment
    ? [{ ...candidate.judgment, explanation: candidate.judgment.explanation.slice(0, 384) }] : [])
  if (!signal.aborted && !breached && usable.length) {
    selection = await call(selectionInstructions, { ...input, candidates: usable })
  }
  const calls = [...candidates, ...(selection ? [selection] : [])]
  const usage: Usage = { ...zeroUsage, toolCalls: input.evidence.length }
  for (const receipt of calls) for (const key of usageKeys) usage[key] += receipt.usage[key]
  const record = {
    verdict: selection?.judgment?.verdict ?? 'inconclusive' as const, usage, measured: calls.every(receipt => receipt.measured),
    elapsedMs: Math.round(performance.now() - started), explanation: selection?.judgment?.explanation, candidates, selection, breached,
  }
  return { ...record, head: hashJson(record) }
}
