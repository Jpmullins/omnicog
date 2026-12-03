import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { backupOrgStore, restoreOrgStore } from '../src/daemon/org-backup.js'
import { OrgExecutionLeases } from '../src/daemon/org-lease.js'
import { OrgService } from '../src/daemon/org-service.js'
import { serve } from '../src/daemon/server.js'
import { call } from '../src/daemon/transport.js'
import { verifyCertificateWithPublicKey } from '../src/kernel/index.js'
import type { OtlpTraceExport } from '../src/kernel/index.js'
import type { OrgCertificateVerification, OrgRunSummary } from '../src/shared/org-protocol.js'

async function shutdownDaemon(running: Awaited<ReturnType<typeof serve>>) {
  await new Promise<void>(resolve => { running.server.close(() => resolve()); running.server.closeAllConnections() })
  await Promise.all([running.agUi.close(), running.mcpShare.close(), running.orgService.close(), running.engine.close()])
}

test('OrgExecutionLeases enforces exclusive run ownership, renewal, expiry takeover, TTL validation, and split-brain fencing', () => {
  const db = new DatabaseSync(':memory:')
  try {
    const leases = new OrgExecutionLeases(db)
    const t0 = 10_000

    assert.throws(() => leases.acquire('run-1', 'svc-a', 0, t0), /finite positive/)
    assert.throws(() => leases.acquire('run-1', 'svc-a', -50, t0), /finite positive/)

    assert.equal(leases.acquire('run-1', 'svc-a', 5_000, t0), true)
    assert.equal(leases.currentOwner('run-1', t0 + 1_000), 'svc-a')
    assert.equal(leases.acquire('run-1', 'svc-b', 5_000, t0 + 1_000), false)
    assert.throws(() => leases.assertOwned('run-1', 'svc-b', t0 + 1_000), /held by another active service/)

    assert.equal(leases.renew('run-1', 'svc-b', 5_000, t0 + 2_000), false)
    assert.equal(leases.renew('run-1', 'svc-a', 5_000, t0 + 2_000), true)
    assert.equal(leases.acquire('run-1', 'svc-b', 5_000, t0 + 6_000), false)

    assert.equal(leases.acquire('run-1', 'svc-b', 5_000, t0 + 7_500), true)
    assert.equal(leases.currentOwner('run-1', t0 + 8_000), 'svc-b')
    leases.release('run-1', 'svc-a')
    assert.equal(leases.currentOwner('run-1', t0 + 8_000), 'svc-b')
    leases.release('run-1', 'svc-b')
    assert.equal(leases.currentOwner('run-1', t0 + 8_000), undefined)
  } finally {
    db.close()
  }
})

test('Dual OrgService instances enforce live lease renewal, prevent startup reconciliation takeover of leased runs, and reject corrupted PEM/symlinks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cie-dual-lease-'))
  const storeDir = join(root, 'store')
  let releaseSlow: (() => void) | undefined
  const slowLlm = createServer(async (req, res) => {
    for await (const _ of req) { /* drain */ }
    await new Promise<void>(resolve => {
      releaseSlow = resolve
      req.once('close', resolve)
    })
    if (res.writableEnded) return
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      id: 'slow-1',
      model: 'mock-model',
      choices: [{ message: { content: JSON.stringify({ stance: 'support', scopeRef: 'repo://lease', neutralPremise: 'OK', evidenceReceiptIds: [] }) } }],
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

  // Short 300ms TTL to prove heartbeat renewal keeps lease alive past TTL!
  const svc1 = new OrgService(storeDir, resolver, { leaseTtlMs: 300 })
  let svc2: OrgService | undefined
  try {
    const liveRun = await svc1.startRun('org.living-research-institute', {
      objective: 'Test dual-daemon lease fencing and heartbeat renewal',
      artifactRef: 'repo://lease',
      versionPins: { 'repo://lease': 'v1' },
      simulateDemo: false,
      awaitSettled: false,
    })
    assert.equal(liveRun.status, 'running')

    // Wait > 450ms (> 1.5x TTL) to verify heartbeat renewal kept svc1's lease alive!
    await new Promise(r => setTimeout(r, 450))

    // Start a SECOND OrgService against the SAME SQLite store: startup reconciliation MUST NOT cancel svc1's leased run!
    svc2 = new OrgService(storeDir, resolver, { leaseTtlMs: 300 })
    const observedBySvc2 = svc2.getRunDetail(liveRun.runId)
    assert.ok(observedBySvc2)
    assert.equal(observedBySvc2.state.status, 'running')

    // Release slow server and clean up both services
    releaseSlow?.()
    await svc2.close()
    svc2 = undefined
    await svc1.close()

    // Corrupted PEM file MUST fail closed (never silently derive a seed!)
    const badPemDir = join(root, 'bad-pem')
    const tmpSvc = new OrgService(badPemDir, resolver)
    await tmpSvc.close()
    writeFileSync(join(badPemDir, 'org-signing-ed25519.pem'), 'CORRUPTED_GARBAGE_NOT_PEM\n', 'utf8')
    assert.throws(() => new OrgService(badPemDir, resolver), /corrupted/i)

    // Dangling symlink at org-signing.pub MUST fail closed!
    const symDir = join(root, 'sym-pub')
    const symInit = new OrgService(symDir, resolver)
    await symInit.close()
    rmSync(join(symDir, 'org-signing.pub'))
    symlinkSync(join(root, 'nonexistent-target.pub'), join(symDir, 'org-signing.pub'))
    assert.throws(() => new OrgService(symDir, resolver), /not a regular file/i)
  } finally {
    releaseSlow?.()
    await svc2?.close()
    await svc1.close()
    await new Promise<void>(resolve => { slowLlm.close(() => resolve()); slowLlm.closeAllConnections() })
    rmSync(root, { recursive: true, force: true })
  }
})

test('Hot online SQLite backup, symlink/tamper rejection, verified restore with preserved trusted keyring, Ed25519 /orgs/public-key, and zero-prose OTLP /trace work end-to-end', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cie-ops-'))
  const liveDir = join(root, 'live')
  const backupDir = join(root, 'backup-snap')
  const restoredDir = join(root, 'restored')
  const running = await serve(liveDir)

  try {
    // 1. Fetch daemon's Ed25519 public key over Unix socket
    const pub = await call<{ keyId: string; publicKeyPem: string; algorithm: string }>('/orgs/public-key', undefined, running.socketPath)
    assert.equal(pub.algorithm, 'ed25519')
    assert.match(pub.keyId, /^ed25519:[0-9a-f]{32}$/)
    assert.match(pub.publicKeyPem, /^-----BEGIN PUBLIC KEY-----/)

    // 2. Run a verified demo run + a paused awaiting_docket run concurrently
    const verified = await call<OrgRunSummary>('/orgs/org.living-research-institute/runs', {
      objective: 'Verify Ed25519 certificate, OTLP trace, and hot online backup',
      artifactRef: 'repo://ops-check',
      versionPins: { 'repo://ops-check': 'sha-ops-1' },
      simulateDemo: true,
      demoScenario: 'clean_verify',
      awaitSettled: true,
    }, running.socketPath)
    assert.equal(verified.status, 'verified')

    const paused = await call<OrgRunSummary>('/orgs/org.living-research-institute/runs', {
      objective: 'Hold open docket during online backup',
      artifactRef: 'repo://ops-docket',
      versionPins: { 'repo://ops-docket': 'sha-ops-2' },
      simulateDemo: true,
      demoScenario: 'minority_veto',
      awaitSettled: true,
    }, running.socketPath)
    assert.equal(paused.status, 'awaiting_docket')

    // 3. Verify Ed25519 certificate using ONLY the public key returned by /orgs/public-key!
    const certCheck = await call<OrgCertificateVerification>(`/orgs/runs/${verified.runId}/certificate`, undefined, running.socketPath)
    assert.equal(certCheck.signatureValid, true)
    assert.equal(certCheck.ledgerValid, true)
    assert.equal(certCheck.certificate.signatureAlgorithm, 'ed25519')
    assert.equal(verifyCertificateWithPublicKey(certCheck.certificate, pub.publicKeyPem), true)

    // 4. Fetch OTLP/JSON trace via REST endpoint and assert zero raw prose & valid spans
    const otlp = await call<OtlpTraceExport>(`/orgs/runs/${verified.runId}/trace`, undefined, running.socketPath)
    const spans = otlp.resourceSpans[0].scopeSpans[0].spans
    assert.ok(spans.length >= 4)
    assert.equal(spans[0].name, 'institution.run')
    assert.match(JSON.stringify(otlp), /gen_ai\.usage\.input_tokens/)
    assert.doesNotMatch(JSON.stringify(otlp), /Verify Ed25519 certificate/)

    // 5. Perform live hot online backup via POST /orgs/backup while daemon & paused run are active!
    const backed = await call<{ backupDir: string; manifestSha256: string; manifest: { database: { runs: number; ledgers: unknown[] } } }>(
      '/orgs/backup',
      { destinationDir: backupDir },
      running.socketPath,
    )
    assert.equal(backed.backupDir, backupDir)
    assert.match(backed.manifestSha256, /^[0-9a-f]{64}$/)
    assert.equal(backed.manifest.database.runs, 2)
    assert.equal(backed.manifest.database.ledgers.length, 2)

    // 6. Verified restore into a fresh directory + starting a new OrgService MUST preserve historical certificate verification!
    const restored = await restoreOrgStore(backupDir, restoredDir, { expectedManifestSha256: backed.manifestSha256 })
    assert.equal(restored.manifestSha256, backed.manifestSha256)
    const restoredPubPem = readFileSync(join(restoredDir, 'org-signing.pub'), 'utf8')
    assert.equal(verifyCertificateWithPublicKey(certCheck.certificate, restoredPubPem), true)

    const restoredSvc = new OrgService(restoredDir, {
      listProviders: () => [],
      getProviderKey: () => undefined,
      isProviderAvailable: () => false,
    })
    try {
      // Historical certificate MUST STILL verify true even after restoredSvc creates its own fresh active key!
      const restoredCertCheck = restoredSvc.getRunCertificate(verified.runId)
      assert.equal(restoredCertCheck.signatureValid, true)
      assert.equal(restoredCertCheck.ledgerValid, true)

      const restoredPaused = restoredSvc.getRunDetail(paused.runId)
      assert.ok(restoredPaused)
      assert.equal(restoredPaused.state.status, 'awaiting_docket')
      assert.equal(restoredPaused.ledgerValid, true)
      const openDocket = restoredPaused.state.dockets.find(d => d.status === 'open')!
      const resolved = await restoredSvc.resolveDocket(paused.runId, openDocket.id, {
        ruling: 'uphold_minority',
        rationale: 'Resumed and ruled after verified restore',
      })
      assert.equal(resolved.status, 'rejected')
    } finally {
      await restoredSvc.close()
    }

    // 7. Symlink ancestor escape & tamper detection MUST reject!
    const symlinkIntoLive = join(root, 'link-into-live')
    symlinkSync(liveDir, symlinkIntoLive)
    await assert.rejects(
      () => backupOrgStore(liveDir, join(symlinkIntoLive, 'escaped-backup')),
      /cannot be inside/,
    )
    await assert.rejects(
      () => restoreOrgStore(backupDir, join(root, 'restored-bad-sha'), { expectedManifestSha256: '0'.repeat(64) }),
      /does not match/,
    )
    writeFileSync(join(backupDir, 'org-signing.pub'), 'TAMPERED\n', 'utf8')
    await assert.rejects(
      () => restoreOrgStore(backupDir, join(root, 'restored-tampered')),
      /digest does not match/,
    )
  } finally {
    await shutdownDaemon(running)
    rmSync(root, { recursive: true, force: true })
  }
})
