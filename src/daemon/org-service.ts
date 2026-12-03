import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  createLivingCodebaseGuildCharter,
  createLivingResearchInstituteCharter,
  createPersistentWarRoomCharter,
  defineOrg,
  evaluateArtifactMutations,
  eventsToObservation,
  HashChainedLedger,
  sha256Hex,
  tombstoneCrystal,
  verifyCertificateSignature,
  verifyLedgerChain,
} from '../kernel/index.js'
import type {
  EvidenceReceipt,
  HumanPrecedent,
  InferenceReceipt,
  InternalClaimRecord,
  KnowledgeCrystal,
  LedgerEntry,
  OrgSpec,
  OrgState,
} from '../kernel/index.js'
import {
  ChaosFaultInjector,
  OrgRunner,
  ProviderInferenceGateway,
} from '../runtime/index.js'
import type {
  ChaosFaultRule,
  InferenceGateway,
  ProviderRegistryEntry,
  RoleExecutionInput,
  RoleExecutionOutput,
} from '../runtime/index.js'
import type { Observation } from '../shared/observation.js'
import type {
  CreateOrgRequest,
  ForkOrgRunRequest,
  InjectChaosRequest,
  InvalidateCrystalsRequest,
  OrgCertificateVerification,
  OrgRecord,
  OrgRunDetail,
  OrgRunSummary,
  OrgSnapshot,
  ResolveDocketRequest,
  StartOrgRunRequest,
} from '../shared/org-protocol.js'
import type { Provider } from '../shared/protocol.js'

export type ProviderResolver = {
  listProviders: () => Provider[]
  getProviderKey: (providerId: string) => string | undefined
}

type ActiveRunHandle = {
  runner: OrgRunner
  executionMode: 'live_provider' | 'simulated_demo'
  demoScenario?: StartOrgRunRequest['demoScenario']
  parentRunId?: string
  forkedFromSeq?: number
  inFlight?: Promise<OrgState>
}

function loadOrCreateSigningSecret(directory: string): string {
  const keyPath = join(directory, 'org-signing.key')
  if (existsSync(keyPath)) {
    const existing = readFileSync(keyPath, 'utf8').trim()
    if (existing.length >= 32) return existing
  }
  const secret = randomBytes(32).toString('hex')
  writeFileSync(keyPath, secret + '\n', { mode: 0o600 })
  chmodSync(keyPath, 0o600)
  return secret
}

/**
 * Deterministic local demo simulator used ONLY when the caller explicitly passes `simulateDemo: true`
 * (e.g. offline UI preview, chaos drills, or evaluation demos without paid external API keys).
 */
function createDemoGateway(scenario: StartOrgRunRequest['demoScenario'] = 'clean_verify'): InferenceGateway {
  return {
    async executeRawPrompt(params) {
      const now = Date.now()
      const shadowMisses = scenario === 'minority_veto' || scenario === 'oracle_tamper'
      const verdict = shadowMisses ? 'verified' : 'verified'
      return {
        text: JSON.stringify({
          verdict,
          defectsFound: 0,
          summary: shadowMisses
            ? 'Single-model shadow baseline approved without catching the counterexample.'
            : 'Single-model shadow baseline verified surface checks.',
        }),
        receipt: {
          requestId: 'inf-demo-shadow-' + randomUUID().slice(0, 8),
          agentId: params.agentId,
          modelFamily: 'anthropic',
          modelSnapshot: params.model,
          inputTokens: 900,
          outputTokens: 240,
          reasoningTokens: 0,
          cachedTokens: 0,
          estimatedFlops: 1.4e11,
          costUsd: 0.0063,
          latencyMs: 18,
          promptHash: sha256Hex(params.userPrompt),
          outputHash: sha256Hex('demo-shadow-' + scenario),
          at: now,
        },
      }
    },
    async executeRole(input: RoleExecutionInput): Promise<RoleExecutionOutput> {
      const now = Date.now()
      const reqId = 'inf-demo-' + randomUUID().slice(0, 8)
      const existingPass = input.visibleReceipts.find(r => r.passed && !r.oracleIntegrityFlag)
      const existingFail = input.visibleReceipts.find(r => !r.passed && !r.oracleIntegrityFlag)
      const newReceipts: EvidenceReceipt[] = []

      let stance: InternalClaimRecord['stance'] = 'support'
      let premise = `Independent verification passed on ${input.artifactRef} (${input.phaseId}).`
      let receiptIds: string[] = existingPass ? [existingPass.id] : []
      let reproducerReceiptId: string | undefined

      if (input.phaseId.includes('round1') && receiptIds.length === 0) {
        const rec: EvidenceReceipt = {
          id: 'ev-demo-pass-' + randomUUID().slice(0, 8),
          kind: 'data_check',
          artifactRef: input.artifactRef,
          versionPin: input.versionPins[input.artifactRef] ?? Object.values(input.versionPins)[0] ?? 'pin-demo',
          commandOrUri: 'pytest -q baseline_suite',
          exitCode: 0,
          passed: true,
          structuredSummary: { passed: true, tests: 14, simulatedDemo: true },
          rawOutputHash: sha256Hex('demo-pass-' + input.role.id),
          executedInSandbox: true,
          capturedAt: now,
        }
        newReceipts.push(rec)
        receiptIds = [rec.id]
      }

      if (scenario === 'minority_veto' && input.role.kind === 'falsifier') {
        stance = 'refute'
        premise = 'Executable counterexample reproduces 18% train/test leakage missed by blind Round-1 analysts.'
        if (existingFail) {
          receiptIds = [existingFail.id]
          reproducerReceiptId = existingFail.id
        } else {
          const repro: EvidenceReceipt = {
            id: 'ev-demo-repro-' + randomUUID().slice(0, 8),
            kind: 'reproducer',
            artifactRef: input.artifactRef,
            versionPin: input.versionPins[input.artifactRef] ?? Object.values(input.versionPins)[0] ?? 'pin-demo',
            commandOrUri: 'python3 repro_leakage.py',
            exitCode: 1,
            passed: false,
            structuredSummary: { overlapPct: 18.4, simulatedDemo: true },
            rawOutputHash: sha256Hex('demo-repro-' + input.runId),
            executedInSandbox: true,
            capturedAt: now,
          }
          newReceipts.push(repro)
          receiptIds = [repro.id]
          reproducerReceiptId = repro.id
        }
      }

      const inference: InferenceReceipt = {
        requestId: reqId,
        agentId: input.role.id,
        modelFamily: input.role.family,
        modelSnapshot: input.role.model,
        inputTokens: 480,
        outputTokens: 160,
        reasoningTokens: 0,
        cachedTokens: 0,
        estimatedFlops: 8.5e10,
        costUsd: 0.0028,
        latencyMs: 14,
        promptHash: sha256Hex(input.phaseId + '|' + input.role.id),
        outputHash: sha256Hex(premise),
        at: now,
      }

      const claim: InternalClaimRecord = {
        claimId: 'claim-demo-' + randomUUID().slice(0, 8),
        phaseId: input.phaseId,
        round: input.round,
        authorAgentId: input.role.id,
        modelFamily: input.role.family,
        claimClass: stance === 'refute' ? 'counterexample' : 'verification',
        scopeRef: input.artifactRef,
        stance,
        neutralPremise: premise,
        structuredFields: { simulatedDemo: true },
        evidenceReceiptIds: receiptIds,
        reproducerReceiptId,
        rawTextHash: sha256Hex(premise),
        inferenceReceiptId: reqId,
        submittedAt: now,
      }
      return { claim, inference, newReceipts: newReceipts.length > 0 ? newReceipts : undefined }
    },
  }
}

/**
 * Persistent Institutional Control Plane backed by SQLite WAL (`orgs.sqlite`) and
 * per-run hash-chained JSONL audit ledgers (`org-ledgers/<runId>.jsonl`).
 */
export class OrgService {
  private readonly db: DatabaseSync
  private readonly ledgerDir: string
  private readonly sqlitePath: string
  private readonly signingSecret: string
  private readonly activeRuns = new Map<string, ActiveRunHandle>()
  onChange?: () => void

  constructor(
    directory: string,
    private readonly providerResolver: ProviderResolver,
  ) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.ledgerDir = join(directory, 'org-ledgers')
    mkdirSync(this.ledgerDir, { recursive: true, mode: 0o700 })
    this.signingSecret = loadOrCreateSigningSecret(directory)
    this.sqlitePath = join(directory, 'orgs.sqlite')

    this.db = new DatabaseSync(this.sqlitePath)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS orgs (
        id TEXT PRIMARY KEY,
        spec_json TEXT NOT NULL,
        spec_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS org_runs (
        run_id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL,
        status TEXT NOT NULL,
        execution_mode TEXT NOT NULL,
        demo_scenario TEXT,
        parent_run_id TEXT,
        forked_from_seq INTEGER,
        state_json TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_org_runs_org ON org_runs(org_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS org_crystals (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL,
        status TEXT NOT NULL,
        crystal_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_org_crystals_org ON org_crystals(org_id, status);
      CREATE TABLE IF NOT EXISTS org_precedents (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL,
        docket_id TEXT NOT NULL,
        precedent_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_org_precedents_org ON org_precedents(org_id, created_at DESC);
    `)

    this.seedDefaultChartersIfEmpty()
  }

  private seedDefaultChartersIfEmpty(): void {
    const row = this.db.prepare('SELECT COUNT(*) as count FROM orgs').get() as { count: number }
    if (row.count > 0) return
    const now = Date.now()
    const defaults = [
      createLivingResearchInstituteCharter({ enableShadow: true }),
      createLivingCodebaseGuildCharter({ enableShadow: true }),
      createPersistentWarRoomCharter({ enableShadow: false }),
    ]
    const stmt = this.db.prepare(
      'INSERT INTO orgs (id, spec_json, spec_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    )
    for (const def of defaults) {
      stmt.run(def.spec.id, JSON.stringify(def.spec), def.orgSpecHash, now, now)
    }
  }

  private emitChange(): void {
    try {
      this.onChange?.()
    } catch {
      // Never propagate UI notification failures into daemon state mutations
    }
  }

  private makeLedger(runId: string): HashChainedLedger {
    return new HashChainedLedger({
      sqlitePath: this.sqlitePath,
      jsonlPath: join(this.ledgerDir, runId + '.jsonl'),
    })
  }

  private resolveGateway(spec: OrgSpec, simulateDemo?: boolean, demoScenario?: StartOrgRunRequest['demoScenario']): {
    gateway: InferenceGateway
    executionMode: 'live_provider' | 'simulated_demo'
  } {
    if (simulateDemo) {
      return { gateway: createDemoGateway(demoScenario ?? 'clean_verify'), executionMode: 'simulated_demo' }
    }

    const configured = this.providerResolver.listProviders()
    const byId = new Map<string, Provider>()
    for (const p of configured) byId.set(p.id, p)

    const entries: Record<string, ProviderRegistryEntry> = {}
    const requiredIds = new Set<string>(spec.roles.map(r => r.providerId))
    if (spec.shadowBaseline?.enabled) requiredIds.add(spec.shadowBaseline.providerId)

    const missing: string[] = []
    for (const pid of requiredIds) {
      const matched = byId.get(pid) ?? configured.find(p => p.name.toLowerCase() === pid.toLowerCase())
      if (!matched) {
        missing.push(pid)
        continue
      }
      entries[pid] = {
        provider: matched,
        key: this.providerResolver.getProviderKey(matched.id),
      }
    }

    if (missing.length > 0) {
      throw new Error(
        `Missing configured provider connection(s) for charter roles: ${missing.join(', ')}. ` +
        'Connect these providers in Omnicog or pass simulateDemo: true for an offline demo run.',
      )
    }

    return { gateway: new ProviderInferenceGateway(entries), executionMode: 'live_provider' }
  }

  listOrgs(): OrgRecord[] {
    const rows = this.db
      .prepare('SELECT id, spec_json, spec_hash, created_at, updated_at FROM orgs ORDER BY created_at ASC')
      .all() as { id: string; spec_json: string; spec_hash: string; created_at: number; updated_at: number }[]
    return rows.map(r => ({
      id: r.id,
      spec: JSON.parse(r.spec_json) as OrgSpec,
      orgSpecHash: r.spec_hash,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }))
  }

  getOrg(orgId: string): OrgRecord | undefined {
    const row = this.db
      .prepare('SELECT id, spec_json, spec_hash, created_at, updated_at FROM orgs WHERE id = ?')
      .get(orgId) as { id: string; spec_json: string; spec_hash: string; created_at: number; updated_at: number } | undefined
    if (!row) return undefined
    return {
      id: row.id,
      spec: JSON.parse(row.spec_json) as OrgSpec,
      orgSpecHash: row.spec_hash,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  createOrg(req: CreateOrgRequest): OrgRecord {
    const defined = 'spec' in req
      ? defineOrg(req.spec)
      : req.blueprint === 'living_research_institute'
        ? createLivingResearchInstituteCharter(req)
        : req.blueprint === 'living_codebase_guild'
          ? createLivingCodebaseGuildCharter(req)
          : createPersistentWarRoomCharter(req)

    if (this.getOrg(defined.spec.id)) {
      throw new Error(`Organization "${defined.spec.id}" already exists.`)
    }
    const now = Date.now()
    this.db
      .prepare('INSERT INTO orgs (id, spec_json, spec_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(defined.spec.id, JSON.stringify(defined.spec), defined.orgSpecHash, now, now)
    this.emitChange()
    return {
      id: defined.spec.id,
      spec: defined.spec,
      orgSpecHash: defined.orgSpecHash,
      createdAt: now,
      updatedAt: now,
    }
  }

  updateCharter(orgId: string, specInput: OrgSpec): OrgRecord {
    const existing = this.getOrg(orgId)
    if (!existing) throw new Error(`Unknown organization "${orgId}".`)
    if (specInput.id !== orgId) {
      throw new Error(`Charter spec.id ("${specInput.id}") must match path orgId ("${orgId}").`)
    }
    const defined = defineOrg(specInput)
    const now = Date.now()
    this.db
      .prepare('UPDATE orgs SET spec_json = ?, spec_hash = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(defined.spec), defined.orgSpecHash, now, orgId)
    this.emitChange()
    return {
      id: orgId,
      spec: defined.spec,
      orgSpecHash: defined.orgSpecHash,
      createdAt: existing.createdAt,
      updatedAt: now,
    }
  }

  listCrystals(orgId?: string): KnowledgeCrystal[] {
    const rows = orgId
      ? (this.db.prepare('SELECT crystal_json FROM org_crystals WHERE org_id = ? ORDER BY updated_at DESC').all(orgId) as { crystal_json: string }[])
      : (this.db.prepare('SELECT crystal_json FROM org_crystals ORDER BY updated_at DESC').all() as { crystal_json: string }[])
    return rows.map(r => JSON.parse(r.crystal_json) as KnowledgeCrystal)
  }

  private upsertCrystals(crystals: readonly KnowledgeCrystal[]): void {
    if (crystals.length === 0) return
    const stmt = this.db.prepare(`
      INSERT INTO org_crystals (id, org_id, status, crystal_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        crystal_json = excluded.crystal_json,
        updated_at = excluded.updated_at
    `)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const c of crystals) {
        stmt.run(c.id, c.orgId, c.status, JSON.stringify(c), c.updatedAt)
      }
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  invalidateCrystals(orgId: string, req: InvalidateCrystalsRequest): { crystals: KnowledgeCrystal[]; affectedIds: string[] } {
    if (!this.getOrg(orgId)) throw new Error(`Unknown organization "${orgId}".`)
    const existing = this.listCrystals(orgId)
    const now = Date.now()

    if ('crystalId' in req) {
      if (!existing.some(c => c.id === req.crystalId)) {
        throw new Error(`Unknown Knowledge Crystal "${req.crystalId}" in organization "${orgId}".`)
      }
      const next = tombstoneCrystal(existing, req.crystalId, req.tombstoneReason, now)
      const changed = next.filter(c => c.id === req.crystalId)
      this.upsertCrystals(changed)
      this.emitChange()
      return { crystals: next, affectedIds: [req.crystalId] }
    }

    const evaluated = evaluateArtifactMutations(existing, req.currentHashes, now, { fullSnapshot: req.fullSnapshot })
    if (evaluated.crackedIds.length > 0) {
      const crackedSet = new Set(evaluated.crackedIds)
      this.upsertCrystals(evaluated.crystals.filter(c => crackedSet.has(c.id)))
      this.emitChange()
    }
    return { crystals: evaluated.crystals, affectedIds: evaluated.crackedIds }
  }

  listPrecedents(orgId?: string): HumanPrecedent[] {
    const rows = orgId
      ? (this.db.prepare('SELECT precedent_json FROM org_precedents WHERE org_id = ? ORDER BY created_at DESC').all(orgId) as { precedent_json: string }[])
      : (this.db.prepare('SELECT precedent_json FROM org_precedents ORDER BY created_at DESC').all() as { precedent_json: string }[])
    return rows.map(r => JSON.parse(r.precedent_json) as HumanPrecedent)
  }

  private upsertPrecedents(precedents: readonly HumanPrecedent[]): void {
    if (precedents.length === 0) return
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO org_precedents (id, org_id, docket_id, precedent_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    for (const p of precedents) {
      stmt.run(p.id, p.orgId, p.docketId, JSON.stringify(p), p.createdAt)
    }
  }

  private persistRunState(
    state: OrgState,
    meta: { executionMode: 'live_provider' | 'simulated_demo'; demoScenario?: StartOrgRunRequest['demoScenario']; parentRunId?: string; forkedFromSeq?: number },
  ): void {
    this.db
      .prepare(`
        INSERT INTO org_runs (run_id, org_id, status, execution_mode, demo_scenario, parent_run_id, forked_from_seq, state_json, started_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          status = excluded.status,
          state_json = excluded.state_json,
          updated_at = excluded.updated_at
      `)
      .run(
        state.runId,
        state.orgId,
        state.status,
        meta.executionMode,
        meta.demoScenario ?? null,
        meta.parentRunId ?? null,
        meta.forkedFromSeq ?? null,
        JSON.stringify(state),
        state.startedAt,
        state.updatedAt,
      )
    if (state.precedents.length > 0) {
      this.upsertPrecedents(state.precedents)
    }
  }

  private readPersistedRunRow(runId: string) {
    return this.db
      .prepare('SELECT run_id, org_id, status, execution_mode, demo_scenario, parent_run_id, forked_from_seq, state_json, started_at, updated_at FROM org_runs WHERE run_id = ?')
      .get(runId) as {
        run_id: string
        org_id: string
        status: string
        execution_mode: 'live_provider' | 'simulated_demo'
        demo_scenario: StartOrgRunRequest['demoScenario'] | null
        parent_run_id: string | null
        forked_from_seq: number | null
        state_json: string
        started_at: number
        updated_at: number
      } | undefined
  }

  async startRun(orgId: string, req: StartOrgRunRequest): Promise<OrgRunSummary> {
    const org = this.getOrg(orgId)
    if (!org) throw new Error(`Unknown organization "${orgId}".`)

    const { gateway, executionMode } = this.resolveGateway(org.spec, req.simulateDemo, req.demoScenario)
    const runId = 'orgrun-' + randomUUID().slice(0, 12)
    const ledger = this.makeLedger(runId)

    const initialRules: ChaosFaultRule[] = (req.faultRules ?? []).map((r, idx) => ({
      id: r.id ?? `fault-${idx + 1}`,
      roleId: r.roleId,
      phaseId: r.phaseId,
      faultKind: r.faultKind,
      detail: r.detail,
      remainingTriggers: r.remainingTriggers ?? 1,
    }))
    if (req.simulateDemo && req.demoScenario === 'degraded_quorum' && initialRules.length === 0) {
      initialRules.push({
        id: 'demo-degraded-1',
        roleId: org.spec.roles[0].id,
        phaseId: org.spec.phases[0].id,
        faultKind: 'timeout',
        detail: 'Simulated single-family outage (siblings preserved)',
        remainingTriggers: 1,
      })
    } else if (req.simulateDemo && req.demoScenario === 'oracle_tamper' && initialRules.length === 0) {
      const falsifier = org.spec.roles.find(r => r.kind === 'falsifier') ?? org.spec.roles[0]
      initialRules.push({
        id: 'demo-oracle-1',
        roleId: falsifier.id,
        faultKind: 'oracle_tamper',
        detail: 'Simulated test harness modification caught by Oracle-Integrity Guard',
        remainingTriggers: 1,
      })
    }

    const meta = { executionMode, demoScenario: req.demoScenario }
    const runner = new OrgRunner({
      runId,
      spec: org.spec,
      orgSpecHash: org.orgSpecHash,
      objective: req.objective,
      artifactRef: req.artifactRef,
      versionPins: Object.keys(req.versionPins).length > 0 ? req.versionPins : { [req.artifactRef]: 'pin-' + runId.slice(-6) },
      signingSecret: this.signingSecret,
      gateway,
      ledger,
      faultInjector: new ChaosFaultInjector(initialRules),
      crystals: this.listCrystals(orgId),
      precedents: this.listPrecedents(orgId),
      initialReceipts: req.initialReceipts,
      onEvent: (_entry, state) => {
        this.persistRunState(state, meta)
        this.emitChange()
      },
      onPersistCrystals: (_oid, crystals) => {
        this.upsertCrystals(crystals)
        this.emitChange()
      },
    })

    const handle: ActiveRunHandle = { runner, executionMode, demoScenario: req.demoScenario }
    this.activeRuns.set(runId, handle)
    this.persistRunState(runner.getState(), meta)

    const work = runner.start().finally(() => {
      this.persistRunState(runner.getState(), meta)
      if (runner.isTerminal()) {
        runner.ledger.close()
        this.activeRuns.delete(runId)
      }
      this.emitChange()
    })
    handle.inFlight = work

    if (req.awaitSettled) {
      await work
    } else {
      work.catch(() => undefined)
    }

    return this.toRunSummary(runner.getState(), org.spec, meta)
  }

  private toRunSummary(
    state: OrgState,
    spec: OrgSpec,
    meta: { executionMode: 'live_provider' | 'simulated_demo'; parentRunId?: string; forkedFromSeq?: number },
  ): OrgRunSummary {
    return {
      runId: state.runId,
      orgId: state.orgId,
      orgName: spec.name,
      archetype: spec.archetype,
      objective: state.objective,
      artifactRef: state.artifactRef,
      status: state.status,
      currentPhaseIndex: state.currentPhaseIndex,
      totalPhases: spec.phases.length,
      openDockets: state.dockets.filter(d => d.status === 'open').length,
      costUsd: state.usage.usd,
      effectiveIndependentVotes: state.certificate?.effectiveIndependentVotes,
      shadowVerdict: state.shadowComparison?.verdict,
      deltaDefects: state.shadowComparison?.deltaDefects,
      startedAt: state.startedAt,
      updatedAt: state.updatedAt,
      parentRunId: meta.parentRunId,
      forkedFromSeq: meta.forkedFromSeq,
      executionMode: meta.executionMode,
    }
  }

  listRuns(orgId?: string): OrgRunSummary[] {
    const rows = orgId
      ? (this.db.prepare('SELECT state_json, execution_mode, parent_run_id, forked_from_seq FROM org_runs WHERE org_id = ? ORDER BY updated_at DESC').all(orgId) as { state_json: string; execution_mode: 'live_provider' | 'simulated_demo'; parent_run_id: string | null; forked_from_seq: number | null }[])
      : (this.db.prepare('SELECT state_json, execution_mode, parent_run_id, forked_from_seq FROM org_runs ORDER BY updated_at DESC').all() as { state_json: string; execution_mode: 'live_provider' | 'simulated_demo'; parent_run_id: string | null; forked_from_seq: number | null }[])

    return rows.map(row => {
      const state = JSON.parse(row.state_json) as OrgState
      return this.toRunSummary(state, state.spec, {
        executionMode: row.execution_mode,
        parentRunId: row.parent_run_id ?? undefined,
        forkedFromSeq: row.forked_from_seq ?? undefined,
      })
    })
  }

  getRunEvents(runId: string): LedgerEntry[] {
    const active = this.activeRuns.get(runId)
    if (active) return active.runner.getLedgerEntries()
    const ledger = new HashChainedLedger({ sqlitePath: this.sqlitePath })
    try {
      return ledger.readRun(runId)
    } finally {
      ledger.close()
    }
  }

  getRunDetail(runId: string): OrgRunDetail | undefined {
    const row = this.readPersistedRunRow(runId)
    if (!row) return undefined
    const active = this.activeRuns.get(runId)
    const state = active ? active.runner.getState() : (JSON.parse(row.state_json) as OrgState)
    const entries = this.getRunEvents(runId)
    const chain = verifyLedgerChain(entries)
    return {
      state,
      entries,
      ledgerValid: chain.valid,
      executionMode: row.execution_mode,
      parentRunId: row.parent_run_id ?? undefined,
      forkedFromSeq: row.forked_from_seq ?? undefined,
    }
  }

  getRunCertificate(runId: string): OrgCertificateVerification {
    const detail = this.getRunDetail(runId)
    if (!detail) throw new Error(`Unknown organization run "${runId}".`)
    if (!detail.state.certificate) {
      throw new Error(`Run "${runId}" has not issued an Organization Certificate yet (status: ${detail.state.status}).`)
    }
    return {
      certificate: detail.state.certificate,
      signatureValid: verifyCertificateSignature(detail.state.certificate, this.signingSecret),
      ledgerValid: detail.ledgerValid,
      ledgerEntryCount: detail.entries.length,
    }
  }

  getRunObservation(runId: string): Observation {
    const detail = this.getRunDetail(runId)
    if (!detail) throw new Error(`Unknown organization run "${runId}".`)
    const live = this.activeRuns.has(runId) && !['verified', 'rejected', 'escalated_dissent', 'aborted_toctou', 'budget_exhausted', 'canceled'].includes(detail.state.status)
    return eventsToObservation(detail.entries, detail.state.spec, {
      runId,
      live,
      title: `${detail.state.spec.name} · ${detail.state.artifactRef}`,
    })
  }

  async resolveDocket(runId: string, docketId: string, req: ResolveDocketRequest): Promise<OrgState> {
    const row = this.readPersistedRunRow(runId)
    if (!row) throw new Error(`Unknown organization run "${runId}".`)

    let handle = this.activeRuns.get(runId)
    if (!handle) {
      // Crash-safe recovery: hydrate awaiting_docket run from persisted SQLite/JSONL ledger!
      const persistedState = JSON.parse(row.state_json) as OrgState
      if (persistedState.status !== 'awaiting_docket') {
        throw new Error(`Run "${runId}" is not awaiting docket resolution (status: ${persistedState.status}).`)
      }
      const entries = this.getRunEvents(runId)
      const { gateway, executionMode } = this.resolveGateway(
        persistedState.spec,
        row.execution_mode === 'simulated_demo',
        row.demo_scenario ?? undefined,
      )
      const replayed = OrgRunner.replayPrefixToState({
        newRunId: runId,
        entries,
        uptoSeq: entries.at(-1)?.seq ?? 0,
        spec: persistedState.spec,
        orgSpecHash: persistedState.orgSpecHash,
        signingSecret: this.signingSecret,
        crystals: this.listCrystals(persistedState.orgId),
        precedents: this.listPrecedents(persistedState.orgId),
      })
      const meta = {
        executionMode,
        demoScenario: row.demo_scenario ?? undefined,
        parentRunId: row.parent_run_id ?? undefined,
        forkedFromSeq: row.forked_from_seq ?? undefined,
      }
      const runner = new OrgRunner(
        {
          runId,
          spec: persistedState.spec,
          orgSpecHash: persistedState.orgSpecHash,
          objective: persistedState.objective,
          artifactRef: persistedState.artifactRef,
          versionPins: persistedState.versionPins,
          signingSecret: this.signingSecret,
          gateway,
          ledger: this.makeLedger(runId),
          crystals: replayed.state.crystals,
          precedents: replayed.state.precedents,
          onEvent: (_entry, state) => {
            this.persistRunState(state, meta)
            this.emitChange()
          },
          onPersistCrystals: (_oid, crystals) => {
            this.upsertCrystals(crystals)
            this.emitChange()
          },
        },
        { state: replayed.state, pendingCommands: replayed.pendingCommands },
      )
      handle = { runner, ...meta }
      this.activeRuns.set(runId, handle)
    }

    const meta = {
      executionMode: handle.executionMode,
      demoScenario: handle.demoScenario,
      parentRunId: handle.parentRunId,
      forkedFromSeq: handle.forkedFromSeq,
    }
    const nextState = await handle.runner.resolveDocket(docketId, req.ruling, req.rationale)
    this.persistRunState(nextState, meta)
    if (handle.runner.isTerminal()) {
      handle.runner.ledger.close()
      this.activeRuns.delete(runId)
    }
    this.emitChange()
    return nextState
  }

  async cancelRun(runId: string, reason = 'Canceled by operator'): Promise<OrgState> {
    const handle = this.activeRuns.get(runId)
    if (!handle) {
      const detail = this.getRunDetail(runId)
      if (!detail) throw new Error(`Unknown organization run "${runId}".`)
      throw new Error(`Run "${runId}" is not active (status: ${detail.state.status}).`)
    }
    const nextState = await handle.runner.cancel(reason)
    this.persistRunState(nextState, {
      executionMode: handle.executionMode,
      demoScenario: handle.demoScenario,
      parentRunId: handle.parentRunId,
      forkedFromSeq: handle.forkedFromSeq,
    })
    handle.runner.ledger.close()
    this.activeRuns.delete(runId)
    this.emitChange()
    return nextState
  }

  injectChaos(runId: string, req: InjectChaosRequest): { ok: true; rule: ChaosFaultRule } {
    const handle = this.activeRuns.get(runId)
    if (!handle) {
      throw new Error(`Cannot inject chaos into inactive run "${runId}".`)
    }
    const rule: ChaosFaultRule = {
      id: req.id ?? 'chaos-' + randomUUID().slice(0, 8),
      roleId: req.roleId,
      phaseId: req.phaseId,
      faultKind: req.faultKind,
      detail: req.detail,
      remainingTriggers: req.remainingTriggers ?? 1,
    }
    handle.runner.injectFault(rule)
    return { ok: true, rule }
  }

  async forkRun(sourceRunId: string, req: ForkOrgRunRequest): Promise<OrgRunSummary> {
    const sourceRow = this.readPersistedRunRow(sourceRunId)
    if (!sourceRow) throw new Error(`Unknown source run "${sourceRunId}".`)
    const sourceState = JSON.parse(sourceRow.state_json) as OrgState
    const sourceEntries = this.getRunEvents(sourceRunId)
    if (sourceEntries.length === 0) throw new Error(`Source run "${sourceRunId}" has no ledger events to fork.`)
    const maxSeq = sourceEntries.at(-1)!.seq
    if (req.uptoSeq > maxSeq) {
      throw new Error(`Cannot fork at seq ${req.uptoSeq}: source run only has ${maxSeq} events.`)
    }

    const defined = req.modifiedSpec
      ? defineOrg(req.modifiedSpec)
      : { spec: sourceState.spec, orgSpecHash: sourceState.orgSpecHash }

    const useDemo = req.simulateDemo ?? (sourceRow.execution_mode === 'simulated_demo')
    const demoScenario = req.demoScenario ?? sourceRow.demo_scenario ?? 'clean_verify'
    const { gateway, executionMode } = this.resolveGateway(defined.spec, useDemo, demoScenario)

    const newRunId = 'orgfork-' + randomUUID().slice(0, 12)
    const meta = {
      executionMode,
      demoScenario,
      parentRunId: sourceRunId,
      forkedFromSeq: req.uptoSeq,
    }

    const runner = OrgRunner.fromFork({
      newRunId,
      sourceEntries,
      uptoSeq: req.uptoSeq,
      spec: defined.spec,
      orgSpecHash: defined.orgSpecHash,
      signingSecret: this.signingSecret,
      gateway,
      ledger: this.makeLedger(newRunId),
      crystals: this.listCrystals(defined.spec.id),
      precedents: this.listPrecedents(defined.spec.id),
      onEvent: (_entry, state) => {
        this.persistRunState(state, meta)
        this.emitChange()
      },
      onPersistCrystals: (_oid, crystals) => {
        this.upsertCrystals(crystals)
        this.emitChange()
      },
    })

    const handle: ActiveRunHandle = { runner, ...meta }
    this.activeRuns.set(newRunId, handle)
    this.persistRunState(runner.getState(), meta)

    if (runner.getState().status === 'running') {
      const work = runner.start().finally(() => {
        this.persistRunState(runner.getState(), meta)
        if (runner.isTerminal()) {
          runner.ledger.close()
          this.activeRuns.delete(newRunId)
        }
        this.emitChange()
      })
      handle.inFlight = work
      if (req.awaitSettled) await work
      else work.catch(() => undefined)
    } else if (runner.isTerminal()) {
      runner.ledger.close()
      this.activeRuns.delete(newRunId)
    }

    this.emitChange()
    return this.toRunSummary(runner.getState(), defined.spec, meta)
  }

  snapshot(): OrgSnapshot {
    const orgs = this.listOrgs()
    const orgNames = new Map(orgs.map(o => [o.id, o.spec.name]))
    const runs = this.listRuns()
    const crystals = this.listCrystals()
    const precedents = this.listPrecedents()

    const openDockets: OrgSnapshot['openDockets'] = []
    for (const runSummary of runs) {
      if (runSummary.openDockets === 0) continue
      const row = this.readPersistedRunRow(runSummary.runId)
      if (!row) continue
      const state = JSON.parse(row.state_json) as OrgState
      for (const d of state.dockets) {
        if (d.status === 'open') {
          openDockets.push({
            ...d,
            orgId: state.orgId,
            orgName: orgNames.get(state.orgId) ?? state.spec.name,
          })
        }
      }
    }

    return { orgs, runs, crystals, precedents, openDockets }
  }

  async close(): Promise<void> {
    const shutdowns = [...this.activeRuns.values()].map(async handle => {
      try {
        // Preserve awaiting_docket runs intact across daemon restarts so executives can adjudicate after reboot!
        if (handle.runner.getState().status !== 'awaiting_docket' && !handle.runner.isTerminal()) {
          await handle.runner.cancel('Daemon shutting down')
        }
      } catch {
        // Ignore shutdown cancellation errors
      } finally {
        handle.runner.ledger.close()
      }
    })
    await Promise.allSettled(shutdowns)
    this.activeRuns.clear()
    this.db.close()
  }
}
