import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { swarmMcpServer } from '../src/daemon/mcp.js'
import { OrgService } from '../src/daemon/org-service.js'
import { serve } from '../src/daemon/server.js'
import { call } from '../src/daemon/transport.js'
import type { KnowledgeCrystal, OrgState } from '../src/kernel/types.js'
import type { Observation } from '../src/shared/observation.js'
import type {
  OrgCertificateVerification,
  OrgRecord,
  OrgRunDetail,
  OrgRunSummary,
  OrgSnapshot,
} from '../src/shared/org-protocol.js'

async function shutdownDaemon(running: Awaited<ReturnType<typeof serve>>) {
  await new Promise<void>(resolve => { running.server.close(() => resolve()); running.server.closeAllConnections() })
  await Promise.all([running.agUi.close(), running.mcpShare.close(), running.orgService.close(), running.engine.close()])
}

test('Daemon /orgs control plane persists charters, survives restart mid-docket, signs certificates, forks with full audit stream, and invalidates crystals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-daemon-'))
  let running = await serve(dir)

  try {
    // 1. Default 3 canonical flagship charters are seeded automatically
    const orgs = await call<OrgRecord[]>('/orgs', undefined, running.socketPath)
    assert.equal(orgs.length, 3)

    // Reserved org IDs ("runs", "snapshot") and traversal runIds MUST be rejected!
    await assert.rejects(
      () => call('/orgs', { blueprint: 'living_research_institute', id: 'runs' }, running.socketPath),
      /reserved|Invalid/i,
    )
    await assert.rejects(
      () => call('/orgs', { blueprint: 'living_research_institute', id: 'snapshot' }, running.socketPath),
      /reserved|Invalid/i,
    )
    await assert.rejects(() => call('/orgs/runs/..', undefined, running.socketPath), /Invalid run ID/i)
    await assert.rejects(() => call('/orgs/runs/%E0%A4%A', undefined, running.socketPath))

    // 2. Create custom charter from blueprint & update charter version
    const created = await call<OrgRecord>('/orgs', {
      blueprint: 'living_research_institute',
      id: 'org.custom-lab',
      name: 'Custom Lab Institute',
      maxUsd: 3.0,
      enableShadow: true,
    }, running.socketPath)
    assert.equal(created.id, 'org.custom-lab')

    const updated = await call<OrgRecord>('/orgs/org.custom-lab/charter', {
      spec: { ...created.spec, version: '1.1.0' },
    }, running.socketPath)
    assert.equal(updated.spec.version, '1.1.0')
    assert.notEqual(updated.orgSpecHash, created.orgSpecHash)

    // 3. Starting without configured live providers and without simulateDemo MUST fail cleanly
    await assert.rejects(
      () => call('/orgs/org.custom-lab/runs', {
        objective: 'Check live guard',
        artifactRef: 'repo://guard',
        versionPins: { 'repo://guard': 'sha-1' },
      }, running.socketPath),
      /Missing configured provider/,
    )

    // 4. Start simulated minority_veto run -> pauses at awaiting_docket
    const started = await call<OrgRunSummary>('/orgs/org.custom-lab/runs', {
      objective: 'Audit benchmark split for leakage',
      artifactRef: 'repo://eval-suite',
      versionPins: { 'repo://eval-suite': 'sha-v1' },
      simulateDemo: true,
      demoScenario: 'minority_veto',
      awaitSettled: true,
    }, running.socketPath)
    assert.equal(started.status, 'awaiting_docket')
    assert.equal(started.openDockets, 1)

    // Inject chaos into active paused run works; unknown run rejects cleanly
    const chaosAck = await call<{ ok: boolean }>(`/orgs/runs/${started.runId}/chaos`, {
      roleId: 'adjudicator-delta',
      faultKind: 'timeout',
      detail: 'Test chaos injection',
    }, running.socketPath)
    assert.equal(chaosAck.ok, true)

    // Unknown docketId MUST fail without polluting ledger!
    const eventsPreBad = await call<{ valid: boolean; entries: { seq: number; event: { type: string } }[] }>(
      `/orgs/runs/${started.runId}/events`,
      undefined,
      running.socketPath,
    )
    await assert.rejects(
      () => call(`/orgs/runs/${started.runId}/docket/docket-does-not-exist/resolve`, {
        ruling: 'uphold_minority',
        rationale: 'Should reject',
      }, running.socketPath),
      /Unknown docket/,
    )
    const eventsPostBad = await call<{ entries: unknown[] }>(`/orgs/runs/${started.runId}/events`, undefined, running.socketPath)
    assert.equal(eventsPostBad.entries.length, eventsPreBad.entries.length, 'Invalid docketId must not append to immutable ledger')

    const obs = await call<Observation>(`/orgs/runs/${started.runId}/observation`, undefined, running.socketPath)
    assert.equal(obs.id, started.runId)
    assert.ok(obs.messages.some(m => m.author === 'Minority Lifeline'))

    const docketSeq = eventsPreBad.entries.find(e => e.event.type === 'docket_opened')!.seq

    // 5. FULL DAEMON RESTART while awaiting human docket!
    await shutdownDaemon(running)
    running = await serve(dir)

    const snapAfterRestart = await call<OrgSnapshot>('/orgs/snapshot', undefined, running.socketPath)
    assert.equal(snapAfterRestart.orgs.length, 4)
    assert.equal(snapAfterRestart.openDockets.length, 1)
    const docketId = snapAfterRestart.openDockets[0].id

    const resolved = await call<OrgState>(
      `/orgs/runs/${started.runId}/docket/${encodeURIComponent(docketId)}/resolve`,
      { ruling: 'uphold_minority', rationale: 'Reproducer confirmed leakage after daemon restart.' },
      running.socketPath,
    )
    assert.equal(resolved.status, 'rejected')
    assert.ok(resolved.certificate)

    // Duplicate resolution of already-resolved docket must fail
    await assert.rejects(
      () => call(`/orgs/runs/${started.runId}/docket/${encodeURIComponent(docketId)}/resolve`, {
        ruling: 'uphold_majority',
        rationale: 'Duplicate',
      }, running.socketPath),
      /not awaiting docket|already resolved/,
    )

    const certCheck = await call<OrgCertificateVerification>(`/orgs/runs/${started.runId}/certificate`, undefined, running.socketPath)
    assert.equal(certCheck.signatureValid, true)
    assert.equal(certCheck.ledgerValid, true)

    // 6. Counterfactual Time-Travel Fork: rejects cross-org modifiedSpec.id; valid fork preserves full derived audit stream!
    await assert.rejects(
      () => call(`/orgs/runs/${started.runId}/fork`, {
        uptoSeq: docketSeq,
        modifiedSpec: { ...updated.spec, id: 'org.foreign-org' },
      }, running.socketPath),
      /must match source organization/,
    )

    const forked = await call<OrgRunSummary>(`/orgs/runs/${started.runId}/fork`, {
      uptoSeq: docketSeq,
      simulateDemo: true,
      demoScenario: 'clean_verify',
      awaitSettled: true,
    }, running.socketPath)
    assert.equal(forked.parentRunId, started.runId)
    assert.equal(forked.forkedFromSeq, docketSeq)
    assert.equal(forked.status, 'awaiting_docket')

    const forkDetail = await call<OrgRunDetail>(`/orgs/runs/${forked.runId}`, undefined, running.socketPath)
    assert.equal(forkDetail.ledgerValid, true)
    assert.ok(forkDetail.entries.some(e => e.event.type === 'docket_opened'), 'Forked ledger must retain derived audit events (docket_opened)')
    assert.equal(Object.keys(forkDetail.state.reservations).length, 0, 'Forked replay must settle rewritten prefix reservations cleanly')

    const forkDocketId = forkDetail.state.dockets.find(d => d.status === 'open')!.id
    const forkFinal = await call<OrgState>(
      `/orgs/runs/${forked.runId}/docket/${encodeURIComponent(forkDocketId)}/resolve`,
      { ruling: 'uphold_majority', rationale: 'Counterfactual branch: approve and mint crystals.' },
      running.socketPath,
    )
    assert.equal(forkFinal.status, 'verified')

    const crystals = await call<KnowledgeCrystal[]>('/orgs/org.custom-lab/crystals', undefined, running.socketPath)
    assert.ok(crystals.length >= 1)

    // 7. Post-restart cancel of an awaiting_docket run works cleanly!
    const pausedToCancel = await call<OrgRunSummary>('/orgs/org.custom-lab/runs', {
      objective: 'Cancel after restart test',
      artifactRef: 'repo://cancel-me',
      versionPins: { 'repo://cancel-me': 'sha-c1' },
      simulateDemo: true,
      demoScenario: 'minority_veto',
      awaitSettled: true,
    }, running.socketPath)
    assert.equal(pausedToCancel.status, 'awaiting_docket')

    await shutdownDaemon(running)
    running = await serve(dir)

    const canceled = await call<OrgState>(`/orgs/runs/${pausedToCancel.runId}/cancel`, {}, running.socketPath)
    assert.equal(canceled.status, 'canceled')
    assert.equal(canceled.certificate?.verdict, 'canceled')

    // 8. Crystal invalidation (bit-level crack + manual tombstone)
    const cracked = await call<{ crystals: KnowledgeCrystal[]; affectedIds: string[] }>(
      '/orgs/org.custom-lab/crystals/invalidate',
      { currentHashes: { 'repo://eval-suite': 'sha-v2-mutated' } },
      running.socketPath,
    )
    assert.ok(cracked.affectedIds.includes(crystals[0].id))

    const tombstoned = await call<{ crystals: KnowledgeCrystal[]; affectedIds: string[] }>(
      '/orgs/org.custom-lab/crystals/invalidate',
      { crystalId: crystals[0].id, tombstoneReason: 'Superseded by v2 architecture' },
      running.socketPath,
    )
    assert.equal(tombstoned.crystals.find(c => c.id === crystals[0].id)?.status, 'tombstoned')

    // 9. MCP institutional tools: exposed ONLY when allowOrgs: true!
    const [c1, s1] = InMemoryTransport.createLinkedPair()
    const mcpWithOrgs = swarmMcpServer({ allowedRuns: new Set(), socketPath: running.socketPath, allowOrgs: true })
    await mcpWithOrgs.connect(s1)
    const client = new Client({ name: 'test-client', version: '1.0.0' })
    await client.connect(c1)
    const tools = (await client.listTools()).tools.map(t => t.name)
    assert.ok(tools.includes('list_org_charters'))
    assert.ok(tools.includes('list_org_runs'))
    assert.ok(tools.includes('inspect_org_run'))
    assert.ok(tools.includes('list_org_crystals'))

    const charterTool = await client.callTool({ name: 'list_org_charters', arguments: {} })
    const charterText = (charterTool.content as { text: string }[])[0].text
    assert.match(charterText, /org\.custom-lab/)
    const inspectTool = await client.callTool({ name: 'inspect_org_run', arguments: { runId: forkFinal.runId } })
    const inspected = JSON.parse((inspectTool.content as { text: string }[])[0].text) as { status: string; ledgerValid: boolean }
    assert.equal(inspected.status, 'verified')
    assert.equal(inspected.ledgerValid, true)
    await client.close()
    await mcpWithOrgs.close()
  } finally {
    await shutdownDaemon(running)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Daemon /orgs enforces live provider availability pre-flight and executes live provider runs cleanly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-daemon-live-'))
  const mockLlm = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model?: string }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      id: 'live-1',
      model: parsed.model ?? 'mock-model',
      choices: [{
        message: {
          content: JSON.stringify({
            stance: 'support',
            scopeRef: 'repo://live-check',
            neutralPremise: 'Live endpoint check passed.',
            evidenceReceiptIds: [],
          }),
        },
      }],
      usage: { prompt_tokens: 200, completion_tokens: 60 },
    }))
  })
  await new Promise<void>((resolve, reject) => {
    mockLlm.once('error', reject)
    mockLlm.listen(0, '127.0.0.1', resolve)
  })
  const addr = mockLlm.address()
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP port')
  const baseUrl = `http://127.0.0.1:${addr.port}/v1`

  let running = await serve(dir)
  try {
    // Connect authenticated compatible providers -> restart daemon (keys cleared in memory) -> pre-flight MUST reject!
    for (const [id, model] of [
      ['anthropic-primary', 'claude-sonnet-4-5'],
      ['openai-primary', 'gpt-5'],
      ['google-primary', 'gemini-2.5-pro'],
      ['local-vllm', 'llama-3.3-70b-instruct'],
    ] as const) {
      await call('/connect', {
        provider: { id, name: id, kind: 'compatible', baseUrl, model },
        key: 'ephemeral-session-key',
      }, running.socketPath)
    }

    await shutdownDaemon(running)
    running = await serve(dir)

    await assert.rejects(
      () => call('/orgs/org.living-research-institute/runs', {
        objective: 'Should reject unauthenticated persisted provider',
        artifactRef: 'repo://live-check',
        versionPins: { 'repo://live-check': 'sha-live' },
        simulateDemo: false,
      }, running.socketPath),
      /require reconnection/i,
    )

    // Reconnect providers without credential requirement -> live run executes cleanly!
    for (const [id, model] of [
      ['anthropic-primary', 'claude-sonnet-4-5'],
      ['openai-primary', 'gpt-5'],
      ['google-primary', 'gemini-2.5-pro'],
      ['local-vllm', 'llama-3.3-70b-instruct'],
    ] as const) {
      await call('/connect', {
        provider: { id, name: id, kind: 'compatible', baseUrl, model },
        key: '',
      }, running.socketPath)
    }

    const summary = await call<OrgRunSummary>('/orgs/org.living-research-institute/runs', {
      objective: 'Verify live daemon provider routing',
      artifactRef: 'repo://live-check',
      versionPins: { 'repo://live-check': 'sha-live' },
      simulateDemo: false,
      awaitSettled: true,
    }, running.socketPath)

    assert.equal(summary.executionMode, 'live_provider')
    assert.equal(summary.status, 'verified')
    assert.ok(summary.costUsd > 0)
    const cert = await call<OrgCertificateVerification>(`/orgs/runs/${summary.runId}/certificate`, undefined, running.socketPath)
    assert.equal(cert.signatureValid, true)
    assert.equal(cert.ledgerValid, true)
  } finally {
    await shutdownDaemon(running)
    await new Promise<void>(resolve => { mockLlm.close(() => resolve()); mockLlm.closeAllConnections() })
    rmSync(dir, { recursive: true, force: true })
  }
})

test('OrgService cleanly persists close() cancellations, reconciles crashed runs synchronously on startup, supports non-blocking resolveDocket, and hydrates post-restart chaos injection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-lifecycle-'))
  let releaseSlow: (() => void) | undefined
  const slowLlm = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    await new Promise<void>(resolve => {
      releaseSlow = resolve
      req.once('close', resolve)
    })
    if (res.writableEnded) return
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      id: 'slow-1',
      model: 'mock-model',
      choices: [{ message: { content: JSON.stringify({ stance: 'support', scopeRef: 'repo://x', neutralPremise: 'OK', evidenceReceiptIds: [] }) } }],
      usage: { prompt_tokens: 100, completion_tokens: 40 },
    }))
  })
  await new Promise<void>((resolve, reject) => {
    slowLlm.once('error', reject)
    slowLlm.listen(0, '127.0.0.1', resolve)
  })
  const addr = slowLlm.address()
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP port')
  const baseUrl = `http://127.0.0.1:${addr.port}/v1`

  const providers = [
    { id: 'anthropic-primary', name: 'a', kind: 'compatible' as const, baseUrl, model: 'claude-sonnet-4-5' },
    { id: 'openai-primary', name: 'o', kind: 'compatible' as const, baseUrl, model: 'gpt-5' },
    { id: 'google-primary', name: 'g', kind: 'compatible' as const, baseUrl, model: 'gemini-2.5-pro' },
    { id: 'local-vllm', name: 'v', kind: 'compatible' as const, baseUrl, model: 'llama-3.3-70b-instruct' },
  ]
  const resolver = {
    listProviders: () => providers,
    getProviderKey: () => '',
    isProviderAvailable: () => true,
  }

  let service = new OrgService(dir, resolver)
  try {
    // 1. Launch live run against slow server (do not await settled), then gracefully close()
    const inFlight = await service.startRun('org.living-research-institute', {
      objective: 'Test graceful shutdown persistence',
      artifactRef: 'repo://shutdown-test',
      versionPins: { 'repo://shutdown-test': 'v1' },
      simulateDemo: false,
      awaitSettled: false,
    })
    assert.equal(inFlight.status, 'running')

    // Also start a demo run that pauses awaiting_docket so we can verify post-restart injectChaos + non-blocking resolveDocket
    const paused = await service.startRun('org.living-research-institute', {
      objective: 'Test post-restart chaos and async docket resolution',
      artifactRef: 'repo://docket-test',
      versionPins: { 'repo://docket-test': 'v1' },
      simulateDemo: true,
      demoScenario: 'minority_veto',
      awaitSettled: true,
    })
    assert.equal(paused.status, 'awaiting_docket')

    await service.close()
    releaseSlow?.()

    // Verify SQLite org_runs directly: NO split-brain — canceled run must already have status='canceled' + certificate!
    const dbCheck = new DatabaseSync(join(dir, 'orgs.sqlite'))
    try {
      const row = dbCheck.prepare('SELECT status, state_json FROM org_runs WHERE run_id = ?').get(inFlight.runId) as { status: string; state_json: string }
      assert.equal(row.status, 'canceled')
      const state = JSON.parse(row.state_json) as OrgState
      assert.equal(state.status, 'canceled')
      assert.equal(state.certificate?.verdict, 'canceled')
      assert.equal(state.certificate?.effectiveIndependentVotes, 0)

      // 2. Simulate an unclean SIGKILL crash by forcing a row back to 'running' with its pre-cancel state
      const crashedState: OrgState = { ...state, status: 'running', certificate: undefined }
      dbCheck.prepare('DELETE FROM org_events WHERE run_id = ? AND seq > 1').run(inFlight.runId)
      dbCheck.prepare(`UPDATE org_runs SET status = 'running', state_json = ? WHERE run_id = ?`).run(JSON.stringify(crashedState), inFlight.runId)
    } finally {
      dbCheck.close()
    }

    // Reopen OrgService: startup reconciliation MUST complete SYNCHRONOUSLY before constructor returns!
    service = new OrgService(dir, resolver)
    const reconciled = service.getRunDetail(inFlight.runId)
    assert.ok(reconciled)
    assert.equal(reconciled.state.status, 'canceled')
    assert.equal(reconciled.ledgerValid, true)

    // 3. Post-restart injectChaos on persisted awaiting_docket run MUST hydrate and succeed!
    const injected = service.injectChaos(paused.runId, {
      roleId: 'synthesizer-delta',
      faultKind: 'timeout',
      detail: 'Post-restart chaos drill',
    })
    assert.equal(injected.ok, true)

    // 4. Non-blocking resolveDocket (awaitSettled: false) returns immediately and completes cleanly in background
    const pausedDetail = service.getRunDetail(paused.runId)!
    const openDocket = pausedDetail.state.dockets.find(d => d.status === 'open')!
    const immediate = await service.resolveDocket(paused.runId, openDocket.id, {
      ruling: 'uphold_minority',
      rationale: 'Async ruling test',
      awaitSettled: false,
    })
    assert.equal(immediate.dockets.find(d => d.id === openDocket.id)?.status, 'resolved')

    // Wait briefly for background settle
    for (let i = 0; i < 20; i++) {
      const cur = service.getRunDetail(paused.runId)
      if (cur?.state.status === 'rejected') break
      await new Promise(r => setTimeout(r, 20))
    }
    const settled = service.getRunDetail(paused.runId)!
    assert.equal(settled.state.status, 'rejected')
    assert.equal(settled.ledgerValid, true)
  } finally {
    await service.close()
    await new Promise<void>(resolve => { slowLlm.close(() => resolve()); slowLlm.closeAllConnections() })
    rmSync(dir, { recursive: true, force: true })
  }
})
