import { z } from 'zod'

export const modelFamilySchema = z.enum(['anthropic', 'openai', 'google', 'open-weight', 'custom'])
export type ModelFamily = z.infer<typeof modelFamilySchema>

export const roleKindSchema = z.enum(['worker', 'falsifier', 'adjudicator', 'synthesizer', 'monitor'])
export type RoleKind = z.infer<typeof roleKindSchema>

export const phaseModeSchema = z.enum(['barrier_parallel', 'adversarial_falsify', 'adjudicate', 'synthesize'])
export type PhaseMode = z.infer<typeof phaseModeSchema>

export const visibilityMaskSchema = z.enum([
  'self_only',
  'anonymized_peer_claims',
  'evidence_receipts_only',
  'anonymized_claims_and_receipts',
  'checked_evidence_packets',
])
export type VisibilityMask = z.infer<typeof visibilityMaskSchema>

export const evidenceKindSchema = z.enum([
  'test_junit',
  'sarif',
  'reproducer',
  'doc_capture',
  'data_check',
  'formal_check',
])
export type EvidenceKind = z.infer<typeof evidenceKindSchema>

export const decodingParamsSchema = z.strictObject({
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  maxTokens: z.number().int().min(1).max(200_000).optional(),
  seed: z.number().int().optional(),
  reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  requestLogprobs: z.boolean().optional(),
})
export type DecodingParams = z.infer<typeof decodingParamsSchema>

export const roleSpecSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,48}$/),
  name: z.string().trim().min(1).max(80),
  kind: roleKindSchema,
  family: modelFamilySchema,
  providerId: z.string().trim().min(1).max(100),
  model: z.string().trim().min(1).max(200),
  runtime: z.enum(['text', 'claude-code', 'codex-container', 'opencode', 'python-sandbox']).default('text'),
  tools: z.enum(['none', 'read_receipts_only', 'sandbox_ro_exec', 'sandbox_rw', 'web_research']).default('none'),
  systemPrompt: z.string().trim().min(1).max(8000),
  decoding: decodingParamsSchema.optional(),
})
export type RoleSpec = z.infer<typeof roleSpecSchema>

export const phaseSpecSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,48}$/),
  title: z.string().trim().min(1).max(120),
  mode: phaseModeSchema,
  participants: z.array(z.string().min(1)).min(1).max(64),
  visibility: visibilityMaskSchema,
  requireEvidenceKinds: z.array(evidenceKindSchema).max(6).default([]),
  separationOfDuties: z.boolean().default(false),
  distinctFamilyFromAuthor: z.boolean().default(false),
  maxPremiseChars: z.number().int().min(40).max(1200).default(420),
})
export type PhaseSpec = z.infer<typeof phaseSpecSchema>

export const budgetLimitsSchema = z.strictObject({
  maxUsd: z.number().positive().max(100_000),
  maxTokens: z.number().int().positive().max(500_000_000),
  maxActiveFlops: z.number().positive().optional(),
  maxWallClockMs: z.number().int().positive().max(7 * 24 * 60 * 60 * 1000),
  maxToolCalls: z.number().int().min(0).max(10_000).default(100),
  maxRounds: z.number().int().min(1).max(32).default(4),
  onExhaust: z.enum(['adjudicate_partial', 'halt_fail']).default('adjudicate_partial'),
})
export type BudgetLimits = z.infer<typeof budgetLimitsSchema>

export const budgetUsageSchema = z.strictObject({
  usd: z.number().min(0),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  reasoningTokens: z.number().int().min(0),
  cachedTokens: z.number().int().min(0),
  activeFlops: z.number().min(0),
  wallClockMs: z.number().int().min(0),
  toolCalls: z.number().int().min(0),
  rounds: z.number().int().min(0),
})
export type BudgetUsage = z.infer<typeof budgetUsageSchema>

export const budgetReservationSchema = z.strictObject({
  id: z.string().min(1),
  roleId: z.string().min(1),
  phaseId: z.string().min(1),
  reservedUsd: z.number().min(0),
  reservedTokens: z.number().int().min(0),
  reservedToolCalls: z.number().int().min(0),
  createdAt: z.number().int().min(0),
})
export type BudgetReservation = z.infer<typeof budgetReservationSchema>

export const adjudicationPolicySchema = z.strictObject({
  minDistinctFamilies: z.number().int().min(1).max(10).default(2),
  degradedQuorumPolicy: z.enum(['annotate_and_continue', 'fail_closed']).default('annotate_and_continue'),
  aggregation: z.enum(['quorum', 'logistic_stacking', 'one_factor_dawid_skene', 'constrained_qp_lda']).default('quorum'),
  minorityVeto: z.strictObject({
    enabled: z.boolean().default(true),
    requireExternalReceipt: z.boolean().default(true),
    escalateToHumanDocket: z.boolean().default(true),
  }).default({ enabled: true, requireExternalReceipt: true, escalateToHumanDocket: true }),
  oracleIntegrityEscalation: z.boolean().default(true),
})
export type AdjudicationPolicy = z.infer<typeof adjudicationPolicySchema>

export const memoryPolicySchema = z.strictObject({
  mode: z.enum(['ephemeral', 'persistent_pinned']).default('persistent_pinned'),
  readVerifiedCrystals: z.boolean().default(true),
  writeGate: z.enum(['verified_certificate_only', 'disabled']).default('verified_certificate_only'),
  invalidateOnArtifactMutation: z.boolean().default(true),
  invalidateOnEpistemicContradiction: z.boolean().default(true),
  updateReliabilityMatrix: z.boolean().default(true),
})
export type MemoryPolicy = z.infer<typeof memoryPolicySchema>

export const shadowBaselineSpecSchema = z.strictObject({
  enabled: z.boolean().default(false),
  strategy: z.enum(['single_extended', 'best_of_n_verifier']).default('single_extended'),
  family: modelFamilySchema.default('anthropic'),
  providerId: z.string().trim().min(1).max(100),
  model: z.string().trim().min(1).max(200),
  toolParity: z.literal('strict_identical').default('strict_identical'),
  budgetMatch: z.enum(['live_matched_usd', 'fixed_cap']).default('live_matched_usd'),
  bestOfN: z.number().int().min(2).max(16).optional(),
})
export type ShadowBaselineSpec = z.infer<typeof shadowBaselineSpecSchema>

export const viabilityPolicySchema = z.strictObject({
  maxBurnUsdPerHour: z.number().positive().default(25),
  maxConsecutiveFaults: z.number().int().min(1).max(100).default(3),
  maxUnresolvedDissent: z.number().int().min(1).max(50).default(5),
  stochasticHorizonEpisodes: z.number().int().min(1).max(10_000).default(100),
  targetViabilityProbability: z.number().min(0.5).max(0.9999).default(0.95),
})
export type ViabilityPolicy = z.infer<typeof viabilityPolicySchema>

export const orgArchetypeSchema = z.enum(['living_research_institute', 'living_codebase_guild', 'persistent_war_room', 'custom'])
export type OrgArchetype = z.infer<typeof orgArchetypeSchema>

export const RESERVED_ORG_IDS = new Set(['runs', 'snapshot', 'public-key', 'backup'])

export const reorganizationPolicySchema = z.strictObject({
  mode: z.enum(['skip_phase_on_unanimous_clean', 'escalate_phase_on_disagreement']),
  triggerPhaseId: z.string().regex(/^[a-z][a-z0-9_-]{0,48}$/),
  targetPhaseId: z.string().regex(/^[a-z][a-z0-9_-]{0,48}$/),
  requireAllReceiptsPassed: z.boolean().default(true),
})
export type ReorganizationPolicy = z.infer<typeof reorganizationPolicySchema>

export const orgSpecSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9._-]{1,79}$/).refine(id => !RESERVED_ORG_IDS.has(id) && !id.includes('..'), {
    message: 'Organization ID cannot be a reserved name ("runs", "snapshot") or contain "..".',
  }),
  name: z.string().trim().min(1).max(120),
  version: z.string().trim().min(1).max(32),
  archetype: orgArchetypeSchema.default('living_research_institute'),
  mandate: z.string().trim().min(1).max(4000),
  roles: z.array(roleSpecSchema).min(1).max(64),
  phases: z.array(phaseSpecSchema).min(1).max(16),
  budget: budgetLimitsSchema,
  adjudication: adjudicationPolicySchema,
  memory: memoryPolicySchema,
  viability: viabilityPolicySchema.default({
    maxBurnUsdPerHour: 25,
    maxConsecutiveFaults: 3,
    maxUnresolvedDissent: 5,
    stochasticHorizonEpisodes: 100,
    targetViabilityProbability: 0.95,
  }),
  shadowBaseline: shadowBaselineSpecSchema.optional(),
  reorganizationPolicy: reorganizationPolicySchema.optional(),
})
export type OrgSpec = z.infer<typeof orgSpecSchema>

export const tokenLogprobSchema = z.strictObject({
  token: z.string(),
  logprob: z.number(),
  topLogprobs: z.array(z.strictObject({ token: z.string(), logprob: z.number() })).max(10).optional(),
})
export type TokenLogprob = z.infer<typeof tokenLogprobSchema>

export const inferenceReceiptSchema = z.strictObject({
  requestId: z.string().min(1),
  providerRequestId: z.string().optional(),
  agentId: z.string().min(1),
  modelFamily: modelFamilySchema,
  modelSnapshot: z.string().min(1),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  reasoningTokens: z.number().int().min(0).default(0),
  cachedTokens: z.number().int().min(0).default(0),
  estimatedFlops: z.number().min(0).default(0),
  costUsd: z.number().min(0),
  latencyMs: z.number().int().min(0),
  decoding: decodingParamsSchema.optional(),
  logprobs: z.array(tokenLogprobSchema).max(64).optional(),
  promptHash: z.string().min(8),
  outputHash: z.string().min(8),
  at: z.number().int().min(0),
})
export type InferenceReceipt = z.infer<typeof inferenceReceiptSchema>

export const evidenceReceiptSchema = z.strictObject({
  id: z.string().min(1),
  kind: evidenceKindSchema,
  artifactRef: z.string().min(1),
  versionPin: z.string().min(1),
  commandOrUri: z.string().min(1),
  exitCode: z.number().int().optional(),
  passed: z.boolean(),
  structuredSummary: z.record(z.string(), z.unknown()),
  rawOutputHash: z.string().min(8),
  executedInSandbox: z.boolean(),
  oracleIntegrityFlag: z.string().optional(),
  capturedAt: z.number().int().min(0),
})
export type EvidenceReceipt = z.infer<typeof evidenceReceiptSchema>

export const claimStanceSchema = z.enum(['support', 'refute', 'abstain', 'propose'])
export type ClaimStance = z.infer<typeof claimStanceSchema>

export const internalClaimRecordSchema = z.strictObject({
  claimId: z.string().min(1),
  phaseId: z.string().min(1),
  round: z.number().int().min(1),
  authorAgentId: z.string().min(1),
  modelFamily: modelFamilySchema,
  claimClass: z.string().trim().min(1).max(80),
  scopeRef: z.string().trim().min(1).max(240),
  stance: claimStanceSchema,
  targetClaimId: z.string().optional(),
  neutralPremise: z.string().trim().min(1).max(1200),
  structuredFields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
  evidenceReceiptIds: z.array(z.string().min(1)).max(32).default([]),
  reproducerReceiptId: z.string().optional(),
  rawTextHash: z.string().min(8),
  rawText: z.string().max(40_000).optional(),
  inferenceReceiptId: z.string().min(1),
  commitHash: z.string().optional(),
  submittedAt: z.number().int().min(0),
})
export type InternalClaimRecord = z.infer<typeof internalClaimRecordSchema>

export const disclosedPeerViewSchema = z.strictObject({
  anonymizedSlotId: z.string().min(1),
  claimId: z.string().min(1),
  phaseId: z.string().min(1),
  round: z.number().int().min(1),
  claimClass: z.string().min(1),
  scopeRef: z.string().min(1),
  stance: claimStanceSchema,
  targetClaimId: z.string().optional(),
  neutralPremise: z.string().min(1).max(1200),
  structuredFields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  evidenceReceiptIds: z.array(z.string().min(1)),
  reproducerReceiptId: z.string().optional(),
})
export type DisclosedPeerView = z.infer<typeof disclosedPeerViewSchema>

export const knowledgeCrystalSchema = z.strictObject({
  id: z.string().min(1),
  orgId: z.string().min(1),
  scopeRef: z.string().min(1),
  claimPredicate: z.string().trim().min(1).max(800),
  status: z.enum(['valid', 'amber_cracked', 'tombstoned']),
  pinnedArtifactHashes: z.record(z.string(), z.string()),
  evidenceReceiptIds: z.array(z.string().min(1)).min(1),
  sourceRunId: z.string().min(1),
  contradictedByIds: z.array(z.string()).default([]),
  invalidationReason: z.string().optional(),
  reuseCount: z.number().int().min(0).default(0),
  tokensSaved: z.number().int().min(0).default(0),
  createdAt: z.number().int().min(0),
  updatedAt: z.number().int().min(0),
})
export type KnowledgeCrystal = z.infer<typeof knowledgeCrystalSchema>

export const dissentDossierSchema = z.strictObject({
  id: z.string().min(1),
  runId: z.string().min(1),
  phaseId: z.string().min(1),
  minoritySlotId: z.string().min(1),
  minorityClaimId: z.string().min(1),
  majorityStance: claimStanceSchema,
  counterexampleReceiptIds: z.array(z.string().min(1)),
  summary: z.string().min(1).max(1200),
  status: z.enum(['open', 'resolved_minority_won', 'resolved_majority_upheld', 'human_adjudicated']),
  resolutionNote: z.string().optional(),
  createdAt: z.number().int().min(0),
  updatedAt: z.number().int().min(0),
})
export type DissentDossier = z.infer<typeof dissentDossierSchema>

export const adjudicationDocketItemSchema = z.strictObject({
  id: z.string().min(1),
  runId: z.string().min(1),
  reason: z.enum(['minority_veto', 'oracle_integrity_alert', 'quorum_split', 'viability_breach']),
  summary: z.string().min(1).max(1600),
  dissentDossierId: z.string().optional(),
  evidenceReceiptIds: z.array(z.string()).default([]),
  status: z.enum(['open', 'resolved']),
  ruling: z.enum(['uphold_minority', 'uphold_majority', 'reject_artifact', 'override_continue']).optional(),
  rationale: z.string().optional(),
  createdAt: z.number().int().min(0),
  resolvedAt: z.number().int().min(0).optional(),
})
export type AdjudicationDocketItem = z.infer<typeof adjudicationDocketItemSchema>

export const humanPrecedentSchema = z.strictObject({
  id: z.string().min(1),
  orgId: z.string().min(1),
  docketId: z.string().min(1),
  scopeRef: z.string().min(1),
  ruling: z.enum(['uphold_minority', 'uphold_majority', 'reject_artifact', 'override_continue']),
  rationale: z.string().min(1).max(2000),
  createdAt: z.number().int().min(0),
})
export type HumanPrecedent = z.infer<typeof humanPrecedentSchema>

export const shadowComparisonSchema = z.strictObject({
  strategy: z.enum(['single_extended', 'best_of_n_verifier']),
  modelFamily: modelFamilySchema,
  modelSnapshot: z.string().min(1),
  verdict: z.enum(['verified', 'rejected', 'error']),
  outputSummary: z.string(),
  costUsd: z.number().min(0),
  totalTokens: z.number().int().min(0),
  latencyMs: z.number().int().min(0),
  defectsFound: z.number().int().min(0),
  collectiveDefectsFound: z.number().int().min(0),
  deltaCostUsd: z.number(),
  deltaDefects: z.number().int(),
  completedAt: z.number().int().min(0),
})
export type ShadowComparison = z.infer<typeof shadowComparisonSchema>

export const organizationCertificateSchema = z.strictObject({
  runId: z.string().min(1),
  orgId: z.string().min(1),
  orgSpecHash: z.string().min(8),
  artifactRef: z.string().min(1),
  versionPins: z.record(z.string(), z.string()),
  verdict: z.enum(['verified', 'rejected', 'escalated_dissent', 'aborted_toctou', 'budget_exhausted', 'canceled']),
  summary: z.string().min(1),
  distinctModelFamilies: z.array(modelFamilySchema),
  degradedQuorum: z.strictObject({
    expectedParticipants: z.number().int().min(1),
    completedParticipants: z.number().int().min(0),
    failedRoleIds: z.array(z.string()),
    reason: z.string(),
  }).optional(),
  effectiveIndependentVotes: z.number().min(0),
  unresolvedMinorityReports: z.array(z.string()),
  evidenceReceiptIds: z.array(z.string()),
  totalUsage: budgetUsageSchema,
  shadowComparison: shadowComparisonSchema.optional(),
  issuedAt: z.number().int().min(0),
  expiresAt: z.number().int().min(0),
  signingKeyId: z.string().min(1),
  signatureAlgorithm: z.enum(['ed25519', 'hmac-sha256']).optional(),
  issuerPublicKeyPem: z.string().min(32).optional(),
  signature: z.string().min(8),
})
export type OrganizationCertificate = z.infer<typeof organizationCertificateSchema>

export type ReliabilityEntry = {
  family: ModelFamily
  role: RoleKind
  taskClass: string
  correct: number
  total: number
  empiricalAccuracy: number
}

export type OrgRunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_docket'
  | 'verified'
  | 'rejected'
  | 'escalated_dissent'
  | 'aborted_toctou'
  | 'budget_exhausted'
  | 'canceled'

export type OrgEvent =
  | { type: 'run_started'; at: number; objective: string; artifactRef: string; versionPins: Record<string, string> }
  | { type: 'phase_started'; at: number; phaseId: string; round: number; participants: string[]; visibility: VisibilityMask }
  | { type: 'evidence_recorded'; at: number; receipt: EvidenceReceipt }
  | { type: 'claim_submitted'; at: number; claim: InternalClaimRecord; inference: InferenceReceipt; reservationId?: string }
  | { type: 'role_failed'; at: number; phaseId: string; roleId: string; error: string; reservationId?: string; costUsd?: number; tokens?: number }
  | { type: 'barrier_revealed'; at: number; phaseId: string; round: number; disclosedCount: number; distinctFamilies: ModelFamily[] }
  | { type: 'reorganization_applied'; at: number; rule: string; triggerPhaseId: string; targetPhaseId: string; action: 'skipped' | 'activated'; reason: string }
  | { type: 'minority_veto_triggered'; at: number; dossier: DissentDossier }
  | { type: 'docket_opened'; at: number; item: AdjudicationDocketItem }
  | { type: 'docket_resolved'; at: number; docketId: string; ruling: NonNullable<AdjudicationDocketItem['ruling']>; rationale: string }
  | { type: 'crystal_minted'; at: number; crystal: KnowledgeCrystal }
  | { type: 'crystal_cracked'; at: number; crystalId: string; reason: string; triggerReceiptId?: string }
  | { type: 'artifact_mutated'; at: number; artifactRef: string; expectedPin: string; observedPin: string }
  | { type: 'shadow_completed'; at: number; comparison: ShadowComparison }
  | { type: 'chaos_fault_injected'; at: number; roleId: string; faultKind: string; detail: string }
  | { type: 'certificate_issued'; at: number; certificate: OrganizationCertificate }
  | { type: 'run_canceled'; at: number; reason: string }

export type KernelCommand =
  | {
      type: 'dispatch_role'
      runId: string
      phaseId: string
      round: number
      role: RoleSpec
      reservation: BudgetReservation
      visibleClaims: DisclosedPeerView[]
      visibleReceipts: EvidenceReceipt[]
      relevantCrystals: KnowledgeCrystal[]
      relevantPrecedents: HumanPrecedent[]
      objective: string
      artifactRef: string
      versionPins: Record<string, string>
    }
  | {
      type: 'dispatch_shadow'
      runId: string
      baseline: ShadowBaselineSpec
      objective: string
      artifactRef: string
      versionPins: Record<string, string>
      maxUsd: number
      maxTokens: number
    }
  | {
      type: 'open_docket'
      runId: string
      item: AdjudicationDocketItem
    }
  | {
      type: 'emit_certificate'
      runId: string
      certificate: OrganizationCertificate
    }
  | {
      type: 'persist_crystals'
      orgId: string
      crystals: KnowledgeCrystal[]
    }

export type OrgState = {
  runId: string
  orgId: string
  spec: OrgSpec
  orgSpecHash: string
  objective: string
  artifactRef: string
  versionPins: Record<string, string>
  status: OrgRunStatus
  currentPhaseIndex: number
  round: number
  startedAt: number
  updatedAt: number
  sequence: number
  usage: BudgetUsage
  reservations: Record<string, BudgetReservation>
  inferenceReceipts: Record<string, InferenceReceipt>
  evidenceReceipts: Record<string, EvidenceReceipt>
  internalClaims: InternalClaimRecord[]
  disclosedByPhase: Record<string, DisclosedPeerView[]>
  phaseCompletedRoles: Record<string, string[]>
  phaseFailedRoles: Record<string, { roleId: string; error: string }[]>
  dissentDossiers: DissentDossier[]
  dockets: AdjudicationDocketItem[]
  crystals: KnowledgeCrystal[]
  precedents: HumanPrecedent[]
  reliabilityMatrix: ReliabilityEntry[]
  consecutiveFaults: number
  chaosDrills: { at: number; roleId: string; faultKind: string; detail: string }[]
  reorganizationHistory: { at: number; rule: string; triggerPhaseId: string; targetPhaseId: string; action: 'skipped' | 'activated'; reason: string }[]
  shadowComparison?: ShadowComparison
  certificate?: OrganizationCertificate
}
