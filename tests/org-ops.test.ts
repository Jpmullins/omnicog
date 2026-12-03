import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

test('OrgExecutionLeases enforces exclusive run ownership, renewal, expiry takeover, and split-brain fencing', () => {
  const db = new DatabaseSync(':memory:')
  try {
    const leases = new OrgExecutionLeases(db)
    const t0 = 10_000

    assert.equal(leases.acquire('run-1', 'svc-a', 5_000, t0), true)
    assert.equal(leases.currentOwner('run-1', t0 + 1_000), 'svc-a')
    // Second service instance MUST NOT steal active lease
    assert.equal(leases.acquire('run-1', 'svc-b', 5_000, t0 + 1_000), false)
    assert.throws(() => leases.assertOwned('run-1', 'svc-b', t0 + 1_000), /held by another active service/)

    // Renewal extends TTL for current owner only
    assert.equal(leases.renew('run-1', 'svc-b', 5_000, t0 + 2_000), false)
    assert.equal(leases.renew('run-1', 'svc-a', 5_000, t0 + 2_000), true)
    assert.equal(leases.acquire('run-1', 'svc-b', 5_000, t0 + 6_000), false)

    // After TTL expiry (t0 + 2_000 + 5_000 = t0 + 7_000), svc-b can cleanly take over
    assert.equal(leases.acquire('run-1', 'svc-b', 5_000, t0 + 7_500), true)
    assert.equal(leases.currentOwner('run-1', t0 + 8_000), 'svc-b')
    leases.release('run-1', 'svc-a') // wrong owner release is a no-op
    assert.equal(leases.currentOwner('run-1', t0 + 8_000), 'svc-b')
    leases.release('run-1', 'svc-b')
    assert.equal(leases.currentOwner('run-1', t0 + 8_000), undefined)
  } finally {
    db.close()
  }
})

test('Hot online SQLite backup, tamper rejection, verified restore, Ed25519 /orgs/public-key, and zero-prose OTLP /trace work end-to-end', async () => {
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

    // 6. Verified restore into a fresh directory succeeds & restores paused docket cleanly!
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

    // 7. Tampering with backup manifest or SQLite file MUST cause restoreOrgStore to reject!
    await assert.rejects(
      () => restoreOrgStore(backupDir, join(root, 'restored-bad-sha'), { expectedManifestSha256: '0'.repeat(64) }),
      /does not match/,
    )
    writeFileSync(join(backupDir, 'org-signing.pub'), 'TAMPERED\n', 'utf8')
    await assert.rejects(
      () => restoreOrgStore(backupDir, join(root, 'restored-tampered')),
      /digest does not match/,
    )
    // Backup inside liveDir MUST be rejected
    await assert.rejects(
      () => backupOrgStore(liveDir, join(liveDir, 'nested-backup')),
      /cannot be inside/,
    )
  } finally {
    await shutdownDaemon(running)
    rmSync(root, { recursive: true, force: true })
  }
})
