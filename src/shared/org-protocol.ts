import { z } from 'zod'
import {
  evidenceReceiptSchema,
  orgArchetypeSchema,
  orgSpecSchema,
  RESERVED_ORG_IDS,
} from '../kernel/types.js'
import type { LedgerEntry } from '../kernel/ledger.js'
import type {
  AdjudicationDocketItem,
  HumanPrecedent,
  KnowledgeCrystal,
  OrganizationCertificate,
  OrgRunStatus,
  OrgSpec,
  OrgState,
} from '../kernel/types.js'
import type { ChaosFaultKind } from '../runtime/fault-injector.js'

export const orgIdParamSchema = z.string().regex(/^[a-z][a-z0-9._-]{1,79}$/).refine(
  id => !RESERVED_ORG_IDS.has(id) && !id.includes('..'),
  { message: 'Invalid or reserved organization ID.' },
)
export const runIdParamSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,95}$/).refine(
  id => !id.includes('..'),
  { message: 'Invalid run ID.' },
)
export const docketIdParamSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,119}$/).refine(
  id => !id.includes('..'),
  { message: 'Invalid docket ID.' },
)

export const createOrgRequestSchema = z.union([
  z.strictObject({
    spec: orgSpecSchema,
  }),
  z.strictObject({
    blueprint: z.enum(['living_research_institute', 'living_codebase_guild', 'persistent_war_room']),
    id: orgIdParamSchema.optional(),
    name: z.string().trim().min(1).max(120).optional(),
    mandate: z.string().trim().min(1).max(4000).optional(),
    maxUsd: z.number().positive().max(100_000).optional(),
    enableShadow: z.boolean().optional(),
  }),
])
export type CreateOrgRequest = z.infer<typeof createOrgRequestSchema>

export const updateCharterRequestSchema = z.strictObject({
  spec: orgSpecSchema,
})
export type UpdateCharterRequest = z.infer<typeof updateCharterRequestSchema>

export const chaosFaultKindSchema = z.enum([
  'timeout',
  'rate_limit_429',
  'malicious_sycophant',
  'oracle_tamper',
  'toctou_drift',
])

export const chaosFaultRuleInputSchema = z.strictObject({
  id: z.string().min(1).max(64).optional(),
  roleId: z.string().min(1).max(64),
  phaseId: z.string().min(1).max(64).optional(),
  faultKind: chaosFaultKindSchema,
  detail: z.string().trim().min(1).max(400),
  remainingTriggers: z.number().int().min(1).max(10).optional(),
})

export const startOrgRunRequestSchema = z.strictObject({
  objective: z.string().trim().min(1).max(4000),
  artifactRef: z.string().trim().min(1).max(240),
  versionPins: z.record(z.string().min(1).max(240), z.string().min(1).max(240)).default({}),
  initialReceipts: z.array(evidenceReceiptSchema).max(32).optional(),
  faultRules: z.array(chaosFaultRuleInputSchema).max(16).optional(),
  /** Explicitly opt into the deterministic local simulator when no live provider keys are configured. */
  simulateDemo: z.boolean().optional(),
  /** Optional demo scenario preset when simulateDemo is true. */
  demoScenario: z.enum(['clean_verify', 'minority_veto', 'oracle_tamper', 'degraded_quorum']).optional(),
  /** If true, wait for initial phase / terminal / docket state before responding (useful for tests & CLI). */
  awaitSettled: z.boolean().optional(),
})
export type StartOrgRunRequest = z.infer<typeof startOrgRunRequestSchema>

export const resolveDocketRequestSchema = z.strictObject({
  ruling: z.enum(['uphold_minority', 'uphold_majority', 'reject_artifact', 'override_continue']),
  rationale: z.string().trim().min(1).max(2000),
  /** If false, apply the docket ruling immediately and continue remaining phases asynchronously (default true). */
  awaitSettled: z.boolean().optional(),
})
export type ResolveDocketRequest = z.infer<typeof resolveDocketRequestSchema>

export const cancelOrgRunRequestSchema = z.strictObject({
  reason: z.string().trim().min(1).max(400).optional(),
})
export type CancelOrgRunRequest = z.infer<typeof cancelOrgRunRequestSchema>

export const injectChaosRequestSchema = chaosFaultRuleInputSchema
export type InjectChaosRequest = z.infer<typeof injectChaosRequestSchema>

export const forkOrgRunRequestSchema = z.strictObject({
  uptoSeq: z.number().int().min(1),
  modifiedSpec: orgSpecSchema.optional(),
  simulateDemo: z.boolean().optional(),
  demoScenario: z.enum(['clean_verify', 'minority_veto', 'oracle_tamper', 'degraded_quorum']).optional(),
  awaitSettled: z.boolean().optional(),
})
export type ForkOrgRunRequest = z.infer<typeof forkOrgRunRequestSchema>

export const invalidateCrystalsRequestSchema = z.union([
  z.strictObject({
    currentHashes: z.record(z.string().min(1).max(240), z.string().min(1).max(240)),
    fullSnapshot: z.boolean().optional(),
  }),
  z.strictObject({
    crystalId: z.string().min(1).max(80),
    tombstoneReason: z.string().trim().min(1).max(400),
  }),
])
export type InvalidateCrystalsRequest = z.infer<typeof invalidateCrystalsRequestSchema>

export const backupOrgStoreRequestSchema = z.strictObject({
  destinationDir: z.string().trim().min(1).max(1024).optional(),
})
export type BackupOrgStoreRequest = z.infer<typeof backupOrgStoreRequestSchema>

export const orgBridgeCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('snapshot') }),
  z.strictObject({ type: z.literal('getPublicKey') }),
  z.strictObject({ type: z.literal('createOrg'), payload: createOrgRequestSchema }),
  z.strictObject({ type: z.literal('updateCharter'), orgId: orgIdParamSchema, payload: updateCharterRequestSchema }),
  z.strictObject({ type: z.literal('startRun'), orgId: orgIdParamSchema, payload: startOrgRunRequestSchema }),
  z.strictObject({ type: z.literal('getRun'), runId: runIdParamSchema }),
  z.strictObject({ type: z.literal('getObservation'), runId: runIdParamSchema }),
  z.strictObject({ type: z.literal('getCertificate'), runId: runIdParamSchema }),
  z.strictObject({ type: z.literal('getTrace'), runId: runIdParamSchema }),
  z.strictObject({ type: z.literal('backupStore'), payload: backupOrgStoreRequestSchema }),
  z.strictObject({ type: z.literal('resolveDocket'), runId: runIdParamSchema, docketId: docketIdParamSchema, payload: resolveDocketRequestSchema }),
  z.strictObject({ type: z.literal('cancelRun'), runId: runIdParamSchema, payload: cancelOrgRunRequestSchema }),
  z.strictObject({ type: z.literal('injectChaos'), runId: runIdParamSchema, payload: injectChaosRequestSchema }),
  z.strictObject({ type: z.literal('forkRun'), runId: runIdParamSchema, payload: forkOrgRunRequestSchema }),
  z.strictObject({ type: z.literal('invalidateCrystals'), orgId: orgIdParamSchema, payload: invalidateCrystalsRequestSchema }),
])
export type OrgBridgeCommand = z.infer<typeof orgBridgeCommandSchema>

export type OrgRecord = {
  id: string
  spec: OrgSpec
  orgSpecHash: string
  createdAt: number
  updatedAt: number
}

export type OrgRunSummary = {
  runId: string
  orgId: string
  orgName: string
  archetype: z.infer<typeof orgArchetypeSchema>
  objective: string
  artifactRef: string
  status: OrgRunStatus
  currentPhaseIndex: number
  totalPhases: number
  openDockets: number
  costUsd: number
  effectiveIndependentVotes?: number
  shadowVerdict?: 'verified' | 'rejected' | 'error'
  deltaDefects?: number
  startedAt: number
  updatedAt: number
  parentRunId?: string
  forkedFromSeq?: number
  executionMode: 'live_provider' | 'simulated_demo'
}

export type OrgCertificateVerification = {
  certificate: OrganizationCertificate
  signatureValid: boolean
  ledgerValid: boolean
  ledgerEntryCount: number
}

export type OrgSnapshot = {
  orgs: OrgRecord[]
  runs: OrgRunSummary[]
  crystals: KnowledgeCrystal[]
  precedents: HumanPrecedent[]
  openDockets: (AdjudicationDocketItem & { orgId: string; orgName: string })[]
}

export type OrgRunDetail = {
  state: OrgState
  entries: LedgerEntry[]
  ledgerValid: boolean
  executionMode: 'live_provider' | 'simulated_demo'
  parentRunId?: string
  forkedFromSeq?: number
}

export type { ChaosFaultKind }
