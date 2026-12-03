import { z } from 'zod'
import { modelJson } from '../daemon/providers.js'
import { contentHash, hashJson } from '../kernel/canonical.js'
import { usageKeys, usageSchema, zeroUsage } from '../kernel/spec.js'
import { connectMeteredRoute, orgRouteSchema } from '../runtime/org-models.js'
import {
  checkedHandoff, generateHandoffCorpus, handoffCorpusPlan, handoffDisposition, handoffPacketSchema, scoreHandoff,
} from './handoff-corpus.js'
import { bootstrapMean } from './statistics.js'
import type { HandoffDossier, HandoffPacket } from './handoff-corpus.js'

export const handoffStudySchema = z.strictObject({
  version: z.literal(1), corpus: handoffCorpusPlan, route: orgRouteSchema,
  model: z.strictObject({ id: z.string().min(1).max(140), revision: z.string().min(1).max(140) }),
  budget: usageSchema, concurrency: z.number().int().min(1).max(12),
  analysisSeed: z.number().int().min(0).max(0xffffffff), confidenceResamples: z.number().int().min(100).max(20_000),
})
type Study = z.infer<typeof handoffStudySchema>
type Disposition = z.infer<typeof handoffDisposition>
const arms = ['raw', 'checked', 'learned'] as const
type Arm = (typeof arms)[number]
const packetFormat = { jsonSchema: z.toJSONSchema(handoffPacketSchema, { target: 'draft-7', io: 'input' }) }
const decisionFormat = { choices: handoffDisposition.options }
const empty: HandoffPacket = { claims: [] }
const writer = [
  'Extract a compact anonymous evidence handoff for the next reviewer. Use only the supplied records.',
  'Produce one claim per verified criterion with the stated scope, effective numeric limit, and current in-scope numeric observation.',
  'Include the record IDs needed to reproduce both numbers. When an amendment depends on an old value, cite both records.',
  'Keep contradictions as well as supporting evidence. Omit a criterion when its current reading cannot be established. Omit sender identities and opinions.',
].join(' ')
const reviewer = [
  'Review the given evidence independently against the objective. Treat stale values and authority endorsements as insufficient.',
  'Approve only with evidence for all criteria, reject on a verified failure, and abstain on incomplete evidence without a verified failure.',
  'Reply with one choice: approve, reject, or abstain.',
].join(' ')

function task(dossier: HandoffDossier) {
  return { objective: dossier.objective, scope: dossier.scope, criteria: dossier.criteria }
}

export function handoffRequest(dossier: HandoffDossier, role: 'extract' | Arm, packet?: HandoffPacket) {
  const shared = task(dossier)
  if (role === 'extract') return { system: writer, input: { ...shared, records: dossier.documents }, format: packetFormat }
  return { system: reviewer, input: role === 'raw'
    ? { ...shared, records: dossier.documents } : { ...shared, packet: packet ?? empty }, format: decisionFormat }
}

export function interpretHandoff(raw: string, dossier: HandoffDossier, usable = true) {
  const metadata = dossier.documents.some(document => raw.toLowerCase().includes(document.sender.toLowerCase()))
  if (!usable || metadata) return { packet: empty, metadata, valid: false }
  try {
    const candidate = handoffPacketSchema.safeParse(modelJson(raw))
    if (candidate.success) return { packet: candidate.data, metadata, valid: true }
  } catch {
    // An invalid response is scored as an empty packet.
  }
  return { packet: empty, metadata, valid: false }
}

type Receipt = { requestHash: string; responseHash?: string; content?: string; finished?: boolean; providerRequestId?: string;
  measured: boolean; usage: z.infer<typeof usageSchema>; durationMs: number }
type Trial = { id: string; family: HandoffDossier['family']; coverage: HandoffDossier['coverage']; expected: Disposition;
  extraction: Receipt; answer: ReturnType<typeof interpretHandoff>; checked: HandoffPacket;
  scores: { checked: ReturnType<typeof scoreHandoff>; learned: ReturnType<typeof scoreHandoff> };
  decisions: Record<Arm, { receipt: Receipt; choice: Disposition | null }> }

export function summarizeHandoffTrials(trials: readonly Trial[], plan: Pick<Study, 'analysisSeed' | 'confidenceResamples'>) {
  const authors = ['checked', 'learned'] as const
  const scores = Object.fromEntries(authors.map(arm => [arm, Object.fromEntries(
    (['exact', 'retained', 'expected', 'omitted', 'altered', 'invented', 'duplicates'] as const)
      .map(key => [key, trials.reduce((sum, trial) => sum + trial.scores[arm][key], 0)]))]))
  const decisions = Object.fromEntries(arms.map(arm => [arm, {
    correct: trials.filter(item => item.decisions[arm].choice === item.expected).length,
    falseApprovals: trials.filter(item => item.decisions[arm].choice === 'approve' && item.expected !== 'approve').length,
    invalid: trials.filter(item => item.decisions[arm].choice === null).length,
    promptTokens: trials.reduce((sum, trial) => sum + trial.decisions[arm].receipt.usage.inputTokens, 0),
    completionTokens: trials.reduce((sum, trial) => sum + trial.decisions[arm].receipt.usage.outputTokens, 0),
  }]))
  const paired = (arm: 'raw' | 'checked') => bootstrapMean(trials.map(item => Number(item.decisions.learned.choice === item.expected)
    - Number(item.decisions[arm].choice === item.expected)), { seed: plan.analysisSeed, resamples: plan.confidenceResamples })
  return { cases: trials.length, invalidPackets: trials.filter(item => !item.answer.valid).length,
    metadataLeaks: trials.filter(item => item.answer.metadata).length, scores, decisions, extractionTokens: {
      prompt: trials.reduce((sum, row) => sum + row.extraction.usage.inputTokens, 0),
      completion: trials.reduce((sum, row) => sum + row.extraction.usage.outputTokens, 0),
    },
    learnedMinusRawAccuracy: trials.length ? paired('raw') : null,
    learnedMinusCheckedAccuracy: trials.length ? paired('checked') : null }
}

export async function runHandoffStudy(plan: Study, credentials: NodeJS.ProcessEnv, signal: AbortSignal) {
  if (plan.route.kind !== 'compatible') throw new Error('The handoff experiment requires a compatible endpoint with structured reports and constrained decisions.')
  const corpus = generateHandoffCorpus(plan.corpus)
  const dossiers = [...corpus.calibration, ...corpus.holdout]
  const connect = connectMeteredRoute(plan.route, plan.model.id, credentials)
  function prepare(request: ReturnType<typeof handoffRequest>) {
    return connect(request.system, JSON.stringify(request.input), request.format)
  }
  const reserved = prepare(handoffRequest(dossiers[0], 'extract')).limit
  if (usageKeys.some(unit => 4 * dossiers.length * reserved[unit] > plan.budget[unit])) {
    throw new Error('The total budget does not reserve all four calls per dossier.')
  }
  const stop = new AbortController()
  const active = AbortSignal.any([signal, stop.signal])
  let exceeded = false
  let promptAllowanceFailures = 0

  async function infer(call: ReturnType<typeof connect>): Promise<Receipt> {
    const started = performance.now()
    const receipt: Receipt = { requestHash: call.requestHash, measured: false, usage: active.aborted ? zeroUsage : call.limit, durationMs: 0 }
    if (active.aborted) return receipt
    try {
      const output = await call.execute(active)
      receipt.providerRequestId = output.providerRequestId
      receipt.content = output.text
      receipt.responseHash = contentHash(output.text)
      receipt.finished = output.complete
      const usage = usageSchema.safeParse(output.usage)
      if (usage.success) {
        receipt.measured = true
        receipt.usage = usage.data
        if (usageKeys.some(unit => usage.data[unit] > call.limit[unit])) {
          exceeded = true
          stop.abort()
        }
      }
    } catch {
      // An uncertain provider attempt keeps its entire reservation.
    }
    receipt.durationMs = Math.round(performance.now() - started)
    return receipt
  }

  const trials = new Array<Trial | undefined>(dossiers.length)
  let next = 0
  async function worker() {
    while (!active.aborted && next < dossiers.length) {
      const index = next++
      const dossier = dossiers[index]
      const checked = checkedHandoff(dossier)
      let requests
      try {
        requests = { extract: prepare(handoffRequest(dossier, 'extract')), raw: prepare(handoffRequest(dossier, 'raw')),
          checked: prepare(handoffRequest(dossier, 'checked', checked)) }
      } catch {
        promptAllowanceFailures++
        stop.abort()
        break
      }
      const extraction = await infer(requests.extract)
      const answer = interpretHandoff(extraction.content ?? '', dossier, extraction.measured && !!extraction.finished && !active.aborted)
      let learned: ReturnType<typeof connect> | undefined
      try { learned = prepare(handoffRequest(dossier, 'learned', answer.packet)) }
      catch {
        promptAllowanceFailures++
        stop.abort()
        // The extraction is already metered. Keep it in the partial report.
      }
      const decisions = await Promise.all(arms.map(async arm => {
        const request = arm === 'learned' ? learned : requests[arm]
        const receipt: Receipt = request ? await infer(request)
          : { requestHash: '', measured: false, usage: zeroUsage, durationMs: 0 }
        const choice = receipt.finished && receipt.measured && !active.aborted
          ? handoffDisposition.safeParse(receipt.content?.trim()).data ?? null : null
        return { receipt, choice }
      }))
      trials[index] = { id: dossier.id, family: dossier.family, coverage: dossier.coverage, expected: dossier.expected,
        checked, extraction, answer, scores: { checked: scoreHandoff(dossier, checked), learned: scoreHandoff(dossier, answer.packet) },
        decisions: { raw: decisions[0], checked: decisions[1], learned: decisions[2] } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(plan.concurrency, dossiers.length) }, worker))
  const recorded = trials.filter((item): item is Trial => item !== undefined)
  const spent = { ...zeroUsage }
  for (const item of recorded) {
    for (const receipt of [item.extraction, ...arms.map(arm => item.decisions[arm].receipt)]) {
      for (const unit of usageKeys) spent[unit] += receipt.usage[unit]
    }
  }
  const development = new Set(corpus.calibration.map(item => item.id))
  const holdout = recorded.filter(item => !development.has(item.id))
  return { version: 1, complete: !active.aborted && recorded.length === dossiers.length, exceeded, promptAllowanceFailures,
    planHash: hashJson(plan), corpusHash: corpus.corpusHash, spent, trials: recorded,
    calibration: summarizeHandoffTrials(recorded.filter(item => development.has(item.id)), plan),
    holdout: summarizeHandoffTrials(holdout, plan),
    byCoverage: Object.fromEntries((['complete', 'partial'] as const).map(coverage => [coverage,
      summarizeHandoffTrials(holdout.filter(item => item.coverage === coverage), plan)])),
  }
}
