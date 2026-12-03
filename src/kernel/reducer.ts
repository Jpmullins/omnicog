import {
  checkSeparationOfDuties,
  computeEffectiveSampleDiagnostic,
  evaluateMinorityVeto,
  isSubstantiatingRefutationReceipt,
} from './adjudicator.js'
import { emptyBudgetUsage, evaluateHardViability, reserveBudget, settleBudget } from './budget.js'
import {
  resolveEd25519PrivateKey,
  signCertificatePayload,
  verifyCertificateSignature,
  verifyCertificateWithPublicKey,
} from './crypto.js'
import {
  createPrecedentFromDocket,
  evaluateArtifactMutations,
  evaluateEpistemicContradictions,
  mintCrystal,
} from './memory.js'
import { evaluatePhaseReorganization } from './reorganization.js'
import { projectDisclosedViews } from './visibility.js'
import type {
  AdjudicationDocketItem,
  EvidenceReceipt,
  HumanPrecedent,
  KernelCommand,
  KnowledgeCrystal,
  OrganizationCertificate,
  OrgEvent,
  OrgSpec,
  OrgState,
  PhaseSpec,
  ReliabilityEntry,
} from './types.js'

export { signCertificatePayload, verifyCertificateSignature, verifyCertificateWithPublicKey }

const DEFAULT_RESERVE_USD = 0.05
const DEFAULT_RESERVE_TOKENS = 8_000
const TERMINAL_STATUSES = new Set<OrgState['status']>([
  'verified',
  'rejected',
  'escalated_dissent',
  'aborted_toctou',
  'budget_exhausted',
  'canceled',
])

export type ReduceOrgResult = {
  state: OrgState
  commands: KernelCommand[]
  auditEvents: OrgEvent[]
}

export function phaseRoundKey(phaseId: string, round: number): string {
  return phaseId + ':r' + round
}

function hasOpenDocket(state: OrgState): boolean {
  return state.status === 'awaiting_docket' || state.dockets.some(d => d.status === 'open')
}

export function createInitialOrgState(params: {
  runId: string
  orgId: string
  spec: OrgSpec
  orgSpecHash: string
  objective: string
  artifactRef: string
  versionPins: Record<string, string>
  crystals?: KnowledgeCrystal[]
  precedents?: HumanPrecedent[]
  reliabilityMatrix?: ReliabilityEntry[]
  startedAt: number
}): OrgState {
  return {
    runId: params.runId,
    orgId: params.orgId,
    spec: params.spec,
    orgSpecHash: params.orgSpecHash,
    objective: params.objective,
    artifactRef: params.artifactRef,
    versionPins: { ...params.versionPins },
    status: 'queued',
    currentPhaseIndex: 0,
    round: 1,
    startedAt: params.startedAt,
    updatedAt: params.startedAt,
    sequence: 0,
    usage: emptyBudgetUsage(),
    reservations: {},
    inferenceReceipts: {},
    evidenceReceipts: {},
    internalClaims: [],
    disclosedByPhase: {},
    phaseCompletedRoles: {},
    phaseFailedRoles: {},
    dissentDossiers: [],
    dockets: [],
    crystals: [...(params.crystals ?? [])],
    precedents: [...(params.precedents ?? [])],
    reliabilityMatrix: [...(params.reliabilityMatrix ?? [])],
    consecutiveFaults: 0,
    chaosDrills: [],
    reorganizationHistory: [],
  }
}

function buildPhaseDispatchCommands(
  state: OrgState,
  phase: PhaseSpec,
  at: number,
): { state: OrgState; commands: KernelCommand[]; auditEvents: OrgEvent[]; budgetExhausted: boolean; exhaustedReason?: string } {
  const commands: KernelCommand[] = []
  let reservations = { ...state.reservations }

  const priorClaims = state.internalClaims
  const allReceipts = Object.values(state.evidenceReceipts)
  const validCrystals = state.spec.memory.readVerifiedCrystals
    ? state.crystals.filter(c => c.status === 'valid')
    : []

  const perRoleReserveUsd = Math.min(
    DEFAULT_RESERVE_USD,
    state.spec.budget.maxUsd / Math.max(1, phase.participants.length * state.spec.phases.length * 2),
  )
  const perRoleReserveTokens = Math.min(
    DEFAULT_RESERVE_TOKENS,
    Math.max(100, Math.floor(state.spec.budget.maxTokens / Math.max(1, phase.participants.length * state.spec.phases.length * 2))),
  )

  const dispatchedParticipants: string[] = []
  for (const roleId of phase.participants) {
    const role = state.spec.roles.find(r => r.id === roleId)
    if (!role) continue

    const eligibleClaims = priorClaims.filter(claim => {
      if (phase.visibility === 'self_only') return claim.authorAgentId === role.id
      if (!phase.separationOfDuties && !phase.distinctFamilyFromAuthor) return true
      return checkSeparationOfDuties({
        authorId: claim.authorAgentId,
        authorFamily: claim.modelFamily,
        reviewer: role,
        separationOfDuties: phase.separationOfDuties,
        distinctFamilyFromAuthor: phase.distinctFamilyFromAuthor,
      }).allowed
    })

    const visibleClaims = projectDisclosedViews({
      claims: eligibleClaims,
      mask: phase.visibility,
      requestingAgentId: role.id,
      seedKey: state.runId + '|' + phase.id + '|' + state.round + '|' + role.id,
      maxPremiseChars: phase.maxPremiseChars,
      roster: state.spec.roles,
      receipts: state.evidenceReceipts,
    })

    const visibleReceipts: EvidenceReceipt[] = phase.visibility === 'self_only' ? [] : [...allReceipts]

    const resId = 'res-' + state.runId + '-' + phase.id + '-r' + state.round + '-' + role.id
    const resOutcome = reserveBudget({
      limits: state.spec.budget,
      usage: state.usage,
      reservations,
      id: resId,
      roleId: role.id,
      phaseId: phase.id,
      estimateUsd: perRoleReserveUsd,
      estimateTokens: perRoleReserveTokens,
      estimateToolCalls: role.tools === 'none' ? 0 : 1,
      at,
      elapsedWallClockMs: Math.max(0, at - state.startedAt),
    })

    if (!resOutcome.ok) {
      // Atomic rollback of any partial reservations created for this phase
      return {
        state,
        commands: [],
        auditEvents: [],
        budgetExhausted: true,
        exhaustedReason: resOutcome.reason,
      }
    }
    reservations = resOutcome.reservations
    dispatchedParticipants.push(role.id)
    commands.push({
      type: 'dispatch_role',
      runId: state.runId,
      phaseId: phase.id,
      round: state.round,
      role,
      reservation: resOutcome.reservation,
      visibleClaims,
      visibleReceipts,
      relevantCrystals: validCrystals,
      relevantPrecedents: [...state.precedents],
      objective: state.objective,
      artifactRef: state.artifactRef,
      versionPins: { ...state.versionPins },
    })
  }

  const auditEvents: OrgEvent[] = dispatchedParticipants.length > 0
    ? [{
        type: 'phase_started',
        at,
        phaseId: phase.id,
        round: state.round,
        participants: dispatchedParticipants,
        visibility: phase.visibility,
      }]
    : []

  return {
    state: { ...state, reservations, updatedAt: at },
    commands,
    auditEvents,
    budgetExhausted: false,
  }
}

function reconcileShadowComparison(state: OrgState, raw: OrgState['shadowComparison']): OrgState['shadowComparison'] {
  if (!raw) return undefined
  const failedReceipts = Object.values(state.evidenceReceipts).filter(r => !r.passed && !r.oracleIntegrityFlag).length
  const refutations = state.internalClaims.filter(c => c.stance === 'refute').length
  const collectiveDefectsFound = Math.max(failedReceipts, refutations)
  return {
    ...raw,
    collectiveDefectsFound,
    deltaCostUsd: Number((state.usage.usd - raw.costUsd).toFixed(8)),
    deltaDefects: collectiveDefectsFound - raw.defectsFound,
  }
}

function finalizeRun(
  state: OrgState,
  verdict: OrganizationCertificate['verdict'],
  summary: string,
  at: number,
  signingSecret: string,
  priorCommands: KernelCommand[] = [],
  priorAuditEvents: OrgEvent[] = [],
): ReduceOrgResult {
  const families = [...new Set(state.internalClaims.map(c => c.modelFamily))]
  const skippedPhaseIds = new Set(
    state.reorganizationHistory.filter(r => r.action === 'skipped').map(r => r.targetPhaseId),
  )
  const totalExpected = state.spec.phases
    .filter(p => !skippedPhaseIds.has(p.id))
    .reduce((sum, p) => sum + p.participants.length, 0)
  const failedList = Object.values(state.phaseFailedRoles).flat()
  const completedCount = Object.values(state.phaseCompletedRoles).reduce((sum, list) => sum + list.length, 0)

  const degradedQuorum = failedList.length > 0
    ? {
        expectedParticipants: Math.max(1, totalExpected),
        completedParticipants: completedCount,
        failedRoleIds: [...new Set(failedList.map(f => f.roleId))],
        reason: failedList.map(f => f.roleId + ': ' + f.error).join('; ').slice(0, 400),
      }
    : undefined

  const n = state.internalClaims.length
  const priorMeanRho = families.length >= 3 ? 0.18 : families.length === 2 ? 0.35 : 0.72
  const effectiveIndependentVotes = computeEffectiveSampleDiagnostic(n, priorMeanRho)

  const reconciledShadow = reconcileShadowComparison(state, state.shadowComparison)
  const keyMeta = resolveEd25519PrivateKey(signingSecret)
  const certBody: Omit<OrganizationCertificate, 'signature'> = {
    runId: state.runId,
    orgId: state.orgId,
    orgSpecHash: state.orgSpecHash,
    artifactRef: state.artifactRef,
    versionPins: { ...state.versionPins },
    verdict,
    summary,
    distinctModelFamilies: families,
    degradedQuorum,
    effectiveIndependentVotes,
    unresolvedMinorityReports: state.dissentDossiers.filter(d => d.status === 'open').map(d => d.id),
    evidenceReceiptIds: Object.keys(state.evidenceReceipts),
    totalUsage: { ...state.usage },
    shadowComparison: reconciledShadow,
    issuedAt: at,
    expiresAt: at + 30 * 24 * 60 * 60 * 1000,
    signingKeyId: keyMeta.keyId,
    signatureAlgorithm: 'ed25519',
    issuerPublicKeyPem: keyMeta.publicKeyPem,
  }
  const certificate: OrganizationCertificate = {
    ...certBody,
    signature: signCertificatePayload(certBody, signingSecret),
  }

  const commands: KernelCommand[] = [...priorCommands, { type: 'emit_certificate', runId: state.runId, certificate }]
  const auditEvents: OrgEvent[] = [...priorAuditEvents, { type: 'certificate_issued', at, certificate }]
  let nextCrystals = [...state.crystals]

  if (verdict === 'verified' && state.spec.memory.writeGate === 'verified_certificate_only') {
    const existingIds = new Set(nextCrystals.map(c => c.id))
    const newCrystals: KnowledgeCrystal[] = []
    for (const claim of state.internalClaims) {
      if ((claim.stance === 'support' || claim.stance === 'propose') && claim.evidenceReceiptIds.length > 0) {
        const validReceiptIds = claim.evidenceReceiptIds.filter(id => {
          const rec = state.evidenceReceipts[id]
          return Boolean(rec && rec.passed && !rec.oracleIntegrityFlag)
        })
        if (validReceiptIds.length > 0) {
          const crystal = mintCrystal({
            orgId: state.orgId,
            sourceRunId: state.runId,
            scopeRef: claim.scopeRef,
            claimPredicate: claim.neutralPremise,
            pinnedArtifactHashes: state.versionPins,
            evidenceReceiptIds: validReceiptIds,
            at,
          })
          if (!existingIds.has(crystal.id)) {
            existingIds.add(crystal.id)
            newCrystals.push(crystal)
            auditEvents.push({ type: 'crystal_minted', at, crystal })
          }
        }
      }
    }
    if (newCrystals.length > 0) {
      nextCrystals = [...nextCrystals, ...newCrystals]
      commands.push({ type: 'persist_crystals', orgId: state.orgId, crystals: newCrystals })
    }
  }

  return {
    state: {
      ...state,
      status: verdict,
      reservations: {},
      crystals: nextCrystals,
      shadowComparison: reconciledShadow,
      certificate,
      updatedAt: at,
    },
    commands,
    auditEvents,
  }
}

function proceedAfterBarrier(
  state: OrgState,
  phase: PhaseSpec,
  at: number,
  signingSecret: string,
  options: {
    skipMinorityVetoCheck?: boolean
    skipViabilityCheck?: boolean
    priorCommands?: KernelCommand[]
    priorAuditEvents?: OrgEvent[]
  } = {},
): ReduceOrgResult {
  const key = phaseRoundKey(phase.id, state.round)
  const completed = state.phaseCompletedRoles[key] ?? []
  const failed = state.phaseFailedRoles[key] ?? []
  const settled = new Set([...completed, ...failed.map(f => f.roleId)])
  const priorCommands = options.priorCommands ?? []
  const priorAuditEvents = options.priorAuditEvents ?? []

  if (settled.size < phase.participants.length) {
    return { state, commands: priorCommands, auditEvents: priorAuditEvents }
  }

  const phaseClaims = state.internalClaims.filter(c => c.phaseId === phase.id && c.round === state.round)
  const completedFamilies = [...new Set(phaseClaims.map(c => c.modelFamily))]

  if (
    completed.length === 0 ||
    (state.spec.adjudication.degradedQuorumPolicy === 'fail_closed' &&
      failed.length > 0 &&
      completedFamilies.length < Math.min(phase.participants.length, state.spec.adjudication.minDistinctFamilies))
  ) {
    return finalizeRun(
      state,
      'rejected',
      'Quorum failed in phase ' + phase.id + ': insufficient distinct model families completed.',
      at,
      signingSecret,
      priorCommands,
      priorAuditEvents,
    )
  }

  const auditEvents: OrgEvent[] = [...priorAuditEvents]
  const commands: KernelCommand[] = [...priorCommands]

  // Project and record anonymized barrier reveal views once per phase/round
  let disclosed = state.disclosedByPhase[key]
  let nextState = state
  if (!disclosed) {
    const revealMask = phase.visibility === 'checked_evidence_packets' || phase.visibility === 'evidence_receipts_only'
      ? phase.visibility
      : 'anonymized_peer_claims'
    disclosed = projectDisclosedViews({
      claims: phaseClaims,
      mask: revealMask,
      requestingAgentId: '__barrier__',
      seedKey: state.runId + '|' + phase.id + '|' + state.round,
      maxPremiseChars: phase.maxPremiseChars,
      roster: state.spec.roles,
      receipts: state.evidenceReceipts,
    })
    nextState = {
      ...state,
      disclosedByPhase: { ...state.disclosedByPhase, [key]: disclosed, [phase.id]: disclosed },
      updatedAt: at,
    }
    auditEvents.push({
      type: 'barrier_revealed',
      at,
      phaseId: phase.id,
      round: state.round,
      disclosedCount: disclosed.length,
      distinctFamilies: completedFamilies,
    })
  }

  // Evaluate Minority-Truth Veto after falsification or adjudication phases
  if (!options.skipMinorityVetoCheck && (phase.mode === 'adversarial_falsify' || phase.mode === 'adjudicate')) {
    const existingDossierIds = new Set(nextState.dissentDossiers.map(d => d.id))
    const allDisclosed = Object.values(nextState.disclosedByPhase).flat()
    const veto = evaluateMinorityVeto({
      runId: nextState.runId,
      phaseId: phase.id,
      claims: nextState.internalClaims,
      disclosedViews: allDisclosed,
      receipts: nextState.evidenceReceipts,
      policy: nextState.spec.adjudication,
      existingDossierIds,
      at,
    })
    if (veto.triggered && veto.dossiers.length > 0) {
      const nextDossiers = [...nextState.dissentDossiers, ...veto.dossiers]
      const nextDockets = [...nextState.dockets]
      const newDocketCommands: KernelCommand[] = []
      for (const dossier of veto.dossiers) {
        auditEvents.push({ type: 'minority_veto_triggered', at, dossier })
        if (nextState.spec.adjudication.minorityVeto.escalateToHumanDocket) {
          const docketItem: AdjudicationDocketItem = {
            id: 'docket-' + nextState.runId + '-' + (nextDockets.length + 1),
            runId: nextState.runId,
            reason: 'minority_veto',
            summary: 'Minority-Truth Veto triggered in ' + phase.title + ': ' + dossier.summary,
            dissentDossierId: dossier.id,
            evidenceReceiptIds: dossier.counterexampleReceiptIds,
            status: 'open',
            createdAt: at,
          }
          nextDockets.push(docketItem)
          auditEvents.push({ type: 'docket_opened', at, item: docketItem })
          newDocketCommands.push({ type: 'open_docket', runId: nextState.runId, item: docketItem })
        }
      }
      nextState = {
        ...nextState,
        dissentDossiers: nextDossiers,
        dockets: nextDockets,
        status: newDocketCommands.length > 0 ? 'awaiting_docket' : nextState.status,
      }
      if (newDocketCommands.length > 0) {
        return { state: nextState, commands: [...commands, ...newDocketCommands], auditEvents }
      }
    }
  }

  // Evaluate hard viability before launching next phase
  if (!options.skipViabilityCheck) {
    const viability = evaluateHardViability(nextState.spec.viability, nextState, at)
    if (!viability.hardViable) {
      const docketItem: AdjudicationDocketItem = {
        id: 'docket-' + nextState.runId + '-' + (nextState.dockets.length + 1),
        runId: nextState.runId,
        reason: 'viability_breach',
        summary: 'Hard viability ceiling breached: ' + viability.breaches.join(' '),
        evidenceReceiptIds: [],
        status: 'open',
        createdAt: at,
      }
      auditEvents.push({ type: 'docket_opened', at, item: docketItem })
      return {
        state: { ...nextState, status: 'awaiting_docket', dockets: [...nextState.dockets, docketItem] },
        commands: [...commands, { type: 'open_docket', runId: nextState.runId, item: docketItem }],
        auditEvents,
      }
    }
  }

  // Bounded phase-boundary charter reorganization (head-pinned & auditable)
  const reorg = evaluatePhaseReorganization(nextState, phase, phaseClaims, at)
  if (reorg.event) {
    auditEvents.push(reorg.event)
    nextState = {
      ...nextState,
      reorganizationHistory: [
        ...nextState.reorganizationHistory,
        {
          at: reorg.event.at,
          rule: reorg.event.rule,
          triggerPhaseId: reorg.event.triggerPhaseId,
          targetPhaseId: reorg.event.targetPhaseId,
          action: reorg.event.action,
          reason: reorg.event.reason,
        },
      ],
    }
  }
  const skippedIds = new Set<string>([
    ...reorg.skipPhaseIds,
    ...nextState.reorganizationHistory.filter(r => r.action === 'skipped').map(r => r.targetPhaseId),
  ])

  // Advance to next non-skipped phase OR finalize run
  let nextIndex = nextState.currentPhaseIndex + 1
  while (nextIndex < nextState.spec.phases.length && skippedIds.has(nextState.spec.phases[nextIndex].id)) {
    nextIndex += 1
  }
  if (nextIndex < nextState.spec.phases.length) {
    const nextPhase = nextState.spec.phases[nextIndex]
    const progressed: OrgState = {
      ...nextState,
      currentPhaseIndex: nextIndex,
      usage: { ...nextState.usage, rounds: nextState.usage.rounds + 1 },
    }
    const dispatched = buildPhaseDispatchCommands(progressed, nextPhase, at)
    if (dispatched.budgetExhausted) {
      const verdict = nextState.spec.budget.onExhaust === 'halt_fail' ? 'budget_exhausted' : 'escalated_dissent'
      return finalizeRun(
        dispatched.state,
        verdict,
        'Budget ceiling reached before phase ' + nextPhase.id + ': ' + (dispatched.exhaustedReason ?? 'cap exceeded'),
        at,
        signingSecret,
        commands,
        auditEvents,
      )
    }
    return {
      state: dispatched.state,
      commands: [...commands, ...dispatched.commands],
      auditEvents: [...auditEvents, ...dispatched.auditEvents],
    }
  }

  // All phases completed — determine terminal verdict respecting executive rulings and substantiating receipts
  const overruledClaimIds = new Set(
    nextState.dissentDossiers
      .filter(d => d.status === 'resolved_majority_upheld' || d.status === 'human_adjudicated')
      .map(d => d.minorityClaimId),
  )
  const openDissent = nextState.dissentDossiers.some(d => d.status === 'open')
  const anySubstantiatedRefutation = nextState.internalClaims.some(claim => {
    if (claim.stance !== 'refute' || overruledClaimIds.has(claim.claimId)) return false
    const attached = [
      ...(claim.reproducerReceiptId ? [claim.reproducerReceiptId] : []),
      ...claim.evidenceReceiptIds,
    ]
    return attached.some(id => {
      const rec = nextState.evidenceReceipts[id]
      return Boolean(rec && isSubstantiatingRefutationReceipt(rec))
    })
  })
  const allRejected = phaseClaims.length > 0 && phaseClaims.every(c => c.stance === 'refute' && !overruledClaimIds.has(c.claimId))
  const verdict: OrganizationCertificate['verdict'] = allRejected
    ? 'rejected'
    : openDissent || anySubstantiatedRefutation
      ? 'escalated_dissent'
      : 'verified'

  const summary = verdict === 'verified'
    ? 'Verified across ' + completedFamilies.length + ' model family(ies) with ' + Object.keys(nextState.evidenceReceipts).length + ' evidence receipt(s).'
    : verdict === 'rejected'
      ? 'Rejected after adversarial falsification and adjudication.'
      : 'Completed with preserved minority dissent requiring review.'

  return finalizeRun(nextState, verdict, summary, at, signingSecret, commands, auditEvents)
}

export function reduceOrg(
  state: OrgState,
  event: OrgEvent,
  signingSecret: string,
): ReduceOrgResult {
  resolveEd25519PrivateKey(signingSecret)
  const baseState: OrgState = {
    ...state,
    sequence: state.sequence + 1,
    updatedAt: event.at,
  }

  if (TERMINAL_STATUSES.has(state.status) && event.type !== 'shadow_completed') {
    return { state: baseState, commands: [], auditEvents: [] }
  }

  switch (event.type) {
    case 'run_started': {
      let started: OrgState = {
        ...baseState,
        objective: event.objective,
        artifactRef: event.artifactRef,
        versionPins: { ...event.versionPins },
        status: 'running',
        startedAt: event.at,
        currentPhaseIndex: 0,
        round: 1,
        usage: { ...baseState.usage, rounds: 1 },
      }
      const priorCommands: KernelCommand[] = []
      const priorAuditEvents: OrgEvent[] = []

      // Dual Invalidation Path 1: check bit-level artifact mutations against loaded Knowledge Crystals at run start
      if (started.spec.memory.invalidateOnArtifactMutation && started.crystals.length > 0) {
        const mut = evaluateArtifactMutations(started.crystals, started.versionPins, event.at)
        if (mut.crackedIds.length > 0) {
          started = { ...started, crystals: mut.crystals }
          const crackedSet = new Set(mut.crackedIds)
          const crackedCrystals = mut.crystals.filter(c => crackedSet.has(c.id))
          priorCommands.push({ type: 'persist_crystals', orgId: started.orgId, crystals: crackedCrystals })
          for (const crystal of crackedCrystals) {
            priorAuditEvents.push({
              type: 'crystal_cracked',
              at: event.at,
              crystalId: crystal.id,
              reason: crystal.invalidationReason ?? 'Source Mutated',
            })
          }
        }
      }

      const firstPhase = started.spec.phases[0]
      const dispatched = buildPhaseDispatchCommands(started, firstPhase, event.at)
      if (dispatched.budgetExhausted) {
        const verdict = started.spec.budget.onExhaust === 'halt_fail' ? 'budget_exhausted' : 'escalated_dissent'
        return finalizeRun(
          dispatched.state,
          verdict,
          'Budget ceiling reached before initial phase ' + firstPhase.id + ': ' + (dispatched.exhaustedReason ?? 'cap exceeded'),
          event.at,
          signingSecret,
          priorCommands,
          priorAuditEvents,
        )
      }

      const commands: KernelCommand[] = [...priorCommands, ...dispatched.commands]
      if (started.spec.shadowBaseline?.enabled) {
        commands.push({
          type: 'dispatch_shadow',
          runId: started.runId,
          baseline: started.spec.shadowBaseline,
          objective: started.objective,
          artifactRef: started.artifactRef,
          versionPins: { ...started.versionPins },
          maxUsd: started.spec.budget.maxUsd,
          maxTokens: started.spec.budget.maxTokens,
        })
      }
      return {
        state: dispatched.state,
        commands,
        auditEvents: [...priorAuditEvents, ...dispatched.auditEvents],
      }
    }

    case 'evidence_recorded': {
      const nextReceipts = { ...baseState.evidenceReceipts, [event.receipt.id]: event.receipt }
      let nextState: OrgState = {
        ...baseState,
        evidenceReceipts: nextReceipts,
        usage: { ...baseState.usage, toolCalls: baseState.usage.toolCalls + 1 },
      }

      // Automatic TOCTOU pin verification if receipt targets a pinned artifact whose versionPin drifted
      if (
        Object.hasOwn(nextState.versionPins, event.receipt.artifactRef) &&
        nextState.versionPins[event.receipt.artifactRef] !== event.receipt.versionPin
      ) {
        const expectedPin = nextState.versionPins[event.receipt.artifactRef]
        const mutationEvent: OrgEvent = {
          type: 'artifact_mutated',
          at: event.at,
          artifactRef: event.receipt.artifactRef,
          expectedPin,
          observedPin: event.receipt.versionPin,
        }
        return finalizeRun(
          nextState,
          'aborted_toctou',
          'Aborted due to TOCTOU versionPin mismatch on ' + event.receipt.artifactRef + ' (expected ' + expectedPin + ', observed ' + event.receipt.versionPin + ').',
          event.at,
          signingSecret,
          [],
          [mutationEvent],
        )
      }

      if (event.receipt.oracleIntegrityFlag && nextState.spec.adjudication.oracleIntegrityEscalation) {
        const docketItem: AdjudicationDocketItem = {
          id: 'docket-' + nextState.runId + '-' + (nextState.dockets.length + 1),
          runId: nextState.runId,
          reason: 'oracle_integrity_alert',
          summary: 'Oracle integrity violation detected (' + event.receipt.oracleIntegrityFlag + ') on receipt ' + event.receipt.id,
          evidenceReceiptIds: [event.receipt.id],
          status: 'open',
          createdAt: event.at,
        }
        nextState = {
          ...nextState,
          status: 'awaiting_docket',
          dockets: [...nextState.dockets, docketItem],
        }
        return {
          state: nextState,
          commands: [{ type: 'open_docket', runId: nextState.runId, item: docketItem }],
          auditEvents: [{ type: 'docket_opened', at: event.at, item: docketItem }],
        }
      }
      return { state: nextState, commands: [], auditEvents: [] }
    }

    case 'claim_submitted': {
      const targetPhase = baseState.spec.phases.find(p => p.id === event.claim.phaseId)
      if (!targetPhase || !targetPhase.participants.includes(event.claim.authorAgentId)) {
        return { state: baseState, commands: [], auditEvents: [] }
      }
      if (baseState.internalClaims.some(c => c.claimId === event.claim.claimId)) {
        return { state: baseState, commands: [], auditEvents: [] }
      }

      const key = phaseRoundKey(event.claim.phaseId, event.claim.round)
      const prevCompleted = baseState.phaseCompletedRoles[key] ?? []
      const prevFailed = baseState.phaseFailedRoles[key] ?? []
      if (prevCompleted.includes(event.claim.authorAgentId) || prevFailed.some(f => f.roleId === event.claim.authorAgentId)) {
        return { state: baseState, commands: [], auditEvents: [] }
      }

      const settled = settleBudget({
        usage: baseState.usage,
        reservations: baseState.reservations,
        reservationId: event.reservationId,
        actualUsd: event.inference.costUsd,
        inputTokens: event.inference.inputTokens,
        outputTokens: event.inference.outputTokens,
        reasoningTokens: event.inference.reasoningTokens,
        cachedTokens: event.inference.cachedTokens,
        activeFlops: event.inference.estimatedFlops,
        wallClockMs: Math.max(0, event.at - baseState.startedAt),
      })

      const priorCommands: KernelCommand[] = []
      const priorAuditEvents: OrgEvent[] = []
      let nextCrystals = baseState.crystals

      if (baseState.spec.memory.invalidateOnEpistemicContradiction && nextCrystals.length > 0) {
        const attachedIds = [
          ...(event.claim.reproducerReceiptId ? [event.claim.reproducerReceiptId] : []),
          ...event.claim.evidenceReceiptIds,
        ]
        const claimReceipts = [...new Set(attachedIds)]
          .map(id => baseState.evidenceReceipts[id])
          .filter((r): r is EvidenceReceipt => Boolean(r))
        const contradictionCheck = evaluateEpistemicContradictions(nextCrystals, event.claim, claimReceipts, event.at)
        if (contradictionCheck.crackedIds.length > 0) {
          nextCrystals = contradictionCheck.crystals
          const crackedSet = new Set(contradictionCheck.crackedIds)
          const crackedCrystals = nextCrystals.filter(c => crackedSet.has(c.id))
          priorCommands.push({ type: 'persist_crystals', orgId: baseState.orgId, crystals: crackedCrystals })
          for (const crystal of crackedCrystals) {
            priorAuditEvents.push({
              type: 'crystal_cracked',
              at: event.at,
              crystalId: crystal.id,
              reason: crystal.invalidationReason ?? 'Epistemic Contradiction',
              triggerReceiptId: claimReceipts[0]?.id,
            })
          }
        }
      }

      const nextState: OrgState = {
        ...baseState,
        usage: settled.usage,
        reservations: settled.reservations,
        inferenceReceipts: { ...baseState.inferenceReceipts, [event.inference.requestId]: event.inference },
        internalClaims: [...baseState.internalClaims, event.claim],
        phaseCompletedRoles: { ...baseState.phaseCompletedRoles, [key]: [...prevCompleted, event.claim.authorAgentId] },
        crystals: nextCrystals,
        consecutiveFaults: 0,
      }

      // If awaiting human adjudication docket, record claim & settle reservation but freeze phase progression
      if (hasOpenDocket(nextState)) {
        return { state: nextState, commands: priorCommands, auditEvents: priorAuditEvents }
      }

      const activePhase = nextState.spec.phases[nextState.currentPhaseIndex]
      if (!activePhase || activePhase.id !== event.claim.phaseId || event.claim.round !== nextState.round) {
        return { state: nextState, commands: priorCommands, auditEvents: priorAuditEvents }
      }
      return proceedAfterBarrier(nextState, activePhase, event.at, signingSecret, {
        priorCommands,
        priorAuditEvents,
      })
    }

    case 'role_failed': {
      const targetPhase = baseState.spec.phases.find(p => p.id === event.phaseId)
      if (!targetPhase || !targetPhase.participants.includes(event.roleId)) {
        return { state: baseState, commands: [], auditEvents: [] }
      }

      const key = phaseRoundKey(event.phaseId, baseState.round)
      const prevCompleted = baseState.phaseCompletedRoles[key] ?? []
      const prevFailed = baseState.phaseFailedRoles[key] ?? []
      if (prevCompleted.includes(event.roleId) || prevFailed.some(f => f.roleId === event.roleId)) {
        return { state: baseState, commands: [], auditEvents: [] }
      }

      const settled = settleBudget({
        usage: baseState.usage,
        reservations: baseState.reservations,
        reservationId: event.reservationId,
        actualUsd: event.costUsd ?? 0,
        inputTokens: event.tokens ?? 0,
        outputTokens: 0,
        wallClockMs: Math.max(0, event.at - baseState.startedAt),
      })

      const nextState: OrgState = {
        ...baseState,
        usage: settled.usage,
        reservations: settled.reservations,
        phaseFailedRoles: {
          ...baseState.phaseFailedRoles,
          [key]: [...prevFailed, { roleId: event.roleId, error: event.error }],
        },
        consecutiveFaults: baseState.consecutiveFaults + 1,
      }

      if (hasOpenDocket(nextState)) {
        return { state: nextState, commands: [], auditEvents: [] }
      }

      const activePhase = nextState.spec.phases[nextState.currentPhaseIndex]
      if (!activePhase || activePhase.id !== event.phaseId) {
        return { state: nextState, commands: [], auditEvents: [] }
      }
      return proceedAfterBarrier(nextState, activePhase, event.at, signingSecret)
    }

    case 'artifact_mutated': {
      return finalizeRun(
        baseState,
        'aborted_toctou',
        'Aborted due to TOCTOU mutation on ' + event.artifactRef + ' (expected ' + event.expectedPin + ', observed ' + event.observedPin + ').',
        event.at,
        signingSecret,
      )
    }

    case 'docket_resolved': {
      const target = baseState.dockets.find(d => d.id === event.docketId)
      if (!target || target.status === 'resolved') return { state: baseState, commands: [], auditEvents: [] }

      const nextDockets: AdjudicationDocketItem[] = baseState.dockets.map(d =>
        d.id === event.docketId
          ? { ...d, status: 'resolved', ruling: event.ruling, rationale: event.rationale, resolvedAt: event.at }
          : d,
      )
      const nextDossiers = baseState.dissentDossiers.map(dossier => {
        if (dossier.id !== target.dissentDossierId) return dossier
        const nextStatus = event.ruling === 'uphold_minority' || event.ruling === 'reject_artifact'
          ? 'resolved_minority_won' as const
          : event.ruling === 'uphold_majority'
            ? 'resolved_majority_upheld' as const
            : 'human_adjudicated' as const
        return { ...dossier, status: nextStatus, resolutionNote: event.rationale, updatedAt: event.at }
      })
      const precedent = createPrecedentFromDocket(
        baseState.orgId,
        target,
        baseState.artifactRef,
        event.ruling,
        event.rationale,
        event.at,
      )

      const remainingOpen = nextDockets.some(d => d.status === 'open')
      const resolvedState: OrgState = {
        ...baseState,
        status: remainingOpen ? 'awaiting_docket' : 'running',
        dockets: nextDockets,
        dissentDossiers: nextDossiers,
        precedents: [...baseState.precedents, precedent],
      }

      if (event.ruling === 'reject_artifact' || event.ruling === 'uphold_minority') {
        return finalizeRun(
          resolvedState,
          'rejected',
          'Executive adjudication upheld minority/rejection: ' + event.rationale,
          event.at,
          signingSecret,
        )
      }

      // If other open dockets still remain, stay paused until all dockets are resolved
      if (remainingOpen) {
        return { state: resolvedState, commands: [], auditEvents: [] }
      }

      // Resume current phase if still waiting for in-flight siblings; otherwise proceed past barrier
      const activePhase = resolvedState.spec.phases[resolvedState.currentPhaseIndex]
      if (!activePhase) {
        return finalizeRun(
          resolvedState,
          'verified',
          'Verified following executive adjudication ruling: ' + event.rationale,
          event.at,
          signingSecret,
        )
      }
      return proceedAfterBarrier(resolvedState, activePhase, event.at, signingSecret, {
        skipMinorityVetoCheck: target.reason === 'minority_veto',
        skipViabilityCheck: target.reason === 'viability_breach',
      })
    }

    case 'shadow_completed': {
      const reconciled = reconcileShadowComparison(baseState, event.comparison)!
      const nextState: OrgState = {
        ...baseState,
        shadowComparison: reconciled,
      }
      if (nextState.certificate) {
        const { signature: _old, ...rest } = nextState.certificate
        const keyMeta = resolveEd25519PrivateKey(signingSecret)
        const updatedBody = {
          ...rest,
          shadowComparison: reconciled,
          signingKeyId: keyMeta.keyId,
          signatureAlgorithm: 'ed25519' as const,
          issuerPublicKeyPem: keyMeta.publicKeyPem,
        }
        const reSigned: OrganizationCertificate = {
          ...updatedBody,
          signature: signCertificatePayload(updatedBody, signingSecret),
        }
        return {
          state: { ...nextState, certificate: reSigned },
          commands: [{ type: 'emit_certificate', runId: nextState.runId, certificate: reSigned }],
          auditEvents: [{ type: 'certificate_issued', at: event.at, certificate: reSigned }],
        }
      }
      return { state: nextState, commands: [], auditEvents: [] }
    }

    case 'chaos_fault_injected': {
      return {
        state: {
          ...baseState,
          chaosDrills: [...baseState.chaosDrills, { at: event.at, roleId: event.roleId, faultKind: event.faultKind, detail: event.detail }],
        },
        commands: [],
        auditEvents: [],
      }
    }

    case 'reorganization_applied': {
      // Derived audit event (like phase_started / barrier_revealed); re-derived deterministically during replay.
      return { state: baseState, commands: [], auditEvents: [] }
    }

    case 'run_canceled': {
      return finalizeRun(baseState, 'canceled', 'Run canceled: ' + event.reason, event.at, signingSecret)
    }

    default:
      return { state: baseState, commands: [], auditEvents: [] }
  }
}
