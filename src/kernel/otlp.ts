import type { LedgerEntry } from './ledger.js'
import { verifyLedgerChain } from './ledger.js'
import { sha256Hex } from './spec.js'
import type { OrgState } from './types.js'

type OtlpAttribute = {
  key: string
  value: { stringValue?: string; intValue?: string; doubleValue?: number; boolValue?: boolean }
}

type OtlpSpanEvent = {
  name: string
  timeUnixNano: string
  attributes: OtlpAttribute[]
}

export type OtlpSpan = {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  kind: number
  startTimeUnixNano: string
  endTimeUnixNano: string
  attributes: OtlpAttribute[]
  events?: OtlpSpanEvent[]
  status: { code: number; message?: string }
}

export type OtlpTraceExport = {
  resourceSpans: [
    {
      resource: { attributes: OtlpAttribute[] }
      scopeSpans: [
        {
          scope: { name: string; version: string }
          spans: OtlpSpan[]
        },
      ]
    },
  ]
}

function toAttrs(
  values: Record<string, string | number | boolean | undefined>,
  doubleKeys: ReadonlySet<string> = new Set(),
): OtlpAttribute[] {
  const out: OtlpAttribute[] = []
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue
    if (typeof value === 'boolean') {
      out.push({ key, value: { boolValue: value } })
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) continue
      if (doubleKeys.has(key) || !Number.isInteger(value)) out.push({ key, value: { doubleValue: value } })
      else out.push({ key, value: { intValue: String(value) } })
    } else {
      out.push({ key, value: { stringValue: value } })
    }
  }
  return out
}

const DOUBLE_ATTR_KEYS = new Set(['omnicog.cost_usd', 'omnicog.shadow.cost_usd', 'omnicog.usage.usd'])

function toUnixNano(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, Math.trunc(ms)) : 0
  return (BigInt(safeMs) * 1_000_000n).toString()
}

/**
 * Pure deterministic OpenTelemetry (OTLP/JSON) exporter for a verified hash-chained institutional ledger.
 * Emits GenAI token/cost/latency attributes and institutional lifecycle events while strictly
 * excluding raw model prose, system prompts, and unredacted claim text.
 */
export function exportOrgTraceOtlp(
  entries: readonly LedgerEntry[],
  state: OrgState,
): OtlpTraceExport {
  if (entries.length === 0) {
    throw new Error('Cannot export OTLP trace for an empty ledger.')
  }
  if (entries[0].runId !== state.runId) {
    throw new Error(`Ledger runId "${entries[0].runId}" does not match state runId "${state.runId}".`)
  }
  const chainCheck = verifyLedgerChain(entries)
  if (!chainCheck.valid) {
    throw new Error('Cannot export OTLP trace from a tampered ledger: ' + (chainCheck.reason ?? 'hash mismatch'))
  }

  const first = entries[0]
  const last = entries[entries.length - 1]
  const traceId = sha256Hex('cie-otlp-trace:' + first.entryHash).slice(0, 32)
  const rootSpanId = sha256Hex('cie-otlp-root:' + first.entryHash).slice(0, 16)
  const spans: OtlpSpan[] = []
  const rootEvents: OtlpSpanEvent[] = []

  for (const entry of entries) {
    const ev = entry.event
    if (ev.type === 'claim_submitted') {
      const inf = ev.inference
      const endMs = Math.max(first.at, entry.at)
      const startMs = Math.max(first.at, endMs - Math.max(0, inf.latencyMs))
      spans.push({
        traceId,
        spanId: sha256Hex('cie-otlp-claim:' + entry.entryHash).slice(0, 16),
        parentSpanId: rootSpanId,
        name: 'chat ' + inf.modelSnapshot,
        kind: 3, // SPAN_KIND_CLIENT
        startTimeUnixNano: toUnixNano(startMs),
        endTimeUnixNano: toUnixNano(endMs),
        attributes: toAttrs({
          'gen_ai.operation.name': 'chat',
          'gen_ai.system': inf.modelFamily,
          'gen_ai.request.model': inf.modelSnapshot,
          'gen_ai.usage.input_tokens': inf.inputTokens,
          'gen_ai.usage.output_tokens': inf.outputTokens,
          'gen_ai.usage.reasoning.output_tokens': inf.reasoningTokens,
          'gen_ai.usage.cache_read.input_tokens': inf.cachedTokens,
          'omnicog.role': ev.claim.authorAgentId,
          'omnicog.phase': ev.claim.phaseId,
          'omnicog.claim.id': ev.claim.claimId,
          'omnicog.claim.stance': ev.claim.stance,
          'omnicog.receipt.request_id': inf.requestId,
          'omnicog.receipt.prompt_hash': inf.promptHash,
          'omnicog.receipt.output_hash': inf.outputHash,
          'omnicog.cost_usd': Number(inf.costUsd.toFixed(8)),
          'omnicog.evidence.count': ev.claim.evidenceReceiptIds.length,
        }, DOUBLE_ATTR_KEYS),
        status: { code: 1 },
      })
    } else if (ev.type === 'role_failed') {
      spans.push({
        traceId,
        spanId: sha256Hex('cie-otlp-fail:' + entry.entryHash).slice(0, 16),
        parentSpanId: rootSpanId,
        name: 'role.failed ' + ev.roleId,
        kind: 3,
        startTimeUnixNano: toUnixNano(entry.at),
        endTimeUnixNano: toUnixNano(entry.at),
        attributes: toAttrs({
          'omnicog.role': ev.roleId,
          'omnicog.phase': ev.phaseId,
          'omnicog.cost_usd': ev.costUsd !== undefined ? Number(ev.costUsd.toFixed(8)) : undefined,
        }, DOUBLE_ATTR_KEYS),
        status: { code: 2, message: 'role_failed' },
      })
    } else if (ev.type === 'shadow_completed') {
      const sc = ev.comparison
      spans.push({
        traceId,
        spanId: sha256Hex('cie-otlp-shadow:' + entry.entryHash).slice(0, 16),
        parentSpanId: rootSpanId,
        name: 'shadow.baseline ' + sc.modelSnapshot,
        kind: 3,
        startTimeUnixNano: toUnixNano(first.at),
        endTimeUnixNano: toUnixNano(Math.max(first.at, sc.completedAt)),
        attributes: toAttrs({
          'gen_ai.operation.name': 'chat',
          'gen_ai.system': sc.modelFamily,
          'gen_ai.request.model': sc.modelSnapshot,
          'omnicog.shadow.strategy': sc.strategy,
          'omnicog.shadow.verdict': sc.verdict,
          'omnicog.shadow.cost_usd': Number(sc.costUsd.toFixed(8)),
          'omnicog.shadow.delta_defects': sc.deltaDefects,
        }, DOUBLE_ATTR_KEYS),
        status: { code: sc.verdict === 'error' ? 2 : 1 },
      })
    } else {
      rootEvents.push({
        name: 'omnicog.' + ev.type,
        timeUnixNano: toUnixNano(entry.at),
        attributes: toAttrs({
          'omnicog.ledger.seq': entry.seq,
          'omnicog.phase': ev.type === 'phase_started' || ev.type === 'barrier_revealed' ? ev.phaseId : undefined,
          'omnicog.visibility': ev.type === 'phase_started' ? ev.visibility : undefined,
          'omnicog.reorganization.rule': ev.type === 'reorganization_applied' ? ev.rule : undefined,
          'omnicog.reorganization.action': ev.type === 'reorganization_applied' ? ev.action : undefined,
          'omnicog.reorganization.target_phase': ev.type === 'reorganization_applied' ? ev.targetPhaseId : undefined,
          'omnicog.evidence.id': ev.type === 'evidence_recorded' ? ev.receipt.id : undefined,
          'omnicog.evidence.passed': ev.type === 'evidence_recorded' ? ev.receipt.passed : undefined,
          'omnicog.evidence.oracle_tampered': ev.type === 'evidence_recorded' ? Boolean(ev.receipt.oracleIntegrityFlag) : undefined,
          'omnicog.docket.id': ev.type === 'docket_opened' ? ev.item.id : ev.type === 'docket_resolved' ? ev.docketId : undefined,
          'omnicog.docket.ruling': ev.type === 'docket_resolved' ? ev.ruling : undefined,
          'omnicog.certificate.verdict': ev.type === 'certificate_issued' ? ev.certificate.verdict : undefined,
          'omnicog.certificate.key_id': ev.type === 'certificate_issued' ? ev.certificate.signingKeyId : undefined,
        }),
      })
    }
  }

  const rootStatusCode = state.status === 'verified' ? 1
    : (state.status === 'budget_exhausted' || state.status === 'aborted_toctou' || state.status === 'canceled') ? 2
      : 0

  const rootSpan: OtlpSpan = {
    traceId,
    spanId: rootSpanId,
    name: 'institution.run',
    kind: 1, // SPAN_KIND_SERVER
    startTimeUnixNano: toUnixNano(first.at),
    endTimeUnixNano: toUnixNano(Math.max(first.at, last.at)),
    attributes: toAttrs({
      'omnicog.run.id': state.runId,
      'omnicog.org.id': state.orgId,
      'omnicog.org.spec_hash': state.orgSpecHash,
      'omnicog.run.status': state.status,
      'omnicog.run.verdict': state.certificate?.verdict,
      'omnicog.ledger.head': last.entryHash,
      'omnicog.ledger.entries': entries.length,
      'omnicog.usage.usd': Number(state.usage.usd.toFixed(8)),
      'omnicog.usage.input_tokens': state.usage.inputTokens,
      'omnicog.usage.output_tokens': state.usage.outputTokens,
      'omnicog.usage.reasoning_tokens': state.usage.reasoningTokens,
      'omnicog.usage.rounds': state.usage.rounds,
      'omnicog.claims.count': state.internalClaims.length,
      'omnicog.receipts.count': Object.keys(state.evidenceReceipts).length,
      'omnicog.reorganizations.count': state.reorganizationHistory.length,
    }, DOUBLE_ATTR_KEYS),
    events: rootEvents,
    status: { code: rootStatusCode },
  }

  return {
    resourceSpans: [
      {
        resource: {
          attributes: toAttrs({
            'service.name': 'omnicog',
            'service.namespace': 'collective-intelligence-suite',
          }),
        },
        scopeSpans: [
          {
            scope: { name: 'omnicog.institution.kernel', version: '1.0.0' },
            spans: [rootSpan, ...spans],
          },
        ],
      },
    ],
  }
}
