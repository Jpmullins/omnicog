import { randomUUID } from 'node:crypto'
import { chmodSync, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  createLivingCodebaseGuildCharter,
  createLivingResearchInstituteCharter,
  createPersistentWarRoomCharter,
  defineOrg,
  evaluateArtifactMutations,
  eventsToObservation,
  exportOrgTraceOtlp,
  generateEd25519KeyPair,
  HashChainedLedger,
  publicKeyFingerprint,
  reduceOrg,
  resolveEd25519PrivateKey,
  sha256Hex,
  tombstoneCrystal,
  verifyCertificateSignature,
  verifyCertificateWithPublicKey,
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
  OtlpTraceExport,
} from '../kernel/index.js'
import { backupOrgStore } from './org-backup.js'
import type { OrgBackupResult } from './org-backup.js'
import { DEFAULT_ORG_LEASE_TTL_MS, OrgExecutionLeases, sqliteWriteTransaction } from './org-lease.js'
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

export class OrgNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OrgNotFoundError'
  }
}

export type ProviderResolver = {
  listProviders: () => Provider[]
  getProviderKey: (providerId: string) => string | undefined
  isProviderAvailable: (provider: Provider) => boolean
}

type RunMeta = {
  executionMode: 'live_provider' | 'simulated_demo'
  demoScenario?: StartOrgRunRequest['demoScenario']
  parentRunId?: string
  forkedFromSeq?: number
}

type ActiveRunHandle = {
  runner: OrgRunner
  meta: RunMeta
  inFlight: Set<Promise<unknown>>
  leaseTimer?: ReturnType<typeof setInterval>
}

type LoadedSigningKey = {
  signingSecret: string
  publicKeyPem: string
  keyId: string
  trustedPublicKeys: Map<string, string>
}

const STRICT_PKCS8_PEM = /^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----$/
const STRICT_SPKI_PEM = /^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----$/

function lstatIfPresent(filePath: string) {
  try {
    return lstatSync(filePath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw err
  }
}

function writeAtomicRegularFile(filePath: string, content: string, mode: number): void {
  const existing = lstatIfPresent(filePath)
  if (existing && !existing.isFile()) {
    throw new Error(`${filePath} is not a regular file; refusing to follow symlink or directory.`)
  }
  const tmpPath = filePath + '.tmp-' + randomUUID().slice(0, 8)
  const fd = openSync(tmpPath, 'wx', mode)
  try {
    writeFileSync(fd, content, 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  chmodSync(tmpPath, mode)
  renameSync(tmpPath, filePath)
}

/**
 * Atomically creates an Ed25519 PKCS#8 private key (`org-signing-ed25519.pem`, O_CREAT | O_EXCL, 0600),
 * publishes its SPKI public key (`org-signing.pub`, 0644), and preserves any prior trusted public keys
 * (e.g. from a restored backup whose private key was intentionally excluded) in `org-signing-trusted.json`
 * so historical certificates remain verifiable after restore or key rotation.
 */
function loadOrCreateSigningKey(directory: string): LoadedSigningKey {
  const pemPath = join(directory, 'org-signing-ed25519.pem')
  const pubPath = join(directory, 'org-signing.pub')
  const trustedPath = join(directory, 'org-signing-trusted.json')
  const legacyPath = join(directory, 'org-signing.key')

  const trustedPublicKeys = new Map<string, string>()

  // Load any previously archived trusted public keys
  const trustedStat = lstatIfPresent(trustedPath)
  if (trustedStat) {
    if (!trustedStat.isFile()) {
      throw new Error('org-signing-trusted.json is not a regular file; refusing to follow symlink or directory.')
    }
    const parsed = JSON.parse(readFileSync(trustedPath, 'utf8')) as Record<string, string>
    for (const pem of Object.values(parsed)) {
      if (typeof pem === 'string' && STRICT_SPKI_PEM.test(pem.trim())) {
        const keyId = publicKeyFingerprint(pem)
        trustedPublicKeys.set(keyId, pem.trim() + '\n')
      }
    }
  }

  // Also capture any existing org-signing.pub BEFORE publishing a new active key (crucial for backup restore!)
  const existingPubStat = lstatIfPresent(pubPath)
  if (existingPubStat) {
    if (!existingPubStat.isFile()) {
      throw new Error('org-signing.pub is not a regular file; refusing to follow symlink or directory.')
    }
    const priorPub = readFileSync(pubPath, 'utf8').trim()
    if (STRICT_SPKI_PEM.test(priorPub)) {
      const priorKeyId = publicKeyFingerprint(priorPub)
      trustedPublicKeys.set(priorKeyId, priorPub + '\n')
    }
  }

  const persistPublicKeyring = (activeKeyId: string, activePublicKeyPem: string) => {
    trustedPublicKeys.set(activeKeyId, activePublicKeyPem.trim() + '\n')
    writeAtomicRegularFile(pubPath, activePublicKeyPem.trim() + '\n', 0o644)
    const obj: Record<string, string> = {}
    for (const [k, v] of [...trustedPublicKeys.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      obj[k] = v
    }
    writeAtomicRegularFile(trustedPath, JSON.stringify(obj, null, 2) + '\n', 0o644)
  }

  const pemStat = lstatIfPresent(pemPath)
  if (pemStat && !pemStat.isFile()) {
    throw new Error('org-signing-ed25519.pem is not a regular file; refusing to follow symlink or directory.')
  }

  const legacyStat = lstatIfPresent(legacyPath)
  if (legacyStat && !legacyStat.isFile()) {
    throw new Error('org-signing.key is not a regular file; refusing to follow symlink or directory.')
  }

  // Backward compatibility with pre-Ed25519 data directories
  if (!pemStat && legacyStat) {
    chmodSync(legacyPath, 0o600)
    const legacySeed = readFileSync(legacyPath, 'utf8').trim()
    if (legacySeed.length < 32) {
      throw new Error('Existing org-signing.key is corrupted (< 32 chars); refusing to rotate automatically.')
    }
    const resolved = resolveEd25519PrivateKey(legacySeed)
    persistPublicKeyring(resolved.keyId, resolved.publicKeyPem)
    return { signingSecret: legacySeed, publicKeyPem: resolved.publicKeyPem, keyId: resolved.keyId, trustedPublicKeys }
  }

  if (!pemStat) {
    const generated = generateEd25519KeyPair()
    try {
      writeFileSync(pemPath, generated.privateKeyPem, { mode: 0o600, flag: 'wx' })
      chmodSync(pemPath, 0o600)
      persistPublicKeyring(generated.keyId, generated.publicKeyPem)
      return {
        signingSecret: generated.privateKeyPem,
        publicKeyPem: generated.publicKeyPem,
        keyId: generated.keyId,
        trustedPublicKeys,
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }

  const finalPemStat = lstatSync(pemPath)
  if (!finalPemStat.isFile()) {
    throw new Error('org-signing-ed25519.pem is not a regular file; refusing to follow symlink or directory.')
  }
  chmodSync(pemPath, 0o600)
  const existingPem = readFileSync(pemPath, 'utf8').trim()
  if (!STRICT_PKCS8_PEM.test(existingPem)) {
    throw new Error('Existing org-signing-ed25519.pem is corrupted (not a valid PKCS#8 PRIVATE KEY PEM); refusing to derive fallback key.')
  }
  const resolved = resolveEd25519PrivateKey(existingPem)
  persistPublicKeyring(resolved.keyId, resolved.publicKeyPem)
  return {
    signingSecret: existingPem,
    publicKeyPem: resolved.publicKeyPem,
    keyId: resolved.keyId,
    trustedPublicKeys,
  }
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
      return {
        text: JSON.stringify({
          verdict: 'verified',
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
 * Persistent Institutional Control Plane backed by a single shared SQLite WAL connection (`orgs.sqlite`)
 * and per-run hash-chained JSONL audit ledgers (`org-ledgers/<runId>.jsonl`).
 */
export class OrgService {
  private readonly storeDirectory: string
  private readonly db: DatabaseSync
  private readonly leases: OrgExecutionLeases
  private readonly leaseTtlMs: number
  private readonly ownerId: string
  private readonly ledgerDir: string
  private readonly signingSecret: string
  private readonly publicKeyPem: string
  private readonly signingKeyId: string
  private readonly trustedPublicKeys: Map<string, string>
  private readonly activeRuns = new Map<string, ActiveRunHandle>()
  private readonly busyRuns = new Set<string>()
  private closing = false
  private dbClosed = false
  onChange?: () => void

  constructor(
    directory: string,
    private readonly providerResolver: ProviderResolver,
    options: { leaseTtlMs?: number } = {},
  ) {
    this.storeDirectory = directory
    this.leaseTtlMs = options.leaseTtlMs ?? DEFAULT_ORG_LEASE_TTL_MS
    this.ownerId = 'org-svc-' + randomUUID().slice(0, 12)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.ledgerDir = join(directory, 'org-ledgers')
    mkdirSync(this.ledgerDir, { recursive: true, mode: 0o700 })
    const loadedKey = loadOrCreateSigningKey(directory)
    this.signingSecret = loadedKey.signingSecret
    this.publicKeyPem = loadedKey.publicKeyPem
    this.signingKeyId = loadedKey.keyId
    this.trustedPublicKeys = loadedKey.trustedPublicKeys

    this.db = new DatabaseSync(join(directory, 'orgs.sqlite'))
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;')
    this.leases = new OrgExecutionLeases(this.db)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS orgs (
        id TEXT PRIMARY KEY,
        spec_json TEXT NOT NULL,
        spec_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS org_events (
        run_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        at INTEGER NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        event_json TEXT NOT NULL,
        PRIMARY KEY (run_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_org_events_run ON org_events(run_id, seq);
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
    this.reconcileInterruptedRunsOnStartup()
  }

  private assertNotClosing(): void {
    if (this.closing) throw new Error('OrgService is shutting down.')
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

  /**
   * Synchronously transitions any runs left in `running`/`queued` after an unclean crash
   * (SIGKILL/OOM) cleanly to `canceled` in the hash-chained ledger while leaving
   * `awaiting_docket` runs intact.
   */
  private reconcileInterruptedRunsOnStartup(): void {
    const rows = this.db
      .prepare(`SELECT run_id, execution_mode, demo_scenario, parent_run_id, forked_from_seq, state_json FROM org_runs WHERE status IN ('running', 'queued')`)
      .all() as {
        run_id: string
        execution_mode: 'live_provider' | 'simulated_demo'
        demo_scenario: StartOrgRunRequest['demoScenario'] | null
        parent_run_id: string | null
        forked_from_seq: number | null
        state_json: string
      }[]

    for (const row of rows) {
      if (!this.leases.acquire(row.run_id, this.ownerId, this.leaseTtlMs)) {
        // Actively leased by another live daemon instance; never cancel or touch it!
        continue
      }
      let ledger: HashChainedLedger | undefined
      try {
        const persisted = JSON.parse(row.state_json) as OrgState
        const entries = this.getRunEvents(row.run_id)
        ledger = this.makeLedger(row.run_id)
        const replayed = OrgRunner.replayPrefixToState({
          newRunId: row.run_id,
          sourceRunId: row.run_id,
          entries,
          uptoSeq: entries.at(-1)?.seq ?? 0,
          spec: persisted.spec,
          orgSpecHash: persisted.orgSpecHash,
          signingSecret: this.signingSecret,
          fallbackObjective: persisted.objective,
          fallbackArtifactRef: persisted.artifactRef,
          fallbackVersionPins: persisted.versionPins,
          fallbackStartedAt: persisted.startedAt,
        })
        let finalState = replayed.state
        if (finalState.status === 'running' || finalState.status === 'queued') {
          const cancelEvent = {
            type: 'run_canceled' as const,
            at: Date.now(),
            reason: 'Daemon restarted unexpectedly while run was in flight.',
          }
          const step = reduceOrg(finalState, cancelEvent, this.signingSecret)
          ledger.append(row.run_id, cancelEvent)
          for (const auditEvent of step.auditEvents) {
            ledger.append(row.run_id, auditEvent)
          }
          finalState = step.state
        }
        this.persistRunState(finalState, {
          executionMode: row.execution_mode,
          demoScenario: row.demo_scenario ?? undefined,
          parentRunId: row.parent_run_id ?? undefined,
          forkedFromSeq: row.forked_from_seq ?? undefined,
        })
      } catch {
        // Never prevent daemon startup if an old corrupted row cannot be replayed
      } finally {
        ledger?.close()
        this.leases.release(row.run_id, this.ownerId)
      }
    }
  }

  private acquireLeaseOrThrow(runId: string): void {
    if (!this.leases.acquire(runId, this.ownerId, this.leaseTtlMs)) {
      const holder = this.leases.currentOwner(runId)
      throw new Error(
        `Run "${runId}" is currently leased by another active daemon instance${holder ? ` ("${holder}")` : ''}.`,
      )
    }
  }

  private startLeaseHeartbeat(runId: string, handle: ActiveRunHandle): void {
    this.stopLeaseHeartbeat(handle)
    const intervalMs = Math.max(50, Math.floor(this.leaseTtlMs / 3))
    const timer = setInterval(() => {
      if (this.dbClosed || this.closing) {
        this.stopLeaseHeartbeat(handle)
        return
      }
      if (!this.leases.renew(runId, this.ownerId, this.leaseTtlMs)) {
        this.stopLeaseHeartbeat(handle)
        this.activeRuns.delete(runId)
        void handle.runner.abortShadow('Execution lease lost to another daemon instance')
      }
    }, intervalMs)
    timer.unref?.()
    handle.leaseTimer = timer
  }

  private stopLeaseHeartbeat(handle: ActiveRunHandle): void {
    if (handle.leaseTimer) {
      clearInterval(handle.leaseTimer)
      handle.leaseTimer = undefined
    }
  }

  private releaseRunLease(runId: string, handle?: ActiveRunHandle): void {
    if (handle) this.stopLeaseHeartbeat(handle)
    if (!this.dbClosed) {
      try {
        this.leases.release(runId, this.ownerId)
      } catch {
        // Ignore release errors during shutdown
      }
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
    const jsonlPath = resolve(this.ledgerDir, runId + '.jsonl')
    const baseDir = resolve(this.ledgerDir) + sep
    if (!jsonlPath.startsWith(baseDir)) {
      throw new Error('Invalid runId ledger path containment violation.')
    }
    return new HashChainedLedger({
      db: this.db,
      jsonlPath,
      beforeWrite: id => {
        this.leases.assertOwned(id, this.ownerId)
        this.leases.renew(id, this.ownerId, this.leaseTtlMs)
      },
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
    const unavailable: string[] = []
    for (const pid of requiredIds) {
      const matched = byId.get(pid) ?? configured.find(p => p.name.toLowerCase() === pid.toLowerCase())
      if (!matched) {
        missing.push(pid)
        continue
      }
      if (!this.providerResolver.isProviderAvailable(matched)) {
        unavailable.push(pid)
        continue
      }
      entries[pid] = {
        provider: matched,
        getKey: () => this.providerResolver.getProviderKey(matched.id),
      }
    }

    if (missing.length > 0) {
      throw new Error(
        `Missing configured provider connection(s) for charter roles: ${missing.join(', ')}. ` +
        'Connect these providers in Omnicog or pass simulateDemo: true for an offline demo run.',
      )
    }
    if (unavailable.length > 0) {
      throw new Error(
        `Provider connection(s) require reconnection (missing/expired credential or SSH tunnel): ${unavailable.join(', ')}.`,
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

  private requireOrg(orgId: string): OrgRecord {
    const org = this.getOrg(orgId)
    if (!org) throw new OrgNotFoundError(`Unknown organization "${orgId}".`)
    return org
  }

  createOrg(req: CreateOrgRequest): OrgRecord {
    this.assertNotClosing()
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
    this.assertNotClosing()
    const existing = this.requireOrg(orgId)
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
    if (orgId) this.requireOrg(orgId)
    const rows = orgId
      ? (this.db.prepare('SELECT crystal_json FROM org_crystals WHERE org_id = ? ORDER BY updated_at DESC').all(orgId) as { crystal_json: string }[])
      : (this.db.prepare('SELECT crystal_json FROM org_crystals ORDER BY updated_at DESC').all() as { crystal_json: string }[])
    return rows.map(r => JSON.parse(r.crystal_json) as KnowledgeCrystal)
  }

  private upsertCrystals(crystals: readonly KnowledgeCrystal[]): void {
    if (crystals.length === 0 || this.dbClosed) return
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
    this.assertNotClosing()
    this.requireOrg(orgId)
    const existing = this.listCrystals(orgId)
    const now = Date.now()

    if ('crystalId' in req) {
      if (!existing.some(c => c.id === req.crystalId)) {
        throw new OrgNotFoundError(`Unknown Knowledge Crystal "${req.crystalId}" in organization "${orgId}".`)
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
    if (orgId) this.requireOrg(orgId)
    const rows = orgId
      ? (this.db.prepare('SELECT precedent_json FROM org_precedents WHERE org_id = ? ORDER BY created_at DESC').all(orgId) as { precedent_json: string }[])
      : (this.db.prepare('SELECT precedent_json FROM org_precedents ORDER BY created_at DESC').all() as { precedent_json: string }[])
    return rows.map(r => JSON.parse(r.precedent_json) as HumanPrecedent)
  }

  private upsertPrecedents(precedents: readonly HumanPrecedent[]): void {
    if (precedents.length === 0 || this.dbClosed) return
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO org_precedents (id, org_id, docket_id, precedent_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    for (const p of precedents) {
      stmt.run(p.id, p.orgId, p.docketId, JSON.stringify(p), p.createdAt)
    }
  }

  private persistRunState(state: OrgState, meta: RunMeta): void {
    if (this.dbClosed) return
    sqliteWriteTransaction(this.db, () => {
      this.leases.assertOwned(state.runId, this.ownerId)
      this.leases.renew(state.runId, this.ownerId, this.leaseTtlMs)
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
    })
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

  private trackHandleWork<T>(handle: ActiveRunHandle, promise: Promise<T>): Promise<T> {
    handle.inFlight.add(promise)
    promise.finally(() => {
      handle.inFlight.delete(promise)
    })
    return promise
  }

  async startRun(orgId: string, req: StartOrgRunRequest): Promise<OrgRunSummary> {
    this.assertNotClosing()
    const org = this.requireOrg(orgId)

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

    const meta: RunMeta = { executionMode, demoScenario: req.simulateDemo ? req.demoScenario : undefined }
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

    this.acquireLeaseOrThrow(runId)
    const handle: ActiveRunHandle = { runner, meta, inFlight: new Set() }
    this.activeRuns.set(runId, handle)
    this.startLeaseHeartbeat(runId, handle)
    this.persistRunState(runner.getState(), meta)

    const work = this.trackHandleWork(
      handle,
      runner.start().finally(() => {
        const finalState = runner.getState()
        try {
          this.persistRunState(finalState, meta)
        } catch {
          // Lease may have been lost
        }
        if (runner.isTerminal()) {
          runner.ledger.close()
          this.activeRuns.delete(runId)
          this.releaseRunLease(runId, handle)
        } else if (finalState.status === 'awaiting_docket') {
          // Release lease while idle awaiting human operator so another daemon/restart can cleanly resume
          this.releaseRunLease(runId, handle)
        }
        this.emitChange()
      }),
    )

    if (req.awaitSettled) {
      await work
    } else {
      work.catch(() => undefined)
    }

    return this.toRunSummary(runner.getState(), org.spec, meta)
  }

  private toRunSummary(state: OrgState, spec: OrgSpec, meta: RunMeta): OrgRunSummary {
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

  listRuns(orgId?: string, limit = 100): OrgRunSummary[] {
    if (orgId) this.requireOrg(orgId)
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)))
    const rows = orgId
      ? (this.db.prepare('SELECT state_json, execution_mode, parent_run_id, forked_from_seq FROM org_runs WHERE org_id = ? ORDER BY updated_at DESC LIMIT ?').all(orgId, safeLimit) as { state_json: string; execution_mode: 'live_provider' | 'simulated_demo'; parent_run_id: string | null; forked_from_seq: number | null }[])
      : (this.db.prepare('SELECT state_json, execution_mode, parent_run_id, forked_from_seq FROM org_runs ORDER BY updated_at DESC LIMIT ?').all(safeLimit) as { state_json: string; execution_mode: 'live_provider' | 'simulated_demo'; parent_run_id: string | null; forked_from_seq: number | null }[])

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
    const ledger = new HashChainedLedger({ db: this.db })
    return ledger.readRun(runId)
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

  getPublicKey(): { keyId: string; publicKeyPem: string; algorithm: 'ed25519' } {
    return {
      keyId: this.signingKeyId,
      publicKeyPem: this.publicKeyPem,
      algorithm: 'ed25519',
    }
  }

  getRunTraceOtlp(runId: string): OtlpTraceExport {
    const detail = this.getRunDetail(runId)
    if (!detail) throw new OrgNotFoundError(`Unknown organization run "${runId}".`)
    return exportOrgTraceOtlp(detail.entries, detail.state)
  }

  async createBackup(destinationDir?: string): Promise<OrgBackupResult> {
    this.assertNotClosing()
    const resolvedDest = destinationDir
      ?? join(dirname(resolve(this.storeDirectory)), 'org-backups', 'org-backup-' + Date.now() + '-' + randomUUID().slice(0, 8))
    return backupOrgStore(this.storeDirectory, resolvedDest)
  }

  getRunCertificate(runId: string): OrgCertificateVerification {
    const detail = this.getRunDetail(runId)
    if (!detail) throw new OrgNotFoundError(`Unknown organization run "${runId}".`)
    if (!detail.state.certificate) {
      throw new Error(`Run "${runId}" has not issued an Organization Certificate yet (status: ${detail.state.status}).`)
    }
    const cert = detail.state.certificate
    let signatureValid = false
    if (cert.signingKeyId === 'cie-kernel-hmac-v1') {
      signatureValid = verifyCertificateSignature(cert, this.signingSecret, { allowLegacyHmac: true })
    } else {
      const trustedPem = this.trustedPublicKeys.get(cert.signingKeyId) ?? this.publicKeyPem
      signatureValid = verifyCertificateWithPublicKey(cert, trustedPem)
    }
    return {
      certificate: cert,
      signatureValid,
      ledgerValid: detail.ledgerValid,
      ledgerEntryCount: detail.entries.length,
    }
  }

  getRunObservation(runId: string): Observation {
    const detail = this.getRunDetail(runId)
    if (!detail) throw new OrgNotFoundError(`Unknown organization run "${runId}".`)
    const live = this.activeRuns.has(runId) && !['verified', 'rejected', 'escalated_dissent', 'aborted_toctou', 'budget_exhausted', 'canceled'].includes(detail.state.status)
    return eventsToObservation(detail.entries, detail.state.spec, {
      runId,
      live,
      title: `${detail.state.spec.name} · ${detail.state.artifactRef}`,
    })
  }

  private hydratePausedRun(runId: string, row: NonNullable<ReturnType<OrgService['readPersistedRunRow']>>, allowSimulatedFallback = false): ActiveRunHandle {
    const persistedState = JSON.parse(row.state_json) as OrgState
    const entries = this.getRunEvents(runId)
    const { gateway, executionMode } = allowSimulatedFallback
      ? { gateway: createDemoGateway('clean_verify'), executionMode: row.execution_mode }
      : this.resolveGateway(
          persistedState.spec,
          row.execution_mode === 'simulated_demo',
          row.demo_scenario ?? undefined,
        )

    const replayed = OrgRunner.replayPrefixToState({
      newRunId: runId,
      sourceRunId: runId,
      entries,
      uptoSeq: entries.at(-1)?.seq ?? 0,
      spec: persistedState.spec,
      orgSpecHash: persistedState.orgSpecHash,
      signingSecret: this.signingSecret,
      crystals: this.listCrystals(persistedState.orgId),
      precedents: this.listPrecedents(persistedState.orgId),
      fallbackObjective: persistedState.objective,
      fallbackArtifactRef: persistedState.artifactRef,
      fallbackVersionPins: persistedState.versionPins,
      fallbackStartedAt: persistedState.startedAt,
    })

    const meta: RunMeta = {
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
    this.acquireLeaseOrThrow(runId)
    const handle: ActiveRunHandle = { runner, meta, inFlight: new Set() }
    this.activeRuns.set(runId, handle)
    this.startLeaseHeartbeat(runId, handle)
    return handle
  }

  async resolveDocket(runId: string, docketId: string, req: ResolveDocketRequest): Promise<OrgState> {
    this.assertNotClosing()
    if (this.busyRuns.has(runId)) {
      throw new Error(`Run "${runId}" already has an adjudication or control mutation in progress.`)
    }
    const row = this.readPersistedRunRow(runId)
    if (!row) throw new OrgNotFoundError(`Unknown organization run "${runId}".`)

    this.busyRuns.add(runId)
    try {
      let handle = this.activeRuns.get(runId)
      if (!handle) {
        const persistedState = JSON.parse(row.state_json) as OrgState
        if (persistedState.status !== 'awaiting_docket') {
          throw new Error(`Run "${runId}" is not awaiting docket resolution (status: ${persistedState.status}).`)
        }
        handle = this.hydratePausedRun(runId, row)
      } else {
        this.acquireLeaseOrThrow(runId)
        this.startLeaseHeartbeat(runId, handle)
      }

      const currentState = handle.runner.getState()
      const targetDocket = currentState.dockets.find(d => d.id === docketId)
      if (!targetDocket) {
        throw new OrgNotFoundError(`Unknown docket "${docketId}" in run "${runId}".`)
      }
      if (targetDocket.status !== 'open') {
        throw new Error(`Docket "${docketId}" is already resolved.`)
      }

      const { state: immediateState, work } = handle.runner.startDocketResolution(docketId, req.ruling, req.rationale)
      this.persistRunState(immediateState, handle.meta)
      const tracked = this.trackHandleWork(
        handle,
        work.then(finalState => {
          this.persistRunState(finalState, handle.meta)
          return finalState
        }).finally(() => {
          const cur = handle.runner.getState()
          try {
            this.persistRunState(cur, handle.meta)
          } catch {
            // Lease may have been lost
          }
          if (handle.runner.isTerminal()) {
            handle.runner.ledger.close()
            this.activeRuns.delete(runId)
            this.releaseRunLease(runId, handle)
          } else if (cur.status === 'awaiting_docket') {
            this.releaseRunLease(runId, handle)
          }
          this.emitChange()
        }),
      )

      if (req.awaitSettled === false) {
        tracked.catch(() => undefined)
        this.emitChange()
        return immediateState
      }

      const nextState = await tracked
      this.emitChange()
      return nextState
    } finally {
      this.busyRuns.delete(runId)
    }
  }

  async cancelRun(runId: string, reason = 'Canceled by operator'): Promise<OrgState> {
    this.assertNotClosing()
    const row = this.readPersistedRunRow(runId)
    if (!row) throw new OrgNotFoundError(`Unknown organization run "${runId}".`)

    let handle = this.activeRuns.get(runId)
    if (!handle) {
      const persistedState = JSON.parse(row.state_json) as OrgState
      if (persistedState.status !== 'awaiting_docket') {
        throw new Error(`Run "${runId}" is not active (status: ${persistedState.status}).`)
      }
      // Hydrate paused awaiting_docket run after restart so operator can cleanly cancel it!
      handle = this.hydratePausedRun(runId, row, true)
    } else {
      this.acquireLeaseOrThrow(runId)
    }

    const nextState = await this.trackHandleWork(handle, handle.runner.cancel(reason))
    this.persistRunState(nextState, handle.meta)
    handle.runner.ledger.close()
    this.activeRuns.delete(runId)
    this.releaseRunLease(runId, handle)
    this.emitChange()
    return nextState
  }

  injectChaos(runId: string, req: InjectChaosRequest): { ok: true; rule: ChaosFaultRule } {
    this.assertNotClosing()
    let handle = this.activeRuns.get(runId)
    if (!handle) {
      const row = this.readPersistedRunRow(runId)
      if (!row) throw new OrgNotFoundError(`Unknown organization run "${runId}".`)
      const persistedState = JSON.parse(row.state_json) as OrgState
      if (persistedState.status !== 'awaiting_docket') {
        throw new Error(`Cannot inject chaos into inactive run "${runId}" (status: ${row.status}).`)
      }
      handle = this.hydratePausedRun(runId, row)
      // Release lease immediately if still paused in awaiting_docket so another instance is not blocked
      if (handle.runner.getState().status === 'awaiting_docket') {
        this.releaseRunLease(runId, handle)
      }
    } else if (handle.runner.getState().status === 'running') {
      this.leases.assertOwned(runId, this.ownerId)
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
    this.assertNotClosing()
    const sourceRow = this.readPersistedRunRow(sourceRunId)
    if (!sourceRow) throw new OrgNotFoundError(`Unknown source run "${sourceRunId}".`)
    const sourceState = JSON.parse(sourceRow.state_json) as OrgState
    const sourceEntries = this.getRunEvents(sourceRunId)
    if (sourceEntries.length === 0) throw new Error(`Source run "${sourceRunId}" has no ledger events to fork.`)
    const maxSeq = sourceEntries.at(-1)!.seq
    if (req.uptoSeq > maxSeq) {
      throw new Error(`Cannot fork at seq ${req.uptoSeq}: source run only has ${maxSeq} events.`)
    }
    const startEntry = sourceEntries.find(e => e.event.type === 'run_started')
    if (startEntry && req.uptoSeq < startEntry.seq) {
      throw new Error(`Cannot fork at seq ${req.uptoSeq} before run_started (seq ${startEntry.seq}).`)
    }

    if (req.modifiedSpec && req.modifiedSpec.id !== sourceState.orgId) {
      throw new Error(`Fork modifiedSpec.id ("${req.modifiedSpec.id}") must match source organization "${sourceState.orgId}".`)
    }
    const defined = req.modifiedSpec
      ? defineOrg(req.modifiedSpec)
      : { spec: sourceState.spec, orgSpecHash: sourceState.orgSpecHash }

    const useDemo = req.simulateDemo ?? (sourceRow.execution_mode === 'simulated_demo')
    const demoScenario = useDemo ? (req.demoScenario ?? sourceRow.demo_scenario ?? 'clean_verify') : undefined
    const { gateway, executionMode } = this.resolveGateway(defined.spec, useDemo, demoScenario)

    const newRunId = 'orgfork-' + randomUUID().slice(0, 12)
    const meta: RunMeta = {
      executionMode,
      demoScenario,
      parentRunId: sourceRunId,
      forkedFromSeq: req.uptoSeq,
    }

    // Acquire lease BEFORE OrgRunner.fromFork() writes any forked ledger entries!
    this.acquireLeaseOrThrow(newRunId)
    let runner: OrgRunner
    try {
      runner = OrgRunner.fromFork({
        newRunId,
        sourceRunId,
        sourceEntries,
        uptoSeq: req.uptoSeq,
        spec: defined.spec,
        orgSpecHash: defined.orgSpecHash,
        signingSecret: this.signingSecret,
        gateway,
        ledger: this.makeLedger(newRunId),
        crystals: this.listCrystals(defined.spec.id),
        precedents: this.listPrecedents(defined.spec.id),
        fallbackObjective: sourceState.objective,
        fallbackArtifactRef: sourceState.artifactRef,
        fallbackVersionPins: sourceState.versionPins,
        fallbackStartedAt: sourceState.startedAt,
        onEvent: (_entry, state) => {
          this.persistRunState(state, meta)
          this.emitChange()
        },
        onPersistCrystals: (_oid, crystals) => {
          this.upsertCrystals(crystals)
          this.emitChange()
        },
      })
    } catch (err) {
      this.releaseRunLease(newRunId)
      throw err
    }

    const handle: ActiveRunHandle = { runner, meta, inFlight: new Set() }
    this.activeRuns.set(newRunId, handle)
    this.startLeaseHeartbeat(newRunId, handle)
    this.persistRunState(runner.getState(), meta)

    const initialStatus = runner.getState().status
    if (initialStatus === 'running' || initialStatus === 'queued') {
      const work = this.trackHandleWork(
        handle,
        runner.start().finally(() => {
          const finalState = runner.getState()
          try {
            this.persistRunState(finalState, meta)
          } catch {
            // Lease may have been lost
          }
          if (runner.isTerminal()) {
            runner.ledger.close()
            this.activeRuns.delete(newRunId)
            this.releaseRunLease(newRunId, handle)
          } else if (finalState.status === 'awaiting_docket') {
            this.releaseRunLease(newRunId, handle)
          }
          this.emitChange()
        }),
      )
      if (req.awaitSettled) await work
      else work.catch(() => undefined)
    } else if (runner.isTerminal()) {
      runner.ledger.close()
      this.activeRuns.delete(newRunId)
      this.releaseRunLease(newRunId, handle)
    } else if (initialStatus === 'awaiting_docket') {
      this.releaseRunLease(newRunId, handle)
    }

    this.emitChange()
    return this.toRunSummary(runner.getState(), defined.spec, meta)
  }

  snapshot(): OrgSnapshot {
    const orgs = this.listOrgs()
    const orgNames = new Map(orgs.map(o => [o.id, o.spec.name]))
    const rows = this.db
      .prepare('SELECT state_json, execution_mode, parent_run_id, forked_from_seq FROM org_runs ORDER BY updated_at DESC LIMIT 100')
      .all() as { state_json: string; execution_mode: 'live_provider' | 'simulated_demo'; parent_run_id: string | null; forked_from_seq: number | null }[]

    const runs: OrgRunSummary[] = []
    const openDockets: OrgSnapshot['openDockets'] = []
    for (const row of rows) {
      const state = JSON.parse(row.state_json) as OrgState
      runs.push(
        this.toRunSummary(state, state.spec, {
          executionMode: row.execution_mode,
          parentRunId: row.parent_run_id ?? undefined,
          forkedFromSeq: row.forked_from_seq ?? undefined,
        }),
      )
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

    return {
      orgs,
      runs,
      crystals: this.listCrystals(),
      precedents: this.listPrecedents(),
      openDockets,
    }
  }

  async close(): Promise<void> {
    if (this.closing) return
    this.closing = true

    const shutdowns = [...this.activeRuns.values()].map(async handle => {
      try {
        this.stopLeaseHeartbeat(handle)
        const status = handle.runner.getState().status
        if (status === 'awaiting_docket') {
          // Preserve awaiting_docket runs intact across daemon restarts, but abort dangling shadow LLM calls
          await handle.runner.abortShadow('Daemon shutting down')
        } else if (!handle.runner.isTerminal()) {
          if (this.leases.acquire(handle.runner.runId, this.ownerId, this.leaseTtlMs)) {
            await handle.runner.cancel('Daemon shutting down')
            this.persistRunState(handle.runner.getState(), handle.meta)
          }
        }
        await Promise.allSettled([...handle.inFlight])
        this.releaseRunLease(handle.runner.runId, handle)
      } catch {
        // Ignore shutdown errors
      } finally {
        handle.runner.ledger.close()
      }
    })
    await Promise.allSettled(shutdowns)
    this.activeRuns.clear()
    this.dbClosed = true
    this.db.close()
  }
}
