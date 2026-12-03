import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

test('Daemon /orgs control plane persists charters, survives restart mid-docket, signs certificates, forks counterfactually, and invalidates crystals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-daemon-'))
  let running = await serve(dir)

  try {
    // 1. Default 3 canonical flagship charters are seeded automatically
    const orgs = await call<OrgRecord[]>('/orgs', undefined, running.socketPath)
    assert.equal(orgs.length, 3)
    assert.ok(orgs.some(o => o.id === 'org.living-research-institute'))
    assert.ok(orgs.some(o => o.id === 'org.living-codebase-guild'))
    assert.ok(orgs.some(o => o.id === 'org.persistent-war-room'))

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

    // 3. Starting without configured live providers and without simulateDemo MUST fail cleanly (no silent fabrication!)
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
    assert.equal(started.executionMode, 'simulated_demo')

    // Native Omnicog Observation projection works over IPC!
    const obs = await call<Observation>(`/orgs/runs/${started.runId}/observation`, undefined, running.socketPath)
    assert.equal(obs.id, started.runId)
    assert.ok(obs.agents.some(a => a.id === 'institution-kernel'))
    assert.ok(obs.messages.some(m => m.author === 'Minority Lifeline'))

    const eventsBefore = await call<{ valid: boolean; entries: { seq: number; event: { type: string } }[] }>(
      `/orgs/runs/${started.runId}/events`,
      undefined,
      running.socketPath,
    )
    assert.equal(eventsBefore.valid, true)
    const docketSeq = eventsBefore.entries.find(e => e.event.type === 'docket_opened')!.seq

    // 5. FULL DAEMON RESTART while awaiting human docket!
    await new Promise<void>(resolve => { running.server.close(() => resolve()); running.server.closeAllConnections() })
    await Promise.all([running.agUi.close(), running.mcpShare.close(), running.orgService.close(), running.engine.close()])

    running = await serve(dir)

    const snapAfterRestart = await call<OrgSnapshot>('/orgs/snapshot', undefined, running.socketPath)
    assert.equal(snapAfterRestart.orgs.length, 4)
    assert.equal(snapAfterRestart.openDockets.length, 1)
    const docketId = snapAfterRestart.openDockets[0].id

    // Resolve docket AFTER restart -> recovers run from SQLite ledger, signs certificate with persisted secret, records precedent!
    const resolved = await call<OrgState>(
      `/orgs/runs/${started.runId}/docket/${encodeURIComponent(docketId)}/resolve`,
      { ruling: 'uphold_minority', rationale: 'Reproducer confirmed leakage after daemon restart.' },
      running.socketPath,
    )
    assert.equal(resolved.status, 'rejected')
    assert.ok(resolved.certificate)

    const certCheck = await call<OrgCertificateVerification>(`/orgs/runs/${started.runId}/certificate`, undefined, running.socketPath)
    assert.equal(certCheck.signatureValid, true)
    assert.equal(certCheck.ledgerValid, true)
    assert.equal(certCheck.certificate.verdict, 'rejected')

    const precedents = await call<{ id: string }[]>('/orgs/org.custom-lab/precedents', undefined, running.socketPath)
    assert.equal(precedents.length, 1)

    // 6. Counterfactual Time-Travel Fork at docket_opened -> resolve with uphold_majority -> verified + mints Knowledge Crystal!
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
    const forkDocketId = forkDetail.state.dockets.find(d => d.status === 'open')!.id
    const forkFinal = await call<OrgState>(
      `/orgs/runs/${forked.runId}/docket/${encodeURIComponent(forkDocketId)}/resolve`,
      { ruling: 'uphold_majority', rationale: 'Counterfactual branch: approve and mint crystals.' },
      running.socketPath,
    )
    assert.equal(forkFinal.status, 'verified')

    const crystals = await call<KnowledgeCrystal[]>('/orgs/org.custom-lab/crystals', undefined, running.socketPath)
    assert.ok(crystals.length >= 1, 'Verified counterfactual run must persist Knowledge Crystals to SQLite')
    assert.equal(crystals[0].status, 'valid')

    // 7. Crystal invalidation: bit-level mutation cracks crystal, then manual tombstone tombstones it
    const cracked = await call<{ crystals: KnowledgeCrystal[]; affectedIds: string[] }>(
      '/orgs/org.custom-lab/crystals/invalidate',
      { currentHashes: { 'repo://eval-suite': 'sha-v2-mutated' } },
      running.socketPath,
    )
    assert.ok(cracked.affectedIds.includes(crystals[0].id))
    assert.equal(cracked.crystals.find(c => c.id === crystals[0].id)?.status, 'amber_cracked')

    const tombstoned = await call<{ crystals: KnowledgeCrystal[]; affectedIds: string[] }>(
      '/orgs/org.custom-lab/crystals/invalidate',
      { crystalId: crystals[0].id, tombstoneReason: 'Superseded by v2 architecture' },
      running.socketPath,
    )
    assert.equal(tombstoned.crystals.find(c => c.id === crystals[0].id)?.status, 'tombstoned')
  } finally {
    running.server.close()
    running.server.closeAllConnections()
    await Promise.all([running.agUi.close(), running.mcpShare.close(), running.orgService.close(), running.engine.close()])
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Daemon /orgs control plane executes live provider runs routed through /connect configured endpoints', async () => {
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

  const running = await serve(dir)
  try {
    // Register compatible providers via Omnicog's native /connect route matching default charter role providerIds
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
    running.server.close()
    running.server.closeAllConnections()
    await Promise.all([running.agUi.close(), running.mcpShare.close(), running.orgService.close(), running.engine.close()])
    await new Promise<void>(resolve => { mockLlm.close(() => resolve()); mockLlm.closeAllConnections() })
    rmSync(dir, { recursive: true, force: true })
  }
})
