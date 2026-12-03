import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { chmodSync, existsSync, lstatSync, mkdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { commandSchema, providerCatalogKeySchema, providerRouteSchema, providerSchema, workflowLimits } from '../shared/protocol.js'
import { Engine } from './engine.js'
import { Store } from './store.js'
import { call, dataDirectory } from './transport.js'
import { listProviderModels, providerUrl, validateKey } from './providers.js'
import { CodingRuntime } from './coding.js'
import { AgUiBridge } from './ag-ui.js'
import { agUiCommandSchema } from '../shared/ag-ui.js'
import { workerId, workerSchema } from '../shared/workers.js'
import type { ResearchReader } from '../shared/research.js'
import { desktopSwarmMcp } from './swarm-mcp-ipc.js'
import type { SwarmMcpReader } from '../shared/swarm-mcp.js'
import { desktopResearch } from './research-ipc.js'
import { observeRun } from '../shared/observation.js'
import { assignmentProvider } from '../shared/assignment-models.js'
import { mcpDraftRequest, mcpShareCommand } from '../shared/mcp-swarm.js'
import type { SwarmViewData } from '../shared/mcp-swarm.js'
import {
  backupOrgStoreRequestSchema,
  cancelOrgRunRequestSchema,
  createOrgRequestSchema,
  docketIdParamSchema,
  forkOrgRunRequestSchema,
  injectChaosRequestSchema,
  invalidateCrystalsRequestSchema,
  orgIdParamSchema,
  resolveDocketRequestSchema,
  runIdParamSchema,
  startOrgRunRequestSchema,
  updateCharterRequestSchema,
} from '../shared/org-protocol.js'
import { McpShare } from './mcp-share.js'
import { OrgNotFoundError, OrgService } from './org-service.js'
import type { Workspace } from '../shared/workspace.js'

async function read(request: IncomingMessage, allowEmpty = false): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > workflowLimits.bytes) throw new Error('Request too large.')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString().trim()
  if (!raw && allowEmpty) return {}
  return JSON.parse(raw)
}

export async function serve(directory: string, research?: ResearchReader, mcp?: SwarmMcpReader) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const socketPath = join(directory, 'omnicog.sock')
  if (existsSync(socketPath)) {
    if (!lstatSync(socketPath).isSocket()) throw new Error('The daemon socket path is occupied.')
    const running = await call('/health', undefined, socketPath).then(() => true, failure => {
      if (failure.code !== 'ECONNREFUSED' && failure.code !== 'ENOENT') throw failure
      return false
    })
    if (running) throw new Error('Omnicog is already running.')
    if (existsSync(socketPath)) unlinkSync(socketPath)
  }
  const store = new Store(join(directory, 'state.sqlite'))
  const coding = new CodingRuntime(directory)
  const engine = new Engine(store, coding, research, mcp)
  const agUi = new AgUiBridge(engine, store)
  const mcpShare = new McpShare(store, socketPath)
  const orgService = new OrgService(directory, {
    listProviders: () => store.snapshot().providers,
    getProviderKey: id => engine.providerKey(id),
    isProviderAvailable: provider => engine.providerAvailable(provider),
  })
  orgService.onChange = () => store.onChange?.()
  const server = createServer(async (request, response) => {
    const result = (status: number, body: unknown) => {
      if (response.destroyed) return
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.end(JSON.stringify(body))
    }
    try {
      if (request.method === 'GET' && request.url === '/health') return result(200, { ready: true })
      if (request.method === 'GET' && request.url === '/snapshot') {
        const snapshot = store.snapshot()
        const providers = snapshot.providers.map(provider => {
          const available = engine.providerAvailable(provider)
          return provider.kind === 'openai-plan' || !available ? { ...provider, available } : provider
        })
        return result(200, { ...snapshot, providers, workers: engine.workers.snapshot(), swarmPlanning: engine.planningSnapshot() })
      }
      if (request.method === 'POST' && request.url === '/mcp-observation') {
        const { id, workspaceId } = z.strictObject({ id: z.union([z.uuid(), z.literal('sample')]), workspaceId: z.uuid().optional() }).parse(await read(request))
        const run = store.getRun(id)
        if (!run) return result(404, { error: 'This swarm is no longer available.' })
        const models = new Map<string, string>()
        for (const key of new Set([run.providerId, ...run.definition.tasks.map(task => assignmentProvider(run, task))])) {
          const model = key && store.getProvider(key)?.model
          if (key && model) models.set(key, model)
        }
        const workspace = workspaceId ? store.getWorkspace(workspaceId) : undefined
        if (workspace) {
          const components = workspace.messages[1].updateComponents.components
          workspace.messages[1].updateComponents.components = components.map((component): Workspace['messages'][1]['updateComponents']['components'][number] => {
            if (component.component === 'McpApp') {
              return { id: component.id, component: 'Text', text: 'Open ' + (component.title ?? 'this MCP App') + ' in Omnicog.' }
            }
            if (component.component === 'AgentRoster') return { ...component, action: undefined }
            return component
          })
        }
        const data: SwarmViewData = { observation: observeRun(run, models), status: run.status, workspace }
        return result(200, data)
      }
      if (request.method === 'POST' && request.url === '/command') {
        const command = commandSchema.parse(await read(request))
        const cancellable = command.type === 'suggestAssignmentRevision' || (command.type === 'launchSwarm' && command.planningId)
        if (!cancellable) return result(200, await engine.command(command))
        const caller = new AbortController()
        const disconnect = () => {
          if (!response.writableFinished) caller.abort(new Error('The planning request disconnected.'))
        }
        response.once('close', disconnect)
        if (response.destroyed) disconnect()
        return result(200, await engine.command(command, caller.signal))
      }
      if (request.method === 'POST' && request.url === '/ag-ui-connection') {
        return result(200, await agUi.command(agUiCommandSchema.parse(await read(request))))
      }
      if (request.method === 'POST' && request.url === '/mcp-share') {
        return result(200, await mcpShare.command(mcpShareCommand.parse(await read(request))))
      }
      if (request.method === 'POST' && request.url === '/mcp-drafts') {
        const input = mcpDraftRequest.parse(await read(request))
        if (input.type === 'submit') return result(200, store.submitMcpDraft(input.scope, 'plugin', input.draft))
        if (input.type === 'status') return result(200, store.mcpDraftStatus(input.scope, input.id))
        return result(200, store.mcpDraftRuns(input.scope))
      }
      if (request.method === 'POST' && request.url === '/workers/connect') {
        const input = z.strictObject({ worker: workerSchema, token: z.string().min(24).max(256), forwardedUrl: z.string().max(2048).optional() }).parse(await read(request))
        await engine.workers.connect(input.worker, input.token, input.worker.ssh ? input.forwardedUrl : undefined)
        engine.refreshWorkers()
        return result(200, { message: 'Worker connected.' })
      }
      if (request.method === 'POST' && request.url === '/workers/disconnected') {
        const { id } = z.strictObject({ id: workerId }).parse(await read(request))
        engine.workers.disconnected(id)
        engine.refreshWorkers()
        return result(200, {})
      }
      if (request.method === 'POST' && request.url === '/inspect-repository') {
        const { directory } = z.object({ directory: z.string().min(1).max(4096) }).parse(await read(request))
        return result(200, await coding.inspect(directory))
      }
      if (request.method === 'POST' && request.url === '/provider-models') {
        const { provider, key } = z.strictObject({ provider: providerRouteSchema.omit({ ssh: true }), key: providerCatalogKeySchema }).parse(await read(request))
        return result(200, await listProviderModels(provider, key, AbortSignal.timeout(20_000)))
      }
      if (request.method === 'POST' && request.url === '/provider-profile') {
        const { id } = z.strictObject({ id: providerSchema.shape.id }).parse(await read(request))
        const provider = store.getProvider(id)
        if (!provider) throw new Error('The provider connection is no longer available.')
        return result(200, provider)
      }
      if (request.method === 'POST' && request.url === '/connect') {
        const { provider, key, expiresAt } = z.object({
          provider: providerSchema, key: z.string().max(24_000), expiresAt: z.number().finite().optional(),
        }).parse(await read(request))
        providerUrl(provider)
        validateKey(provider, key)
        if (provider.kind !== 'compatible' && !key) throw new Error('Enter an API key for this provider.')
        if (provider.kind === 'openai-plan' && (expiresAt === undefined || expiresAt <= Date.now())) throw new Error('The ChatGPT credential has expired.')
        store.saveProvider({ ...provider, credentialRequired: provider.kind === 'compatible' && key ? true : undefined })
        engine.setKey(provider.id, key, provider.kind === 'openai-plan' ? expiresAt : undefined)
        return result(200, {})
      }
      if (request.method === 'POST' && request.url === '/chatgpt-credential') {
        const { id, credential } = z.strictObject({
          id: z.string().min(1).max(100),
          credential: z.strictObject({ key: z.string().min(1).max(24_000), expiresAt: z.number().finite() }).nullable(),
        }).parse(await read(request))
        engine.setPlanCredential(id, credential)
        return result(200, {})
      }
      if (request.method === 'POST' && request.url === '/drop-tunnel') {
        const { id } = z.object({ id: z.string() }).parse(await read(request))
        engine.dropTunnel(id)
        return result(200, {})
      }

      // Collective Intelligence Suite — Institutional Organization Control Plane (/orgs/*)
      const pathname = (request.url ?? '/').split('?')[0]
      if (pathname === '/orgs/snapshot') {
        if (request.method !== 'GET') return result(405, { error: `Method ${request.method} not allowed on ${pathname}.` })
        return result(200, orgService.snapshot())
      }
      if (pathname === '/orgs/public-key') {
        if (request.method !== 'GET') return result(405, { error: `Method ${request.method} not allowed on ${pathname}.` })
        return result(200, orgService.getPublicKey())
      }
      if (pathname === '/orgs/backup') {
        if (request.method !== 'POST') return result(405, { error: `Method ${request.method} not allowed on ${pathname}.` })
        const body = backupOrgStoreRequestSchema.parse(await read(request, true))
        return result(200, await orgService.createBackup(body.destinationDir))
      }
      if (pathname === '/orgs' && request.method === 'GET') {
        return result(200, orgService.listOrgs())
      }
      if (pathname === '/orgs' && request.method === 'POST') {
        return result(200, orgService.createOrg(createOrgRequestSchema.parse(await read(request))))
      }

      const orgRunRoute = pathname.match(/^\/orgs\/runs\/([^/]+)(?:\/(cancel|certificate|observation|events|trace|chaos|fork))?$/)
      if (orgRunRoute) {
        const runId = runIdParamSchema.parse(decodeURIComponent(orgRunRoute[1]))
        const action = orgRunRoute[2]
        if (!action && request.method === 'GET') {
          const detail = orgService.getRunDetail(runId)
          if (!detail) return result(404, { error: `Unknown organization run "${runId}".` })
          return result(200, detail)
        }
        if (action === 'cancel' && request.method === 'POST') {
          const body = cancelOrgRunRequestSchema.parse(await read(request, true))
          return result(200, await orgService.cancelRun(runId, body.reason))
        }
        if (action === 'certificate' && request.method === 'GET') {
          return result(200, orgService.getRunCertificate(runId))
        }
        if (action === 'observation' && request.method === 'GET') {
          return result(200, orgService.getRunObservation(runId))
        }
        if (action === 'trace' && request.method === 'GET') {
          return result(200, orgService.getRunTraceOtlp(runId))
        }
        if (action === 'events' && request.method === 'GET') {
          const detail = orgService.getRunDetail(runId)
          if (!detail) return result(404, { error: `Unknown organization run "${runId}".` })
          return result(200, { runId, valid: detail.ledgerValid, entries: detail.entries })
        }
        if (action === 'chaos' && request.method === 'POST') {
          return result(200, orgService.injectChaos(runId, injectChaosRequestSchema.parse(await read(request))))
        }
        if (action === 'fork' && request.method === 'POST') {
          return result(200, await orgService.forkRun(runId, forkOrgRunRequestSchema.parse(await read(request))))
        }
        return result(405, { error: `Method ${request.method} not allowed on ${pathname}.` })
      }

      const orgDocketRoute = pathname.match(/^\/orgs\/runs\/([^/]+)\/docket\/([^/]+)\/resolve$/)
      if (orgDocketRoute) {
        if (request.method !== 'POST') return result(405, { error: `Method ${request.method} not allowed on ${pathname}.` })
        const runId = runIdParamSchema.parse(decodeURIComponent(orgDocketRoute[1]))
        const docketId = docketIdParamSchema.parse(decodeURIComponent(orgDocketRoute[2]))
        const body = resolveDocketRequestSchema.parse(await read(request))
        return result(200, await orgService.resolveDocket(runId, docketId, body))
      }

      const orgMemberRoute = pathname.match(/^\/orgs\/([^/]+)(?:\/(charter|runs|crystals|precedents))?$/)
      if (orgMemberRoute) {
        const orgId = orgIdParamSchema.parse(decodeURIComponent(orgMemberRoute[1]))
        const sub = orgMemberRoute[2]
        if (!sub && request.method === 'GET') {
          const org = orgService.getOrg(orgId)
          if (!org) return result(404, { error: `Unknown organization "${orgId}".` })
          return result(200, org)
        }
        if (sub === 'charter' && request.method === 'POST') {
          const body = updateCharterRequestSchema.parse(await read(request))
          return result(200, orgService.updateCharter(orgId, body.spec))
        }
        if (sub === 'runs' && request.method === 'GET') {
          return result(200, orgService.listRuns(orgId))
        }
        if (sub === 'runs' && request.method === 'POST') {
          const body = startOrgRunRequestSchema.parse(await read(request))
          return result(200, await orgService.startRun(orgId, body))
        }
        if (sub === 'crystals' && request.method === 'GET') {
          return result(200, orgService.listCrystals(orgId))
        }
        if (sub === 'precedents' && request.method === 'GET') {
          return result(200, orgService.listPrecedents(orgId))
        }
        return result(405, { error: `Method ${request.method} not allowed on ${pathname}.` })
      }

      const orgCrystalInvalidateRoute = pathname.match(/^\/orgs\/([^/]+)\/crystals\/invalidate$/)
      if (orgCrystalInvalidateRoute) {
        if (request.method !== 'POST') return result(405, { error: `Method ${request.method} not allowed on ${pathname}.` })
        const orgId = orgIdParamSchema.parse(decodeURIComponent(orgCrystalInvalidateRoute[1]))
        const body = invalidateCrystalsRequestSchema.parse(await read(request))
        return result(200, orgService.invalidateCrystals(orgId, body))
      }

      return result(404, { error: 'Unknown Omnicog endpoint.' })
    } catch (cause) {
      if (cause instanceof OrgNotFoundError) {
        return result(404, { error: cause.message })
      }
      const error = cause instanceof z.ZodError ? cause.issues.map(issue => issue.message).join(' ')
        : cause instanceof Error ? cause.message : 'The operation failed.'
      return result(400, { error })
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => {
      chmodSync(socketPath, 0o600)
      resolve()
    })
  })
  return { server, store, socketPath, engine, agUi, mcpShare, orgService }
}

if (process.argv[1] && process.argv[1].endsWith('/server.js')) {
  process.umask(0o077)
  const running = await serve(dataDirectory(), desktopResearch(), desktopSwarmMcp())
  let update: ReturnType<typeof setTimeout> | undefined
  running.store.onChange = () => {
    if (update) return
    update = setTimeout(() => {
      update = undefined
      if (process.connected) process.send?.({ type: 'state-changed' }, () => undefined)
    }, 40)
  }
  let closing = false
  const close = async () => {
    if (closing) return
    closing = true
    running.server.close()
    running.server.closeAllConnections()
    await Promise.all([running.agUi.close(), running.mcpShare.close(), running.orgService.close(), running.engine.close()])
    process.exit(0)
  }
  process.on('SIGTERM', () => { void close() })
  process.on('disconnect', () => { void close() })
  if (process.connected) process.send?.({ type: 'runtime-ready' }, () => undefined)
}
