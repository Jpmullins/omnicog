import { createHmac } from 'node:crypto'
import { checkSeparationOfDuties, computeEffectiveSampleDiagnostic, evaluateMinorityVeto } from './adjudicator.js'
import { emptyBudgetUsage, evaluateHardViability, reserveBudget, settleBudget } from './budget.js'
import { createPrecedentFromDocket, evaluateEpistemicContradictions, mintCrystal } from './memory.js'
import { canonicalJson } from './spec.js'
import { projectDisclosedViews } from './visibility.js'
import type {
  AdjudicationDocketItem,
  EvidenceReceipt,
  HumanPrecedent,
  KernelCommand,
  KnowledgeCrystal,
  ModelFamily,
  OrganizationCertificate,
  OrgEvent,
  OrgSpec,
  OrgState,
  PhaseSpec,
  ReliabilityEntry,
} from './types.js'

const DEFAULT_RESERVE_USD = 0.05
const DEFAULT_RESERVE_TOKENS = 8_000

export function signCertificatePayload(
  payload: Omit<OrganizationCertificate, 'signature'>,
  signingSecret: string,
): string {
  return createHmac('sha256', signingSecret).update(canonicalJson(payload), 'utf8').digest('hex')
}

export function verifyCertificateSignature(cert: OrganizationCertificate, signingSecret: string): boolean {
  const { signature, ...rest } = cert
  return signCertificatePayload(rest, signingSecret) === signature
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
  }
}

function buildPhaseDispatchCommands(
  state: OrgState,
  phase: PhaseSpec,
  at: number,
): { state: OrgState; commands: KernelCommand[]; budgetExhausted: boolean } {
  const commands: KernelCommand[] = []
  let reservations = { ...state.reservations }
  let budgetExhausted = false

  const priorClaims = state.internalClaims
  const allReceipts = Object.values(state.evidenceReceipts)
  const validCrystals = state.spec.memory.readVerifiedCrystals
    ? state.crystals.filter(c => c.status === 'valid')
    : []

  const perRoleReserveUsd = Math.min(DEFAULT_RESERVE_USD, state.spec.budget.maxUsd / Math.max(1, phase.participants.length * state.spec.phases.length * 2))
  const perRoleReserveTokens = Math.min(DEFAULT_RESERVE_TOKENS, Math.max(100, Math.floor(state.spec.budget.maxTokens / Math.max(1, phase.participants.length * state.spec.phases.length * 2))))

  for (const roleId of phase.participants) {
    const role = state.spec.roles.find(r => r.id === roleId)
    if (!role) continue

    // Filter peer claims strictly through Separation-of-Duties + Visibility Mask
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
    })

    const visibleReceipts: EvidenceReceipt[] = phase.visibility === 'self_only'
      ? []
      : allReceipts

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
      budgetExhausted = true
      break
    }
    reservations = resOutcome.reservations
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
      relevantPrecedents: state.precedents,
      objective: state.objective,
      artifactRef: state.artifactRef,
      versionPins: state.versionPins,
    })
  }

  return {
    state: { ...state, reservations, updatedAt: at },
    commands,
    budgetExhausted,
  }
}

function finalizeRun(
  state: OrgState,
  verdict: OrganizationCertificate['verdict'],
  summary: string,
  at: number,
  signingSecret: string,
): { state: OrgState; commands: KernelCommand[] } {
  const families = [...new Set(state.internalClaims.map(c => c.modelFamily))]
  const totalExpected = state.spec.phases.reduce((sum, p) => sum + p.participants.length, 0)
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

  // Estimate diagnostic n_eff: higher diversity across distinct model families lowers default prior correlation
  const n = Math.max(1, state.internalClaims.length)
  const priorMeanRho = families.length >= 3 ? 0.18 : families.length === 2 ? 0.35 : 0.72
  const effectiveIndependentVotes = computeEffectiveSampleDiagnostic(n, priorMeanRho)

  const certBody: Omit<OrganizationCertificate, 'signature'> = {
    runId: state.runId,
    orgId: state.orgId,
    orgSpecHash: state.orgSpecHash,
    artifactRef: state.artifactRef,
    versionPins: state.versionPins,
    verdict,
    summary,
    distinctModelFamilies: families,
    degradedQuorum,
    effectiveIndependentVotes,
    unresolvedMinorityReports: state.dissentDossiers.filter(d => d.status === 'open').map(d => d.id),
    evidenceReceiptIds: Object.keys(state.evidenceReceipts),
    totalUsage: state.usage,
    shadowComparison: state.shadowComparison,
    issuedAt: at,
    expiresAt: at + 30 * 24 * 60 * 60 * 1000,
    signingKeyId: 'cie-kernel-hmac-v1',
  }
  const certificate: OrganizationCertificate = {
    ...certBody,
    signature: signCertificatePayload(certBody, signingSecret),
  }

  const commands: KernelCommand[] = [{ type: 'emit_certificate', runId: state.runId, certificate }]
  let nextCrystals = [...state.crystals]

  // Write-gate: only mint Knowledge Crystals when verdict === 'verified' AND receipts exist
  if (verdict === 'verified' && state.spec.memory.writeGate === 'verified_certificate_only') {
    const newCrystals: KnowledgeCrystal[] = []
    for (const claim of state.internalClaims) {
      if ((claim.stance === 'support' || claim.stance === 'propose') && claim.evidenceReceiptIds.length > 0) {
        const validReceiptIds = claim.evidenceReceiptIds.filter(id => Boolean(state.evidenceReceipts[id]))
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
          newCrystals.push(crystal)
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
      certificate,
      updatedAt: at,
    },
    commands,
  }
}

function advancePhaseIfBarrierComplete(
  state: OrgState,
  phase: PhaseSpec,
  at: number,
  signingSecret: string,
): { state: OrgState; commands: KernelCommand[] } {
  const completed = state.phaseCompletedRoles[phase.id] ?? []
  const failed = state.phaseFailedRoles[phase.id] ?? []
  const settledCount = completed.length + failed.length
  if (settledCount < phase.participants.length) {
    return { state, commands: [] }
  }

  // Barrier complete! Check degraded quorum policy
  const phaseClaims = state.internalClaims.filter(c => c.phaseId === phase.id && c.round === state.round)
  const completedFamilies = [...new Set(phaseClaims.map(c => c.modelFamily))]

  if (
    completed.length === 0 ||
    (state.spec.adjudication.degradedQuorumPolicy === 'fail_closed' &&
      failed.length > 0 &&
      completedFamilies.length < Math.min(phase.participants.length, state.spec.adjudication.minDistinctFamilies))
  ) {
    return finalizeRun(state, 'rejected', 'Quorum failed in phase ' + phase.id + ': insufficient distinct model families completed.', at, signingSecret)
  }

  // Project and record anonymized barrier reveal views for auditability
  const disclosed = projectDisclosedViews({
    claims: phaseClaims,
    mask: 'anonymized_peer_claims',
    requestingAgentId: '__barrier__',
    seedKey: state.runId + '|' + phase.id + '|' + state.round,
    maxPremiseChars: phase.maxPremiseChars,
  })
  let nextState: OrgState = {
    ...state,
    disclosedByPhase: { ...state.disclosedByPhase, [phase.id]: disclosed },
    updatedAt: at,
  }

  // Evaluate Minority-Truth Veto after falsification or adjudication phases
  if (phase.mode === 'adversarial_falsify' || phase.mode === 'adjudicate') {
    const veto = evaluateMinorityVeto({
      runId: nextState.runId,
      phaseId: phase.id,
      claims: nextState.internalClaims,
      receipts: nextState.evidenceReceipts,
      policy: nextState.spec.adjudication,
      at,
    })
    if (veto.triggered && veto.dossier) {
      const alreadyTracked = nextState.dissentDossiers.some(d => d.id === veto.dossier!.id)
      if (!alreadyTracked) {
        const docketItem: AdjudicationDocketItem = {
          id: 'docket-' + nextState.runId + '-' + (nextState.dockets.length + 1),
          runId: nextState.runId,
          reason: 'minority_veto',
          summary: 'Minority-Truth Veto triggered in ' + phase.title + ': ' + veto.dossier.summary,
          dissentDossierId: veto.dossier.id,
          evidenceReceiptIds: veto.dossier.counterexampleReceiptIds,
          status: 'open',
          createdAt: at,
        }
        nextState = {
          ...nextState,
          dissentDossiers: [...nextState.dissentDossiers, veto.dossier],
        }
        if (nextState.spec.adjudication.minorityVeto.escalateToHumanDocket) {
          nextState = {
            ...nextState,
            status: 'awaiting_docket',
            dockets: [...nextState.dockets, docketItem],
          }
          return { state: nextState, commands: [{ type: 'open_docket', runId: nextState.runId, item: docketItem }] }
        }
      }
    }
  }

  // Evaluate hard viability before launching next phase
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
    return {
      state: { ...nextState, status: 'awaiting_docket', dockets: [...nextState.dockets, docketItem] },
      commands: [{ type: 'open_docket', runId: nextState.runId, item: docketItem }],
    }
  }

  // Advance to next phase OR finalize run
  const nextIndex = nextState.currentPhaseIndex + 1
  if (nextIndex < nextState.spec.phases.length) {
    const nextPhase = nextState.spec.phases[nextIndex]
    const progressed: OrgState = {
      ...nextState,
      currentPhaseIndex: nextIndex,
      usage: { ...nextState.usage, rounds: nextState.usage.rounds + 1 },
    }
    const dispatched = buildPhaseDispatchCommands(progressed, nextPhase, at)
    if (dispatched.budgetExhausted && dispatched.commands.length === 0) {
      const verdict = nextState.spec.budget.onExhaust === 'halt_fail' ? 'budget_exhausted' : 'escalated_dissent'
      return finalizeRun(dispatched.state, verdict, 'Budget ceiling reached before phase ' + nextPhase.id + '.', at, signingSecret)
    }
    return { state: dispatched.state, commands: dispatched.commands }
  }

  // All phases completed — determine terminal verdict
  const openDissent = nextState.dissentDossiers.some(d => d.status === 'open')
  const anyRefuted = nextState.internalClaims.some(c => c.stance === 'refute' && c.evidenceReceiptIds.length > 0)
  const allRejected = phaseClaims.every(c => c.stance === 'refute')
  const verdict: OrganizationCertificate['verdict'] = allRejected
    ? 'rejected'
    : openDissent || anyRefuted
      ? 'escalated_dissent'
      : 'verified'

  const summary = verdict === 'verified'
    ? 'Verified across ' + completedFamilies.length + ' model family(ies) with ' + Object.keys(nextState.evidenceReceipts).length + ' evidence receipt(s).'
    : verdict === 'rejected'
      ? 'Rejected after adversarial falsification and adjudication.'
      : 'Completed with preserved minority dissent requiring review.'

  return finalizeRun(nextState, verdict, summary, at, signingSecret)
}

export function reduceOrg(
  state: OrgState,
  event: OrgEvent,
  signingSecret = 'cie-dev-signing-secret',
): { state: OrgState; commands: KernelCommand[] } {
  const baseState: OrgState = {
    ...state,
    sequence: state.sequence + 1,
    updatedAt: event.at,
  }

  // Terminal states ignore further work events except shadow_completed (which may arrive asynchronously)
  const isTerminal = ['verified', 'rejected', 'escalated_dissent', 'aborted_toctou', 'budget_exhausted', 'canceled'].includes(state.status)
  if (isTerminal && event.type !== 'shadow_completed') {
    return { state: baseState, commands: [] }
  }

  switch (event.type) {
    case 'run_started': {
      const started: OrgState = {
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
      const firstPhase = started.spec.phases[0]
      const dispatched = buildPhaseDispatchCommands(started, firstPhase, event.at)
      const commands = [...dispatched.commands]
      if (started.spec.shadowBaseline?.enabled) {
        commands.push({
          type: 'dispatch_shadow',
          runId: started.runId,
          baseline: started.spec.shadowBaseline,
          objective: started.objective,
          artifactRef: started.artifactRef,
          versionPins: started.versionPins,
          maxUsd: started.spec.budget.maxUsd,
          maxTokens: started.spec.budget.maxTokens,
        })
      }
      return { state: dispatched.state, commands }
    }

    case 'evidence_recorded': {
      const nextReceipts = { ...baseState.evidenceReceipts, [event.receipt.id]: event.receipt }
      let nextState: OrgState = {
        ...baseState,
        evidenceReceipts: nextReceipts,
        usage: { ...baseState.usage, toolCalls: baseState.usage.toolCalls + 1 },
      }
      // Oracle-Integrity Guard: e.g. test harness tampering immediately opens an adjudication docket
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
        return { state: nextState, commands: [{ type: 'open_docket', runId: nextState.runId, item: docketItem }] }
      }
      return { state: nextState, commands: [] }
    }

    case 'claim_submitted': {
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

      const prevCompleted = baseState.phaseCompletedRoles[event.claim.phaseId] ?? []
      const nextCompleted = prevCompleted.includes(event.claim.authorAgentId)
        ? prevCompleted
        : [...prevCompleted, event.claim.authorAgentId]

      // Check epistemic contradictions against existing valid Knowledge Crystals
      let nextCrystals = baseState.crystals
      if (baseState.spec.memory.invalidateOnEpistemicContradiction) {
        const claimReceipts = event.claim.evidenceReceiptIds
          .map(id => baseState.evidenceReceipts[id])
          .filter((r): r is EvidenceReceipt => Boolean(r))
        const contradictionCheck = evaluateEpistemicContradictions(nextCrystals, event.claim, claimReceipts, event.at)
        nextCrystals = contradictionCheck.crystals
      }

      const nextState: OrgState = {
        ...baseState,
        usage: settled.usage,
        reservations: settled.reservations,
        inferenceReceipts: { ...baseState.inferenceReceipts, [event.inference.requestId]: event.inference },
        internalClaims: [...baseState.internalClaims, event.claim],
        phaseCompletedRoles: { ...baseState.phaseCompletedRoles, [event.claim.phaseId]: nextCompleted },
        crystals: nextCrystals,
        consecutiveFaults: 0,
      }

      const activePhase = nextState.spec.phases[nextState.currentPhaseIndex]
      if (!activePhase || activePhase.id !== event.claim.phaseId) {
        return { state: nextState, commands: [] }
      }
      return advancePhaseIfBarrierComplete(nextState, activePhase, event.at, signingSecret)
    }

    case 'role_failed': {
      // NEVER abort sibling reviewers on single role failure — settle reservation and track degraded quorum
      const settled = settleBudget({
        usage: baseState.usage,
        reservations: baseState.reservations,
        reservationId: event.reservationId,
        actualUsd: event.costUsd ?? 0,
        inputTokens: event.tokens ?? 0,
        outputTokens: 0,
        wallClockMs: Math.max(0, event.at - baseState.startedAt),
      })
      const prevFailed = baseState.phaseFailedRoles[event.phaseId] ?? []
      const nextState: OrgState = {
        ...baseState,
        usage: settled.usage,
        reservations: settled.reservations,
        phaseFailedRoles: {
          ...baseState.phaseFailedRoles,
          [event.phaseId]: [...prevFailed, { roleId: event.roleId, error: event.error }],
        },
        consecutiveFaults: baseState.consecutiveFaults + 1,
      }
      const activePhase = nextState.spec.phases[nextState.currentPhaseIndex]
      if (!activePhase || activePhase.id !== event.phaseId) {
        return { state: nextState, commands: [] }
      }
      return advancePhaseIfBarrierComplete(nextState, activePhase, event.at, signingSecret)
    }

    case 'artifact_mutated': {
      // Anti-TOCTOU guard: upstream commit/file mutated mid-run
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
      if (!target || target.status === 'resolved') return { state: baseState, commands: [] }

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

      const resolvedState: OrgState = {
        ...baseState,
        status: 'running',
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

      // Otherwise continue to next phase or finalize verified
      const nextIndex = resolvedState.currentPhaseIndex + 1
      if (nextIndex < resolvedState.spec.phases.length) {
        const nextPhase = resolvedState.spec.phases[nextIndex]
        const dispatched = buildPhaseDispatchCommands({ ...resolvedState, currentPhaseIndex: nextIndex }, nextPhase, event.at)
        return { state: dispatched.state, commands: dispatched.commands }
      }
      return finalizeRun(
        resolvedState,
        'verified',
        'Verified following executive adjudication ruling: ' + event.rationale,
        event.at,
        signingSecret,
      )
    }

    case 'shadow_completed': {
      const nextState: OrgState = {
        ...baseState,
        shadowComparison: event.comparison,
      }
      if (nextState.certificate) {
        const { signature: _old, ...rest } = nextState.certificate
        const updatedBody = { ...rest, shadowComparison: event.comparison }
        const reSigned: OrganizationCertificate = {
          ...updatedBody,
          signature: signCertificatePayload(updatedBody, signingSecret),
        }
        return { state: { ...nextState, certificate: reSigned }, commands: [{ type: 'emit_certificate', runId: nextState.runId, certificate: reSigned }] }
      }
      return { state: nextState, commands: [] }
    }

    case 'chaos_fault_injected': {
      return {
        state: {
          ...baseState,
          chaosDrills: [...baseState.chaosDrills, { at: event.at, roleId: event.roleId, faultKind: event.faultKind, detail: event.detail }],
        },
        commands: [],
      }
    }

    case 'run_canceled': {
      return finalizeRun(baseState, 'canceled', 'Run canceled: ' + event.reason, event.at, signingSecret)
    }

    default:
      return { state: baseState, commands: [] }
  }
}
