import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import { z } from 'zod'
import { canonicalJson, contentHash, hashJson } from '../kernel/canonical.js'
import { evidenceSchema } from '../kernel/events.js'
import { artifactSchema, digest, identifier, orgSpecSchema, summary } from '../kernel/spec.js'
import { EvidenceMemory } from './evidence-memory.js'
import { docketResolutionSchema, resolveOrganizationDocket } from './org-adjudication.js'
import { issueOrganizationCertificate } from './org-certificate.js'
import { checkInput, organizationCheck } from './org-checks.js'
import { OrgLedger, orgExecutionLeaseMs } from './org-ledger.js'
import { modelRouter, orgRouteSchema } from './org-models.js'
import { compileReorganization, reorganizationRegistrySchema } from './org-reorganization.js'
import { runOrganization } from './org-runner.js'
import { steerOrganization, steeringInputSchema } from './org-steering.js'

const configurationSchema = z.strictObject({
  spec: orgSpecSchema,
  artifact: artifactSchema,
  artifactText: z.string().min(1).max(512 * 1024),
  objective: summary,
  checks: z.array(organizationCheck).max(128).default([]),
  evidence: z.array(evidenceSchema).max(128).default([]),
  concurrency: z.number().int().min(1).max(16).default(4),
  reorganization: identifier.optional(),
})
type Configuration = z.infer<typeof configurationSchema>
export const controlRoutesSchema = z.array(orgRouteSchema).min(1).max(1024)
type Routes = z.infer<typeof controlRoutesSchema>
const jobStatus = z.enum(['queued', 'running', 'paused', 'awaiting-adjudication', 'complete', 'canceled', 'budget-breached', 'failed'])
type JobStatus = z.infer<typeof jobStatus>
const pageQuery = z.strictObject({
  before: z.string().regex(/^[1-9][0-9]{0,14}$/).transform(Number).optional(),
  limit: z.string().regex(/^[1-9][0-9]?$/).transform(Number).optional(),
  status: jobStatus.optional(),
})
type Job = { id: string; status: JobStatus; config: string; config_hash: string; intent: 'pause' | 'cancel' | null; last_error: string | null }
const serviceLease = 'org-control-plane'
const keyDigest = (key: string) => createHash('sha256').update(key).digest()
const outputLimit = 32 * 1024 * 1024

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function startOrganizationControl(options: {
  path: string
  routes: Routes
  credentials: NodeJS.ProcessEnv
  token: string
  port: number
  workers: number
  signer?: KeyObject
  memoryPath?: string
  registry?: z.infer<typeof reorganizationRegistrySchema>
}) {
  if (options.token.length < 32 || options.token.length > 1024) throw new Error('Use a control-plane token with at least 32 characters.')
  if (!Number.isInteger(options.workers) || options.workers < 1 || options.workers > 8) throw new Error('Choose 1 to 8 concurrent runs.')
  if (options.signer && (options.signer.type !== 'private' || options.signer.asymmetricKeyType !== 'ed25519')) {
    throw new Error('Use a private Ed25519 certificate key.')
  }
  const routeIds = new Set(options.routes.map(route => route.id))
  const registry = new Map((options.registry ? reorganizationRegistrySchema.parse(options.registry).plans : []).map(entry => {
    const plan = compileReorganization(entry.initial, entry.reorganization, routeIds)
    const roles = [...entry.initial.roles, ...plan.rules.flatMap(rule => rule.spec.roles)]
    modelRouter(options.routes, roles, options.credentials)
    return [entry.id, { initialHash: hashJson(entry.initial), fingerprint: hashJson(plan), plan, roles }] as const
  }))
  if (options.path !== ':memory:') closeSync(openSync(options.path, 'a', 0o600))
  const ledger = new OrgLedger(options.path)
  const owner = randomUUID()
  if (!ledger.acquire(serviceLease, owner)) {
    ledger.close()
    throw new Error('Another control plane already manages this database.')
  }
  let database: DatabaseSync
  try { database = new DatabaseSync(options.path) }
  catch (error) {
    ledger.release(serviceLease, owner)
    ledger.close()
    throw error
  }
  let memory: EvidenceMemory | undefined
  try {
    database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS org_jobs (
        id TEXT PRIMARY KEY,
        request_key TEXT UNIQUE NOT NULL,
        config_hash TEXT NOT NULL,
        config TEXT NOT NULL,
        status TEXT NOT NULL,
        intent TEXT,
        last_error TEXT,
        received_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS org_job_state ON org_jobs (status, received_at);
    `)
    if (options.memoryPath) memory = new EvidenceMemory(options.memoryPath)
  } catch (error) {
    database.close()
    ledger.release(serviceLease, owner)
    ledger.close()
    throw error
  }
  const token = keyDigest(options.token)
  const routeHash = hashJson(options.routes)
  const running = new Map<string, { signal: AbortController; task: Promise<void> }>()
  let stopping: Promise<void> | undefined
  let ready = false
  const app = express()
  app.disable('x-powered-by')
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, app)
  server.maxRequestsPerSocket = 100
  server.maxConnections = 64

  function registeredPlan(config: Configuration) {
    return config.reorganization === undefined ? undefined : registry.get(config.reorganization)
  }
  function configurationDigest(config: Configuration, registered: ReturnType<typeof registeredPlan>) {
    return hashJson({ config, routeHash, reorganization: registered?.fingerprint })
  }

  function find(id: string): Job {
    const result = database.prepare('SELECT id, status, config, config_hash, intent, last_error FROM org_jobs WHERE id = ?').get(id)
    if (!result) throw new RequestError(404, 'Unknown organization run.')
    return result as Job
  }
  function set(id: string, status: JobStatus, error: string | null = null) {
    database.prepare('UPDATE org_jobs SET status = ?, last_error = ?, intent = NULL WHERE id = ?').run(status, error, id)
  }
  function publicState(job: Job) {
    const snapshot = ledger.load(job.id)
    return { id: job.id, status: job.status, pendingAction: job.intent ?? undefined, error: job.last_error ?? undefined,
      head: snapshot?.head.hash, decision: snapshot?.state.decision, docket: snapshot?.state.docket, spent: snapshot?.state.spent,
      name: snapshot?.state.spec.name, phase: snapshot?.state.spec.phases[snapshot.state.phase].id,
      ...(snapshot?.state.viabilityPauses && { viabilityPauses: snapshot.state.viabilityPauses }),
      futurePhases: job.status === 'paused' && snapshot ? snapshot.state.spec.phases.flatMap((phase, index) =>
        index > snapshot.state.phase && !snapshot.state.steering?.some(entry => entry.phaseIndex === index) ? [phase.id] : []) : undefined,
      ...(snapshot?.state.reorganization && { specHash: snapshot.state.specHash, reorganizations: snapshot.state.reorganizationHistory }) }
  }

  function cancelJournal(id: string) {
    if (!ledger.acquire(id, owner)) throw new RequestError(409, 'An executor holds the run lease. Retry after it stops.')
    try {
      let snapshot = ledger.load(id)
      if (!snapshot || !['running', 'paused', 'awaiting-adjudication'].includes(snapshot.state.status)) return snapshot?.state.status ?? 'canceled'
      for (const [request, reservation] of snapshot.state.reservations) {
        if (reservation.settled) continue
        ledger.append({ run: id, owner, command: randomUUID(), expectedHead: snapshot.head.hash,
          event: { type: 'budget.settled', id: request, accounting: 'conservative', usage: reservation.limit } })
        snapshot = ledger.load(id)!
      }
      ledger.append({ run: id, owner, command: randomUUID(), expectedHead: snapshot.head.hash,
        event: { type: 'run.canceled', reason: 'Canceled through the institutional control plane.' } })
      return 'canceled' as const
    } finally {
      ledger.release(id, owner)
    }
  }

  try {
    const recover = database.prepare("SELECT id, status, config, config_hash, intent, last_error FROM org_jobs WHERE status IN ('running','awaiting-adjudication')").all()
    for (const row of recover as Job[]) {
      if (row.intent === 'cancel') {
        try { set(row.id, cancelJournal(row.id)) }
        catch (error) {
          if (!(error instanceof RequestError) || error.status !== 409) throw error
          database.prepare("UPDATE org_jobs SET status = 'paused', last_error = ? WHERE id = ?")
            .run('Cancellation is pending. Retry after the run lease expires.', row.id)
        }
      }
      else {
        const archived = ledger.load(row.id)?.state.status
        set(row.id, archived && archived !== 'running' ? archived : 'paused')
      }
    }
  } catch (error) {
    memory?.close()
    database.close()
    ledger.release(serviceLease, owner)
    ledger.close()
    throw error
  }

  function pump() {
    if (!ready || stopping) return
    while (running.size < options.workers) {
      const entry = database.prepare("SELECT id, status, config, config_hash, intent, last_error FROM org_jobs WHERE status = 'queued' ORDER BY received_at, rowid LIMIT 1").get()
      if (!entry) return
      const job = entry as Job
      set(job.id, 'running')
      const signal = new AbortController()
      const task = Promise.resolve().then(async () => {
        const config = configurationSchema.parse(JSON.parse(job.config))
        const registered = registeredPlan(config)
        if ((config.reorganization && !registered) || configurationDigest(config, registered) !== job.config_hash) {
          set(job.id, 'failed', 'The configured model routes or reorganization plan differ from those recorded at submission.')
          return
        }
        const models = modelRouter(options.routes, registered?.roles ?? config.spec.roles, options.credentials)
        const checks = checkInput(config.artifact, config.artifactText, config.checks)
        const result = await runOrganization(ledger, { ...config, run: job.id, checks, models, reorganization: registered?.plan, configurationHash: job.config_hash,
          resume: Boolean(ledger.load(job.id)), signal: signal.signal })
        if (find(job.id).intent === 'cancel') set(job.id, cancelJournal(job.id))
        else set(job.id, result.state.status)
      }).catch(() => {
        const pending = find(job.id).intent
        if (pending === 'cancel') {
          try { set(job.id, cancelJournal(job.id)) }
          catch { set(job.id, 'failed', 'The run could not be canceled. Check its journal and lease.') }
        } else if (signal.signal.aborted) set(job.id, 'paused')
        else set(job.id, 'failed', 'Execution could not finish. Check model routes and the run journal.')
      }).finally(() => {
        running.delete(job.id)
        pump()
      })
      running.set(job.id, { signal, task })
    }
  }

  app.use((request, response, next) => {
    const authorization = request.headers.authorization ?? ''
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.headers.origin || !/^127\.0\.0\.1(?::\d+)?$|^localhost(?::\d+)?$/.test(request.headers.host ?? '')) {
      return next(new RequestError(403, 'Use a loopback API client.'))
    }
    if (!authorization.startsWith('Bearer ') || authorization.length > 1050
      || !timingSafeEqual(keyDigest(authorization.slice(7)), token)) return next(new RequestError(401, 'Authentication required.'))
    if (stopping) return next(new RequestError(503, 'The control plane is closing.'))
    next()
  })
  app.use(express.json({ limit: '1mb', strict: true }))

  app.get('/v1/health', (_request, response) => {
    const statuses = database.prepare('SELECT status, count(*) AS count FROM org_jobs GROUP BY status').all()
    response.json({ ready, workerLimit: options.workers, activeWorkers: running.size, queueLimit: 64,
      byStatus: Object.fromEntries(statuses.map(row => [String(row.status), Number(row.count)])) })
  })
  app.get('/v1/runs', (request, response) => {
    const { before, limit = 25, status } = pageQuery.parse(request.query)
    const rows = database.prepare(`
      SELECT rowid, id, status, received_at FROM org_jobs
      WHERE rowid < ? AND (? IS NULL OR status = ?) ORDER BY rowid DESC LIMIT ?
    `).all(before ?? Number.MAX_SAFE_INTEGER, status ?? null, status ?? null, limit + 1)
    const visible = rows.slice(0, limit)
    response.json({
      runs: visible.map(row => ({ id: row.id, status: row.status, receivedAt: row.received_at })),
      next: rows.length > limit ? String(visible.at(-1)!.rowid) : null,
    })
  })
  app.post('/v1/runs', (request, response) => {
    const key = identifier.parse(request.get('Idempotency-Key'))
    const config = configurationSchema.parse(request.body)
    const registered = registeredPlan(config)
    if (config.reorganization && (!registered || registered.initialHash !== hashJson(config.spec))) {
      throw new RequestError(400, 'The reorganization registration must match the initial charter.')
    }
    if (contentHash(config.artifactText) !== config.artifact.sha256) throw new RequestError(400, 'The input differs from the pinned artifact.')
    if (config.checks.length > config.spec.budget.toolCalls) throw new RequestError(400, 'The checks exceed the tool-call budget.')
    const receipts = [...config.checks, ...config.evidence].map(item => item.id)
    if (new Set(receipts).size !== receipts.length || config.evidence.some(receipt => receipt.artifactHash !== config.artifact.sha256)) {
      throw new RequestError(400, 'The supplied evidence is inconsistent with the run.')
    }
    if (!registered) modelRouter(options.routes, config.spec.roles, options.credentials)
    checkInput(config.artifact, config.artifactText, config.checks)
    const configHash = configurationDigest(config, registered)
    const prior = database.prepare('SELECT id, config_hash FROM org_jobs WHERE request_key = ?').get(key)
    if (prior) {
      if (prior.config_hash !== configHash) throw new RequestError(409, 'This idempotency key is bound to a different run configuration.')
      response.status(200).json(publicState(find(String(prior.id))))
      return
    }
    const queued = database.prepare("SELECT count(*) AS count FROM org_jobs WHERE status IN ('queued','running')").get()
    if (Number(queued?.count) >= 64) throw new RequestError(503, 'The run queue is full.')
    const id = randomUUID()
    database.prepare("INSERT INTO org_jobs VALUES (?,?,?,?,'queued',NULL,NULL,?)")
      .run(id, key, configHash, canonicalJson(config), Date.now())
    response.status(202).json(publicState(find(id)))
    queueMicrotask(pump)
  })
  app.get('/v1/runs/:id', (request, response) => {
    response.json(publicState(find(identifier.parse(request.params.id))))
  })
  app.get('/v1/runs/:id/events', (request, response) => {
    const run = find(identifier.parse(request.params.id))
    const snapshot = ledger.load(run.id)
    if (!snapshot) throw new RequestError(409, 'The run has not started.')
    const expected = request.query.head === undefined ? undefined : digest.parse(request.query.head)
    if (expected && expected !== snapshot.head.hash) throw new RequestError(409, 'The journal head changed.')
    const data = ledger.export(run.id, expected)
    if (Buffer.byteLength(data) > outputLimit) throw new RequestError(413, 'The journal exceeds the network export limit.')
    response.type('application/x-ndjson').send(data)
  })
  app.get('/v1/runs/:id/certificate', (request, response) => {
    if (!options.signer) throw new RequestError(503, 'The service has no certificate signer.')
    const run = find(identifier.parse(request.params.id))
    const snapshot = ledger.load(run.id)
    if (!snapshot || snapshot.state.status !== 'complete') throw new RequestError(409, 'Adjudication is still pending.')
    const time = Date.now()
    response.json(issueOrganizationCertificate(ledger.records(run.id, snapshot.head.hash), {
      key: options.signer, expectedHead: snapshot.head.hash, issuedAt: time, expiresAt: time + 86_400_000,
    }))
  })
  app.get('/v1/organizations/:id/memory', (request, response) => {
    if (!memory) throw new RequestError(503, 'The service has no evidence memory database.')
    response.json(memory.current({ organization: identifier.parse(request.params.id), subject: identifier.parse(request.query.subject) }))
  })
  app.post('/v1/runs/:id/ruling', (request, response) => {
    const run = find(identifier.parse(request.params.id))
    const input = docketResolutionSchema.parse(request.body)
    const key = identifier.parse(request.get('Idempotency-Key'))
    if (run.status !== 'awaiting-adjudication' && run.status !== 'complete') throw new RequestError(409, 'The run has no adjudication docket.')
    try {
      const { snapshot } = resolveOrganizationDocket(ledger, run.id, input, key)
      set(run.id, snapshot.state.status)
    } catch (error) {
      throw new RequestError(409, error instanceof Error ? error.message : 'The ruling could not be recorded.')
    }
    response.json(publicState(find(run.id)))
  })

  app.post('/v1/runs/:id/steer', (request, response) => {
    const run = find(identifier.parse(request.params.id))
    const input = steeringInputSchema.parse(request.body)
    const key = identifier.parse(request.get('Idempotency-Key'))
    if ((run.status !== 'paused' && run.status !== 'complete') || run.intent) throw new RequestError(409, 'Pause the run before steering.')
    let head: string
    try {
      head = steerOrganization(ledger, run.id, input, key).record.hash
    } catch (error) {
      throw new RequestError(409, error instanceof Error ? error.message : 'The guidance could not be recorded.')
    }
    response.json({ ...publicState(run), steeringHead: head })
  })

  app.post('/v1/runs/:id/:action', (request, response) => {
    const job = find(identifier.parse(request.params.id))
    const action = request.params.action
    if (action !== 'pause' && action !== 'cancel' && action !== 'resume') throw new RequestError(404, 'Unknown run action.')
    if (action === 'resume') {
      if (job.intent === 'cancel') throw new RequestError(409, 'Cancellation is already pending.')
      if (job.status !== 'paused' && job.status !== 'failed') throw new RequestError(409, 'The run is not paused or failed.')
      set(job.id, 'queued')
      queueMicrotask(pump)
    } else if (job.status === 'running') {
      if (job.intent === 'cancel' && action === 'pause') throw new RequestError(409, 'Cancellation is already pending.')
      database.prepare('UPDATE org_jobs SET intent = ? WHERE id = ?').run(action, job.id)
      running.get(job.id)?.signal.abort()
    } else if (action === 'pause' && job.status === 'queued') set(job.id, 'paused')
    else if (action === 'cancel' && ['queued', 'paused', 'awaiting-adjudication', 'failed'].includes(job.status)) set(job.id, cancelJournal(job.id))
    else throw new RequestError(409, 'The action does not match the run state.')
    response.status(202).json(publicState(find(job.id)))
  })
  app.use((_request, _response, next) => next(new RequestError(404, 'Unknown control-plane endpoint.')))
  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    const status = error instanceof RequestError ? error.status : error instanceof z.ZodError || error instanceof SyntaxError ? 400
      : typeof error === 'object' && error && 'status' in error && error.status === 413 ? 413 : 500
    response.status(status).json({ error: error instanceof RequestError ? error.message
      : status === 400 ? 'Invalid request data.' : status === 413 ? 'The request exceeds the size limit.' : 'The control plane could not complete the request.' })
  })

  let resolveClosed!: () => void
  let rejectClosed!: (error: unknown) => void
  const closed = new Promise<void>((resolve, reject) => {
    resolveClosed = resolve
    rejectClosed = reject
  })
  void closed.catch(() => undefined)
  const renew = setInterval(() => {
    try { if (!ledger.renew(serviceLease, owner)) void close().catch(() => undefined) }
    catch { void close().catch(() => undefined) }
  }, orgExecutionLeaseMs / 4)
  renew.unref()
  function close() {
    if (stopping) return stopping
    ready = false
    clearInterval(renew)
    stopping = (async () => {
      for (const entry of running.values()) entry.signal.abort()
      await Promise.allSettled([...running.values()].map(entry => entry.task))
      if (server.listening) {
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      }
      memory?.close()
      database.close()
      ledger.release(serviceLease, owner)
      ledger.close()
    })()
    void stopping.then(resolveClosed, rejectClosed)
    return stopping
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const failed = (error: Error) => reject(error)
      server.once('error', failed)
      server.listen(options.port, '127.0.0.1', () => {
        server.off('error', failed)
        resolve()
      })
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('The organization control plane could not bind to loopback.')
    ready = true
    pump()
    return { url: 'http://127.0.0.1:' + address.port, close, closed }
  } catch (error) {
    await close()
    throw error
  }
}
