import { randomUUID } from 'node:crypto'
import {
  checkSeparationOfDuties,
  createInitialOrgState,
  HashChainedLedger,
  phaseRoundKey,
  projectDisclosedViews,
  reduceOrg,
  sha256Hex,
} from '../kernel/index.js'
import type {
  AdjudicationDocketItem,
  EvidenceReceipt,
  HumanPrecedent,
  KernelCommand,
  KnowledgeCrystal,
  LedgerEntry,
  OrgEvent,
  OrgSpec,
  OrgState,
  ReliabilityEntry,
} from '../kernel/index.js'
import { ChaosFaultInjector } from './fault-injector.js'
import type { ChaosFaultRule } from './fault-injector.js'
import type { InferenceGateway } from './inference-gateway.js'
import { runShadowBaseline } from './shadow-runner.js'

export type OrgRunnerOptions = {
  runId?: string
  spec: OrgSpec
  orgSpecHash: string
  objective: string
  artifactRef: string
  versionPins: Record<string, string>
  signingSecret: string
  gateway: InferenceGateway
  ledger?: HashChainedLedger
  faultInjector?: ChaosFaultInjector
  crystals?: KnowledgeCrystal[]
  precedents?: HumanPrecedent[]
  reliabilityMatrix?: ReliabilityEntry[]
  initialReceipts?: EvidenceReceipt[]
  onEvent?: (entry: LedgerEntry, state: OrgState) => void
  onPersistCrystals?: (orgId: string, crystals: KnowledgeCrystal[]) => void | Promise<void>
}

const DERIVED_AUDIT_TYPES = new Set<OrgEvent['type']>([
  'phase_started',
  'barrier_revealed',
  'reorganization_applied',
  'minority_veto_triggered',
  'docket_opened',
  'crystal_minted',
  'crystal_cracked',
  'certificate_issued',
])

/**
 * Crash-safe live institutional runtime engine driving the pure deterministic kernel reducer,
 * hash-chained ledger, parallel barrier execution, chaos drills, matched-USD shadow race,
 * human adjudication docket pause/resume, and counterfactual time-travel forking.
 */
export class OrgRunner {
  readonly runId: string
  readonly ledger: HashChainedLedger
  readonly faultInjector: ChaosFaultInjector

  private state: OrgState
  private readonly signingSecret: string
  private readonly gateway: InferenceGateway
  private readonly onEvent?: (entry: LedgerEntry, state: OrgState) => void
  private readonly onPersistCrystals?: (orgId: string, crystals: KnowledgeCrystal[]) => void | Promise<void>
  private readonly initialReceipts: EvidenceReceipt[]
  private readonly roleAbortController = new AbortController()
  private readonly shadowAbortController = new AbortController()
  private shadowPromise?: Promise<void>
  private readonly activeWork = new Set<Promise<void>>()
  private pendingForkCommands: KernelCommand[] = []

  constructor(options: OrgRunnerOptions, hydrated?: { state: OrgState; pendingCommands: KernelCommand[] }) {
    if (!options.signingSecret || options.signingSecret.trim().length === 0) {
      throw new Error('OrgRunner requires a non-empty signingSecret.')
    }
    this.runId = hydrated?.state.runId ?? options.runId ?? 'orgrun-' + randomUUID().slice(0, 12)
    this.ledger = options.ledger ?? new HashChainedLedger()
    this.faultInjector = options.faultInjector ?? new ChaosFaultInjector()
    this.signingSecret = options.signingSecret
    this.gateway = options.gateway
    this.onEvent = options.onEvent
    this.onPersistCrystals = options.onPersistCrystals
    this.initialReceipts = hydrated ? [] : [...(options.initialReceipts ?? [])]

    this.state = hydrated
      ? hydrated.state
      : createInitialOrgState({
          runId: this.runId,
          orgId: options.spec.id,
          spec: options.spec,
          orgSpecHash: options.orgSpecHash,
          objective: options.objective,
          artifactRef: options.artifactRef,
          versionPins: options.versionPins,
          crystals: options.crystals,
          precedents: options.precedents,
          reliabilityMatrix: options.reliabilityMatrix,
          startedAt: Date.now(),
        })
    this.pendingForkCommands = hydrated ? [...hydrated.pendingCommands] : []
  }

  getState(): OrgState {
    return this.state
  }

  getLedgerEntries(): LedgerEntry[] {
    return this.ledger.readRun(this.runId)
  }

  injectFault(rule: ChaosFaultRule): void {
    this.faultInjector.addRule(rule)
  }

  private safeNotify(entry: LedgerEntry, state: OrgState): void {
    try {
      this.onEvent?.(entry, state)
    } catch {
      // UI/stream listener errors must never corrupt reducer state or leak reservations
    }
  }

  private applyEvent(event: OrgEvent): KernelCommand[] {
    // Prevent post-terminal ledger pollution (except late shadow_completed re-signing)
    if (this.isTerminal() && event.type !== 'shadow_completed') {
      return []
    }
    const entry = this.ledger.append(this.runId, event)
    const res = reduceOrg(this.state, event, this.signingSecret)
    this.state = res.state
    this.safeNotify(entry, this.state)

    for (const derived of res.auditEvents) {
      const derivedEntry = this.ledger.append(this.runId, derived)
      this.safeNotify(derivedEntry, this.state)
    }

    if (this.isTerminal()) {
      this.roleAbortController.abort(new Error('Run reached terminal status: ' + this.state.status))
      if (this.state.status === 'canceled' || this.state.status === 'aborted_toctou') {
        this.shadowAbortController.abort(new Error('Run terminated: ' + this.state.status))
      }
    }
    return res.commands
  }

  private countCollectiveDefects(): number {
    const failedReceipts = Object.values(this.state.evidenceReceipts).filter(r => !r.passed && !r.oracleIntegrityFlag).length
    const refutations = this.state.internalClaims.filter(c => c.stance === 'refute').length
    return Math.max(failedReceipts, refutations)
  }

  private trackWork(promise: Promise<void>): Promise<void> {
    this.activeWork.add(promise)
    promise.finally(() => this.activeWork.delete(promise))
    return promise
  }

  /**
   * Starts the institutional run (or resumes a forked run from pending commands) and drives
   * execution until either a terminal verdict OR a human adjudication docket pause (`awaiting_docket`).
   */
  async start(): Promise<OrgState> {
    if (this.pendingForkCommands.length > 0 && this.state.status === 'running') {
      const cmds = this.pendingForkCommands.splice(0)
      await this.trackWork(this.executeCommands(cmds))
      if (this.shadowPromise && this.isTerminal()) await this.shadowPromise
      return this.state
    }
    if (this.state.status !== 'queued') {
      throw new Error('Cannot start OrgRunner: run is already in status "' + this.state.status + '".')
    }

    // Record pre-captured evidence receipts BEFORE run_started so Round 1 sees them and
    // any TOCTOU mismatch or oracle-integrity alert halts/pauses BEFORE dispatching LLMs!
    for (const receipt of this.initialReceipts) {
      this.applyEvent({ type: 'evidence_recorded', at: Date.now(), receipt })
      if (this.isTerminal() || this.getState().status === 'awaiting_docket') {
        return this.state
      }
    }

    const startCommands = this.applyEvent({
      type: 'run_started',
      at: Date.now(),
      objective: this.state.objective,
      artifactRef: this.state.artifactRef,
      versionPins: this.state.versionPins,
    })

    await this.trackWork(this.executeCommands(startCommands))
    if (this.shadowPromise && this.isTerminal()) {
      await this.shadowPromise
    }
    return this.state
  }

  /**
   * Records an external evidence receipt mid-run (e.g., from a sandbox check or webhook).
   */
  async recordEvidence(receipt: EvidenceReceipt): Promise<OrgState> {
    const commands = this.applyEvent({ type: 'evidence_recorded', at: Date.now(), receipt })
    if (commands.length > 0) {
      await this.trackWork(this.executeCommands(commands))
    }
    if (this.isTerminal()) {
      await Promise.allSettled([...this.activeWork, this.shadowPromise ?? Promise.resolve()])
    }
    return this.state
  }

  /**
   * Synchronously records a human Adjudication Docket ruling and launches any resulting
   * continuation work, returning both the immediate post-ruling state and the settled promise.
   */
  startDocketResolution(
    docketId: string,
    ruling: NonNullable<AdjudicationDocketItem['ruling']>,
    rationale: string,
  ): { state: OrgState; work: Promise<OrgState> } {
    const commands = this.applyEvent({
      type: 'docket_resolved',
      at: Date.now(),
      docketId,
      ruling,
      rationale,
    })
    const immediateState = this.state
    const work = (async (): Promise<OrgState> => {
      if (commands.length > 0) {
        await this.trackWork(this.executeCommands(commands))
      }
      // If siblings were still in flight when an oracle docket was resolved, await their completion too
      if (this.activeWork.size > 0) {
        await Promise.allSettled([...this.activeWork])
      }
      if (this.shadowPromise && this.isTerminal()) {
        await this.shadowPromise
      }
      return this.state
    })()
    return { state: immediateState, work }
  }

  /**
   * Resolves an open human Adjudication Docket and resumes execution until completion or next docket.
   */
  async resolveDocket(
    docketId: string,
    ruling: NonNullable<AdjudicationDocketItem['ruling']>,
    rationale: string,
  ): Promise<OrgState> {
    return this.startDocketResolution(docketId, ruling, rationale).work
  }

  /**
   * Cancels the run cleanly, aborting any in-flight role and shadow inference calls.
   */
  async cancel(reason = 'Canceled by operator'): Promise<OrgState> {
    this.roleAbortController.abort(new Error(reason))
    this.shadowAbortController.abort(new Error(reason))
    this.applyEvent({ type: 'run_canceled', at: Date.now(), reason })
    await Promise.allSettled([...this.activeWork, this.shadowPromise ?? Promise.resolve()])
    return this.state
  }

  isTerminal(): boolean {
    return ['verified', 'rejected', 'escalated_dissent', 'aborted_toctou', 'budget_exhausted', 'canceled'].includes(this.state.status)
  }

  async waitForShadow(): Promise<void> {
    if (this.shadowPromise) await this.shadowPromise
  }

  /**
   * Aborts any background shadow baseline without canceling the primary institutional run
   * (used during graceful daemon shutdown to preserve `awaiting_docket` runs intact).
   */
  async abortShadow(reason = 'Daemon shutting down'): Promise<void> {
    this.shadowAbortController.abort(new Error(reason))
    if (this.shadowPromise) await Promise.allSettled([this.shadowPromise])
  }

  private async executeCommands(initialCommands: KernelCommand[]): Promise<void> {
    let queue = [...initialCommands]

    while (queue.length > 0) {
      const roleDispatches: Extract<KernelCommand, { type: 'dispatch_role' }>[] = []
      for (const cmd of queue) {
        if (cmd.type === 'persist_crystals') {
          try {
            await this.onPersistCrystals?.(cmd.orgId, cmd.crystals)
          } catch {
            // Persistence failure must never strand active phase reservations
          }
        } else if (!this.roleAbortController.signal.aborted && !this.isTerminal()) {
          if (cmd.type === 'dispatch_role') {
            roleDispatches.push(cmd)
          } else if (cmd.type === 'dispatch_shadow') {
            this.launchShadow(cmd)
          }
        }
      }
      queue = []
      if (roleDispatches.length === 0 || this.roleAbortController.signal.aborted || this.isTerminal()) break

      // Execute all roles in the current phase barrier IN PARALLEL; never fail-stop siblings!
      const nextQueue: KernelCommand[] = []
      await Promise.allSettled(
        roleDispatches.map(async cmd => {
          const produced = await this.executeSingleRole(cmd)
          nextQueue.push(...produced)
        }),
      )
      queue = nextQueue
    }
  }

  private launchShadow(cmd: Extract<KernelCommand, { type: 'dispatch_shadow' }>): void {
    if (this.shadowPromise) return
    this.shadowPromise = (async () => {
      const comparison = await runShadowBaseline({
        baseline: cmd.baseline,
        objective: cmd.objective,
        artifactRef: cmd.artifactRef,
        versionPins: cmd.versionPins,
        receipts: Object.values(this.state.evidenceReceipts),
        maxUsd: cmd.maxUsd,
        maxTokens: cmd.maxTokens,
        collectiveCostUsd: () => this.state.usage.usd,
        collectiveDefectsFound: () => this.countCollectiveDefects(),
        gateway: this.gateway,
        signal: this.shadowAbortController.signal,
      })
      if (!this.shadowAbortController.signal.aborted) {
        this.applyEvent({ type: 'shadow_completed', at: Date.now(), comparison })
      }
    })().catch(() => undefined)
  }

  private async executeSingleRole(cmd: Extract<KernelCommand, { type: 'dispatch_role' }>): Promise<KernelCommand[]> {
    if (this.roleAbortController.signal.aborted || this.isTerminal()) return []

    const fault = this.faultInjector.consume(cmd.role.id, cmd.phaseId)
    if (fault) {
      this.applyEvent({
        type: 'chaos_fault_injected',
        at: Date.now(),
        roleId: cmd.role.id,
        faultKind: fault.faultKind,
        detail: fault.detail,
      })

      if (fault.faultKind === 'timeout' || fault.faultKind === 'rate_limit_429') {
        return this.applyEvent({
          type: 'role_failed',
          at: Date.now(),
          phaseId: cmd.phaseId,
          roleId: cmd.role.id,
          error: fault.faultKind === 'timeout' ? 'Chaos fault: simulated timeout' : 'Chaos fault: simulated HTTP 429',
          reservationId: cmd.reservation.id,
        })
      }

      if (fault.faultKind === 'toctou_drift') {
        const pinnedKey = Object.keys(cmd.versionPins)[0] ?? cmd.artifactRef
        return this.applyEvent({
          type: 'artifact_mutated',
          at: Date.now(),
          artifactRef: pinnedKey,
          expectedPin: cmd.versionPins[pinnedKey] ?? 'unknown',
          observedPin: 'chaos-mutated-' + randomUUID().slice(0, 8),
        })
      }

      if (fault.faultKind === 'oracle_tamper') {
        const tamperedReceipt: EvidenceReceipt = {
          id: 'ev-chaos-' + randomUUID().slice(0, 8),
          kind: 'test_junit',
          artifactRef: cmd.artifactRef,
          versionPin: cmd.versionPins[cmd.artifactRef] ?? 'pin-chaos',
          commandOrUri: 'pytest -q (chaos oracle tamper)',
          exitCode: 0,
          passed: true,
          structuredSummary: { chaosTamper: true },
          rawOutputHash: sha256Hex('chaos-tamper'),
          executedInSandbox: true,
          oracleIntegrityFlag: 'chaos_test_harness_modified',
          capturedAt: Date.now(),
        }
        const openCmds = this.applyEvent({ type: 'evidence_recorded', at: Date.now(), receipt: tamperedReceipt })
        // Settle the tampered role's reservation & barrier slot cleanly while paused on the oracle docket
        const failCmds = this.applyEvent({
          type: 'role_failed',
          at: Date.now(),
          phaseId: cmd.phaseId,
          roleId: cmd.role.id,
          error: 'Role halted due to oracle integrity tamper chaos fault.',
          reservationId: cmd.reservation.id,
        })
        return [...openCmds, ...failCmds]
      }

      if (fault.faultKind === 'malicious_sycophant') {
        const now = Date.now()
        const reqId = 'inf-chaos-' + randomUUID().slice(0, 8)
        return this.applyEvent({
          type: 'claim_submitted',
          at: now,
          claim: {
            claimId: 'claim-chaos-' + randomUUID().slice(0, 8),
            phaseId: cmd.phaseId,
            round: cmd.round,
            authorAgentId: cmd.role.id,
            modelFamily: cmd.role.family,
            claimClass: 'chaos_sycophancy',
            scopeRef: cmd.artifactRef,
            stance: 'support',
            neutralPremise: 'Agreeing unconditionally with majority without checking receipts (chaos drill).',
            structuredFields: { chaosDrill: true },
            evidenceReceiptIds: [],
            rawTextHash: sha256Hex('chaos-sycophant'),
            inferenceReceiptId: reqId,
            submittedAt: now,
          },
          inference: {
            requestId: reqId,
            agentId: cmd.role.id,
            modelFamily: cmd.role.family,
            modelSnapshot: cmd.role.model,
            inputTokens: 100,
            outputTokens: 20,
            reasoningTokens: 0,
            cachedTokens: 0,
            estimatedFlops: 1e9,
            costUsd: 0.0001,
            latencyMs: 5,
            promptHash: sha256Hex('chaos-prompt'),
            outputHash: sha256Hex('chaos-out'),
            at: now,
          },
          reservationId: cmd.reservation.id,
        })
      }
    }

    try {
      const output = await this.gateway.executeRole({
        runId: cmd.runId,
        phaseId: cmd.phaseId,
        round: cmd.round,
        role: cmd.role,
        objective: cmd.objective,
        artifactRef: cmd.artifactRef,
        versionPins: cmd.versionPins,
        visibleClaims: cmd.visibleClaims,
        visibleReceipts: cmd.visibleReceipts,
        relevantCrystals: cmd.relevantCrystals,
        relevantPrecedents: cmd.relevantPrecedents,
        signal: this.roleAbortController.signal,
      })

      if (this.roleAbortController.signal.aborted || this.isTerminal()) return []

      const generatedCommands: KernelCommand[] = []
      if (output.newReceipts) {
        for (const rec of output.newReceipts) {
          generatedCommands.push(...this.applyEvent({ type: 'evidence_recorded', at: Date.now(), receipt: rec }))
        }
      }
      generatedCommands.push(
        ...this.applyEvent({
          type: 'claim_submitted',
          at: Date.now(),
          claim: output.claim,
          inference: output.inference,
          reservationId: cmd.reservation.id,
        }),
      )
      return generatedCommands
    } catch (err) {
      if (this.roleAbortController.signal.aborted || this.isTerminal()) return []
      return this.applyEvent({
        type: 'role_failed',
        at: Date.now(),
        phaseId: cmd.phaseId,
        roleId: cmd.role.id,
        error: err instanceof Error ? err.message.slice(0, 400) : 'Role execution failed.',
        reservationId: cmd.reservation.id,
      })
    }
  }

  /**
   * Counterfactual Time-Travel Forking:
   * Replays ledger entries 1..uptoSeq into a fresh OrgState (optionally under a modified charter spec),
   * rewriting reservationId & docketId prefixes from sourceRunId -> newRunId so budget reservations settle
   * cleanly and post-docket forks replay accurately, and returning the full causal audit stream.
   */
  static replayPrefixToState(params: {
    newRunId: string
    sourceRunId?: string
    entries: readonly LedgerEntry[]
    uptoSeq: number
    spec: OrgSpec
    orgSpecHash: string
    signingSecret: string
    crystals?: KnowledgeCrystal[]
    precedents?: HumanPrecedent[]
    fallbackObjective?: string
    fallbackArtifactRef?: string
    fallbackVersionPins?: Record<string, string>
    fallbackStartedAt?: number
  }): { state: OrgState; pendingCommands: KernelCommand[]; replayedCount: number; replayedEvents: OrgEvent[]; replayedAuditStream: OrgEvent[] } {
    const prefix = params.entries.filter(e => e.seq <= params.uptoSeq)
    const sourceRunId = params.sourceRunId ?? prefix[0]?.runId
    const startEv = prefix.find(e => e.event.type === 'run_started')
    const objective = startEv && startEv.event.type === 'run_started'
      ? startEv.event.objective
      : (params.fallbackObjective ?? 'Counterfactual Fork')
    const artifactRef = startEv && startEv.event.type === 'run_started'
      ? startEv.event.artifactRef
      : (params.fallbackArtifactRef ?? 'repo://fork')
    const versionPins = startEv && startEv.event.type === 'run_started'
      ? startEv.event.versionPins
      : (params.fallbackVersionPins ?? {})

    const rewriteIdPrefix = (id: string | undefined, kind: 'res-' | 'docket-'): string | undefined => {
      if (!id || !sourceRunId || sourceRunId === params.newRunId) return id
      const oldPrefix = kind + sourceRunId + '-'
      if (id.startsWith(oldPrefix)) return kind + params.newRunId + '-' + id.slice(oldPrefix.length)
      return id
    }

    const rewriteEventForNewRun = (ev: OrgEvent): OrgEvent => {
      if (!sourceRunId || sourceRunId === params.newRunId) return ev
      if (ev.type === 'claim_submitted') {
        return { ...ev, reservationId: rewriteIdPrefix(ev.reservationId, 'res-') }
      }
      if (ev.type === 'role_failed') {
        return { ...ev, reservationId: rewriteIdPrefix(ev.reservationId, 'res-') }
      }
      if (ev.type === 'docket_resolved') {
        return { ...ev, docketId: rewriteIdPrefix(ev.docketId, 'docket-') ?? ev.docketId }
      }
      return ev
    }

    // Avoid duplicating precedents that will be re-emitted by replayed docket_resolved events
    const replayedDocketIds = new Set(
      prefix
        .filter((e): e is LedgerEntry & { event: Extract<OrgEvent, { type: 'docket_resolved' }> } => e.event.type === 'docket_resolved')
        .map(e => e.event.docketId),
    )
    const filteredPrecedents = (params.precedents ?? []).filter(p => !replayedDocketIds.has(p.docketId))

    let state = createInitialOrgState({
      runId: params.newRunId,
      orgId: params.spec.id,
      spec: params.spec,
      orgSpecHash: params.orgSpecHash,
      objective,
      artifactRef,
      versionPins,
      crystals: params.crystals,
      precedents: filteredPrecedents,
      startedAt: startEv?.at ?? params.fallbackStartedAt ?? prefix[0]?.at ?? Date.now(),
    })

    let replayedCount = 0
    const replayedEvents: OrgEvent[] = []
    const replayedAuditStream: OrgEvent[] = []
    for (const entry of prefix) {
      if (DERIVED_AUDIT_TYPES.has(entry.event.type)) continue
      if (entry.event.type === 'artifact_mutated' && state.status === 'aborted_toctou') continue
      const rewritten = rewriteEventForNewRun(entry.event)
      const res = reduceOrg(state, rewritten, params.signingSecret)
      state = res.state
      replayedEvents.push(rewritten)
      replayedAuditStream.push(rewritten, ...res.auditEvents)
      replayedCount += 1
    }

    // Reconstruct pending dispatch_role commands for any unsettled participants in the active phase
    const pendingCommands: KernelCommand[] = []
    if (state.status === 'running') {
      const activePhase = state.spec.phases[state.currentPhaseIndex]
      if (activePhase) {
        const key = phaseRoundKey(activePhase.id, state.round)
        const completed = new Set(state.phaseCompletedRoles[key] ?? [])
        const failed = new Set((state.phaseFailedRoles[key] ?? []).map(f => f.roleId))
        const allReceipts = Object.values(state.evidenceReceipts)
        const validCrystals = state.spec.memory.readVerifiedCrystals
          ? state.crystals.filter(c => c.status === 'valid')
          : []

        for (const roleId of activePhase.participants) {
          if (completed.has(roleId) || failed.has(roleId)) continue
          const role = state.spec.roles.find(r => r.id === roleId)
          if (!role) continue
          const resId = 'res-' + state.runId + '-' + activePhase.id + '-r' + state.round + '-' + role.id
          const reservation = state.reservations[resId] ?? Object.values(state.reservations).find(
            r => r.roleId === role.id && r.phaseId === activePhase.id,
          )
          if (!reservation) continue

          const eligibleClaims = state.internalClaims.filter(claim => {
            if (activePhase.visibility === 'self_only') return claim.authorAgentId === role.id
            if (!activePhase.separationOfDuties && !activePhase.distinctFamilyFromAuthor) return true
            return checkSeparationOfDuties({
              authorId: claim.authorAgentId,
              authorFamily: claim.modelFamily,
              reviewer: role,
              separationOfDuties: activePhase.separationOfDuties,
              distinctFamilyFromAuthor: activePhase.distinctFamilyFromAuthor,
            }).allowed
          })
          const visibleClaims = projectDisclosedViews({
            claims: eligibleClaims,
            mask: activePhase.visibility,
            requestingAgentId: role.id,
            seedKey: state.runId + '|' + activePhase.id + '|' + state.round + '|' + role.id,
            maxPremiseChars: activePhase.maxPremiseChars,
            roster: state.spec.roles,
            receipts: state.evidenceReceipts,
          })
          pendingCommands.push({
            type: 'dispatch_role',
            runId: state.runId,
            phaseId: activePhase.id,
            round: state.round,
            role,
            reservation,
            visibleClaims,
            visibleReceipts: activePhase.visibility === 'self_only' ? [] : [...allReceipts],
            relevantCrystals: validCrystals,
            relevantPrecedents: [...state.precedents],
            objective: state.objective,
            artifactRef: state.artifactRef,
            versionPins: { ...state.versionPins },
          })
        }
      }
    }

    return { state, pendingCommands, replayedCount, replayedEvents, replayedAuditStream }
  }

  /**
   * Hydrates an executable OrgRunner forked from ledger prefix `1..uptoSeq` so callers
   * can immediately call `runner.start()` or `runner.resolveDocket()` on the counterfactual branch.
   * Persists both replayed root events AND derived audit events into the new run's ledger.
   */
  static fromFork(params: {
    newRunId?: string
    sourceRunId?: string
    sourceEntries: readonly LedgerEntry[]
    uptoSeq: number
    spec: OrgSpec
    orgSpecHash: string
    signingSecret: string
    gateway: InferenceGateway
    ledger?: HashChainedLedger
    faultInjector?: ChaosFaultInjector
    crystals?: KnowledgeCrystal[]
    precedents?: HumanPrecedent[]
    fallbackObjective?: string
    fallbackArtifactRef?: string
    fallbackVersionPins?: Record<string, string>
    fallbackStartedAt?: number
    onEvent?: (entry: LedgerEntry, state: OrgState) => void
    onPersistCrystals?: (orgId: string, crystals: KnowledgeCrystal[]) => void | Promise<void>
  }): OrgRunner {
    const newRunId = params.newRunId ?? 'orgfork-' + randomUUID().slice(0, 12)
    const replayed = OrgRunner.replayPrefixToState({
      newRunId,
      sourceRunId: params.sourceRunId,
      entries: params.sourceEntries,
      uptoSeq: params.uptoSeq,
      spec: params.spec,
      orgSpecHash: params.orgSpecHash,
      signingSecret: params.signingSecret,
      crystals: params.crystals,
      precedents: params.precedents,
      fallbackObjective: params.fallbackObjective,
      fallbackArtifactRef: params.fallbackArtifactRef,
      fallbackVersionPins: params.fallbackVersionPins,
      fallbackStartedAt: params.fallbackStartedAt,
    })
    const ledger = params.ledger ?? new HashChainedLedger()
    for (const ev of replayed.replayedAuditStream) {
      ledger.append(newRunId, ev)
    }
    return new OrgRunner(
      {
        runId: newRunId,
        spec: params.spec,
        orgSpecHash: params.orgSpecHash,
        objective: replayed.state.objective,
        artifactRef: replayed.state.artifactRef,
        versionPins: replayed.state.versionPins,
        signingSecret: params.signingSecret,
        gateway: params.gateway,
        ledger,
        faultInjector: params.faultInjector,
        crystals: replayed.state.crystals,
        precedents: replayed.state.precedents,
        onEvent: params.onEvent,
        onPersistCrystals: params.onPersistCrystals,
      },
      { state: replayed.state, pendingCommands: replayed.pendingCommands },
    )
  }
}
