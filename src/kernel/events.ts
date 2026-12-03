import { z } from 'zod'
import { artifactSchema, digest, identifier, orgSpecSchema, summary, usageSchema } from './spec.js'

export const evidenceSchema = z.strictObject({
  id: identifier,
  kind: z.enum(['document', 'computation', 'test', 'human-review']),
  artifactHash: digest,
  sourceHash: digest,
  finding: z.enum(['supports', 'contradicts', 'inconclusive']),
  summary,
})
export type EvidenceReceipt = z.infer<typeof evidenceSchema>

const citedEvidence = z.array(identifier).max(64).refine(ids => new Set(ids).size === ids.length, 'Each citation must be unique.')
const claimSchema = z.strictObject({ kind: z.literal('claim'), text: summary, evidence: citedEvidence })
const assessmentSchema = z.strictObject({
  kind: z.literal('assessment'),
  verdict: z.enum(['approve', 'reject', 'abstain']),
  text: summary,
  evidence: citedEvidence,
})
export const submissionSchema = z.discriminatedUnion('kind', [claimSchema, assessmentSchema])
export type Submission = z.infer<typeof submissionSchema>

export const orgEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('run.opened'), spec: orgSpecSchema, artifact: artifactSchema, objective: summary }),
  z.strictObject({ type: z.literal('evidence.recorded'), receipt: evidenceSchema, role: identifier.optional() }),
  z.strictObject({ type: z.literal('role.submitted'), role: identifier, submission: submissionSchema }),
  z.strictObject({ type: z.literal('role.failed'), role: identifier, reason: summary }),
  z.strictObject({ type: z.literal('phase.closed'), phase: identifier }),
  z.strictObject({ type: z.literal('budget.reserved'), id: identifier, role: identifier, limit: usageSchema }),
  z.strictObject({ type: z.literal('budget.settled'), id: identifier, usage: usageSchema, accounting: z.enum(['measured', 'conservative', 'unstarted']) }),
  z.strictObject({ type: z.literal('run.paused'), reason: summary }),
  z.strictObject({ type: z.literal('run.resumed') }),
  z.strictObject({ type: z.literal('run.canceled'), reason: summary }),
])

export type OrgEvent = z.infer<typeof orgEventSchema>
