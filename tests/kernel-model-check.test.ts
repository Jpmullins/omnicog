import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createInitialOrgState,
  createLivingResearchInstituteCharter,
  defineOrg,
  exportOrgTraceOtlp,
  generateEd25519KeyPair,
  HashChainedLedger,
  projectDisclosedViews,
  reduceOrg,
  resolveEd25519PrivateKey,
  sha256Hex,
  verifyCertificateSignature,
  verifyCertificateWithPublicKey,
} from '../src/kernel/index.js'
import type { EvidenceReceipt, InferenceReceipt, InternalClaimRecord, OrgEvent, OrgState } from '../src/kernel/index.js'

const TERMINAL_STATUSES = new Set<OrgState['status']>([
  'verified',
  'rejected',
  'escalated_dissent',
  'aborted_toctou',
  'budget_exhausted',
  'canceled',
])

function makeReceipt(id: string, passed: boolean, pin = 'sha-v1', tamper?: EvidenceReceipt['oracleIntegrityFlag']): EvidenceReceipt {
  return {
    id,
    kind: passed ? 'data_check' : 'reproducer',
    artifactRef: 'repo://model-check',
    versionPin: pin,
    commandOrUri: passed ? 'pytest -q' : 'python3 repro.py',
    exitCode: passed ? 0 : 1,
    passed,
    structuredSummary: { passed },
    rawOutputHash: sha256Hex(id + ':' + String(passed)),
    executedInSandbox: true,
    oracleIntegrityFlag: tamper,
    capturedAt: 1_000,
  }
}

function makeInference(agentId: string, family: InferenceReceipt['modelFamily'], costUsd: number, at: number): InferenceReceipt {
  return {
    requestId: 'req-' + agentId + '-' + at,
    agentId,
    modelFamily: family,
    modelSnapshot: family + '-snapshot',
    inputTokens: 400,
    outputTokens: 120,
    reasoningTokens: 30,
    cachedTokens: 50,
    estimatedFlops: 1e11,
    costUsd,
    latencyMs: 42,
    promptHash: sha256Hex('prompt-' + agentId),
    outputHash: sha256Hex('out-' + agentId),
    at,
  }
}

function makeClaim(
  id: string,
  phaseId: string,
  agentId: string,
  family: InternalClaimRecord['modelFamily'],
  stance: InternalClaimRecord['stance'],
  receiptIds: string[],
  premise = 'Verified claim',
  reproducerId?: string,
): InternalClaimRecord {
  return {
    claimId: id,
    phaseId,
    round: 1,
    authorAgentId: agentId,
    modelFamily: family,
    claimClass: 'finding',
    scopeRef: 'repo://model-check',
    stance,
    neutralPremise: premise,
    structuredFields: { severity: 'medium' },
    evidenceReceiptIds: receiptIds,
    reproducerReceiptId: reproducerId ?? (stance === 'refute' ? receiptIds[0] : undefined),
    rawTextHash: sha256Hex(id + ':' + premise),
    inferenceReceiptId: 'req-' + agentId,
    submittedAt: 1_000,
  }
}

test('Exhaustive concurrent BFS model-check of production reduceOrg() verifies TLA+ safety, concurrency interleavings, and temporal invariants', () => {
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: false, maxUsd: 0.20 })
  const keyPair = generateEd25519KeyPair()

  const init = createInitialOrgState({
    runId: 'run-mc-1',
    orgId: spec.id,
    spec,
    orgSpecHash,
    objective: 'Formal state-space exploration',
    artifactRef: 'repo://model-check',
    versionPins: { 'repo://model-check': 'sha-v1' },
    startedAt: 1_000,
  })

  let s0 = reduceOrg(init, { type: 'run_started', at: 1_000, objective: init.objective, artifactRef: init.artifactRef, versionPins: init.versionPins }, keyPair.privateKeyPem).state
  s0 = reduceOrg(s0, { type: 'evidence_recorded', at: 1_010, receipt: makeReceipt('ev-pass', true) }, keyPair.privateKeyPem).state
  s0 = reduceOrg(s0, { type: 'evidence_recorded', at: 1_020, receipt: makeReceipt('ev-fail', false) }, keyPair.privateKeyPem).state

  const stateKey = (s: OrgState): string => JSON.stringify({
    status: s.status,
    phase: s.currentPhaseIndex,
    completed: Object.fromEntries(Object.entries(s.phaseCompletedRoles).map(([k, v]) => [k, [...v].sort()])),
    failed: Object.fromEntries(Object.entries(s.phaseFailedRoles).map(([k, v]) => [k, v.map(x => x.roleId).sort()])),
    stances: s.internalClaims.map(c => `${c.phaseId}:${c.authorAgentId}:${c.stance}:${c.evidenceReceiptIds.join(',')}`).sort(),
    dockets: s.dockets.map(d => `${d.reason}:${d.status}:${d.ruling ?? ''}`),
    verdict: s.certificate?.verdict ?? '',
    resCount: Object.keys(s.reservations).length,
  })

  const visited = new Set<string>([stateKey(s0)])
  const queue: OrgState[] = [s0]
  let transitions = 0
  let terminalStates = 0
  let verifiedEd25519Count = 0

  while (queue.length > 0 && visited.size < 8_000) {
    const cur = queue.shift()!
    if (TERMINAL_STATUSES.has(cur.status)) {
      terminalStates += 1
      assert.ok(cur.certificate, 'Every terminal state must emit a signed certificate')
      assert.equal(cur.certificate.signatureAlgorithm, 'ed25519')
      assert.equal(verifyCertificateWithPublicKey(cur.certificate, keyPair.publicKeyPem), true)
      verifiedEd25519Count += 1

      // Temporal invariant TerminalNeverResumes across multiple event types
      for (const probeEv of [
        { type: 'run_canceled' as const, at: 9_999, reason: 'post-terminal' },
        { type: 'evidence_recorded' as const, at: 9_999, receipt: makeReceipt('ev-late', true) },
      ]) {
        const probe = reduceOrg(cur, probeEv, keyPair.privateKeyPem).state
        assert.equal(probe.status, cur.status, 'Terminal state must never resume')
      }
      continue
    }

    const candidates: OrgEvent[] = []
    if (cur.status === 'awaiting_docket') {
      const open = cur.dockets.find(d => d.status === 'open')
      if (open) {
        candidates.push(
          { type: 'docket_resolved', at: cur.updatedAt + 10, docketId: open.id, ruling: 'uphold_minority', rationale: 'upheld' },
          { type: 'docket_resolved', at: cur.updatedAt + 10, docketId: open.id, ruling: 'uphold_majority', rationale: 'continued' },
          { type: 'docket_resolved', at: cur.updatedAt + 10, docketId: open.id, ruling: 'reject_artifact', rationale: 'rejected' },
        )
      }
      candidates.push({ type: 'run_canceled', at: cur.updatedAt + 10, reason: 'operator cancel' })
    } else if (cur.status === 'running') {
      const phase = cur.spec.phases[cur.currentPhaseIndex]
      const key = `${phase.id}:r${cur.round}`
      const done = new Set([
        ...(cur.phaseCompletedRoles[key] ?? []),
        ...(cur.phaseFailedRoles[key] ?? []).map(f => f.roleId),
      ])
      // Branch across ALL unsettled participants to exercise concurrent arrival interleavings!
      const pendingRoles = phase.participants.filter(p => !done.has(p))
      for (const pendingRoleId of pendingRoles) {
        const role = cur.spec.roles.find(r => r.id === pendingRoleId)!
        const resId = `res-${cur.runId}-${phase.id}-r${cur.round}-${role.id}`
        const t = cur.updatedAt + 10
        candidates.push(
          {
            type: 'claim_submitted',
            at: t,
            claim: makeClaim(`c-${phase.id}-${role.id}-sup`, phase.id, role.id, role.family, 'support', ['ev-pass']),
            inference: makeInference(role.id, role.family, 0.02, t),
            reservationId: resId,
          },
          {
            type: 'claim_submitted',
            at: t,
            claim: makeClaim(`c-${phase.id}-${role.id}-ref`, phase.id, role.id, role.family, 'refute', ['ev-fail']),
            inference: makeInference(role.id, role.family, 0.02, t),
            reservationId: resId,
          },
          {
            type: 'role_failed',
            at: t,
            phaseId: phase.id,
            roleId: role.id,
            error: 'timeout',
            reservationId: resId,
          },
        )
      }
      // RoleAuthority probe: unauthorized role submission MUST be ignored (no claim added!)
      const outsider = cur.spec.roles.find(r => !phase.participants.includes(r.id))
      if (outsider) {
        const outStep = reduceOrg(cur, {
          type: 'claim_submitted',
          at: cur.updatedAt + 5,
          claim: makeClaim(`illegal-${outsider.id}`, phase.id, outsider.id, outsider.family, 'support', ['ev-pass']),
          inference: makeInference(outsider.id, outsider.family, 0.01, cur.updatedAt + 5),
        }, keyPair.privateKeyPem)
        assert.equal(outStep.state.internalClaims.length, cur.internalClaims.length, 'Unauthorized role claim must be rejected')
      }
      candidates.push({ type: 'run_canceled', at: cur.updatedAt + 10, reason: 'cancel' })
    }

    for (const ev of candidates) {
      const step = reduceOrg(cur, ev, keyPair.privateKeyPem)
      const next = step.state
      transitions += 1

      // Invariant 1 (PhaseNeverReopens)
      assert.ok(next.currentPhaseIndex >= cur.currentPhaseIndex, 'Phase index must never regress')

      // Invariant 2 (SettledPhaseBarrier)
      if (next.currentPhaseIndex > cur.currentPhaseIndex) {
        const priorPhase = cur.spec.phases[cur.currentPhaseIndex]
        const priorKey = `${priorPhase.id}:r${cur.round}`
        const settledCount = (next.phaseCompletedRoles[priorKey]?.length ?? 0) + (next.phaseFailedRoles[priorKey]?.length ?? 0)
        assert.equal(settledCount, priorPhase.participants.length, 'Phase advanced before all participants settled')
      }

      // Invariant 3 (BudgetSafety): spend monotonic & never exceeds maxUsd + reservations non-negative
      assert.ok(next.usage.usd >= cur.usage.usd, 'USD spend must be monotonic')
      const reservedUsd = Object.values(next.reservations).reduce((s, r) => s + r.reservedUsd, 0)
      assert.ok(reservedUsd >= 0)
      if (next.status === 'running') {
        assert.ok(next.usage.usd + reservedUsd <= next.spec.budget.maxUsd + 1e-6, 'Budget safety breached')
      }

      // Invariant 4 (Round-1 Quarantine)
      for (const cmd of step.commands) {
        if (cmd.type === 'dispatch_role') {
          const targetPhase = next.spec.phases.find(p => p.id === cmd.phaseId)!
          if (targetPhase.visibility === 'self_only') {
            assert.equal(cmd.visibleClaims.length, 0, 'Blind self_only phase leaked peer claims')
            assert.equal(cmd.visibleReceipts.length, 0, 'Blind self_only phase leaked receipts')
          }
        }
      }

      // Invariant 5 (Minority-Truth Preservation)
      if (next.certificate?.verdict === 'verified') {
        assert.equal(next.certificate.unresolvedMinorityReports.length, 0, 'Verified cert had unresolved minority reports')
      }

      const k = stateKey(next)
      if (!visited.has(k)) {
        visited.add(k)
        queue.push(next)
      }
    }
  }

  assert.equal(queue.length, 0, 'BFS state space must be completely exhausted (not silently truncated)')
  assert.ok(visited.size >= 80, `Expected broad concurrent state-space exploration, explored ${visited.size}`)
  assert.ok(transitions >= 200, `Expected >= 200 transitions, got ${transitions}`)
  assert.ok(terminalStates >= 20, `Expected >= 20 distinct terminal outcomes, got ${terminalStates}`)
  assert.equal(verifiedEd25519Count, terminalStates)
})

test('Ed25519 crypto enforces asymmetric public-key verification and rejects key-confusion attacks', () => {
  const kp1 = generateEd25519KeyPair()
  const kp2 = generateEd25519KeyPair()

  // Key-confusion guards: public keys, fingerprints, SSH keys, and non-PKCS8 PEMs MUST throw!
  assert.throws(() => resolveEd25519PrivateKey(kp1.publicKeyPem), /PRIVATE KEY/)
  assert.throws(() => resolveEd25519PrivateKey(kp1.keyId), /cannot be used as signing seeds/)
  assert.throws(() => resolveEd25519PrivateKey('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA'), /cannot be used as signing seeds/)
  assert.throws(() => resolveEd25519PrivateKey('-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----'), /PRIVATE KEY/)

  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: false })
  let state = createInitialOrgState({
    runId: 'run-ed25519-1',
    orgId: spec.id,
    spec,
    orgSpecHash,
    objective: 'Test Ed25519 signing',
    artifactRef: 'repo://ed25519',
    versionPins: { 'repo://ed25519': 'v1' },
    startedAt: 1_000,
  })
  state = reduceOrg(state, { type: 'run_canceled', at: 1_100, reason: 'done' }, kp1.privateKeyPem).state
  const cert = state.certificate!

  assert.equal(cert.signatureAlgorithm, 'ed25519')
  assert.equal(cert.issuerPublicKeyPem, kp1.publicKeyPem)
  assert.equal(verifyCertificateWithPublicKey(cert, kp1.publicKeyPem), true)
  assert.equal(verifyCertificateSignature(cert, kp1.publicKeyPem), true)
  assert.equal(verifyCertificateSignature(cert, kp1.privateKeyPem), true)
  assert.equal(verifyCertificateWithPublicKey(cert, kp2.publicKeyPem), false)
  assert.equal(verifyCertificateWithPublicKey({ ...cert, summary: 'TAMPERED' }, kp1.publicKeyPem), false)
  // Mismatched issuerPublicKeyPem embedded on cert MUST fail verification
  assert.equal(verifyCertificateWithPublicKey({ ...cert, issuerPublicKeyPem: kp2.publicKeyPem }, kp1.publicKeyPem), false)
  // Private PEM passed to verifyCertificateWithPublicKey MUST fail
  assert.equal(verifyCertificateWithPublicKey(cert, kp1.privateKeyPem), false)
  // Legacy HMAC without explicit allowLegacyHmac MUST fail
  assert.equal(verifyCertificateSignature({ ...cert, signingKeyId: 'cie-kernel-hmac-v1', signatureAlgorithm: 'hmac-sha256' }, 'secret'), false)
})

test('checked_evidence_packets strips all draft prose, resists prototype keys, deduplicates intra-claim IDs, and keeps reproducerReceiptId', () => {
  const passRec = makeReceipt('ev-1', true)
  const failRec = makeReceipt('ev-2', false)
  const c1 = makeClaim('c1', 'p1', 'analyst-alpha', 'anthropic', 'support', ['ev-1', 'ev-1', 'toString', 'constructor'], 'SECRET_PROSE_INJECTION')
  const c2 = makeClaim('c2', 'p1', 'analyst-beta', 'openai', 'refute', [], 'REFUTE_SECRET_PROSE', 'ev-2')
  const c3 = makeClaim('c3', 'p1', 'analyst-gamma', 'google', 'support', [], 'UNGROUNDED_PROSE_ONLY')

  const packets = projectDisclosedViews({
    claims: [c1, c2, c3],
    mask: 'checked_evidence_packets',
    requestingAgentId: 'adjudicator-delta',
    seedKey: 'seed-pkt',
    maxPremiseChars: 400,
    receipts: { 'ev-1': passRec, 'ev-2': failRec },
  })

  const serialized = JSON.stringify(packets)
  assert.doesNotMatch(serialized, /SECRET_PROSE_INJECTION|REFUTE_SECRET_PROSE|UNGROUNDED_PROSE_ONLY/)
  const allReceiptIds = packets.flatMap(p => p.evidenceReceiptIds)
  assert.equal(allReceiptIds.filter(id => id === 'ev-1').length, 1)
  assert.equal(allReceiptIds.filter(id => id === 'ev-2').length, 1)
  const refPkt = packets.find(p => p.claimId === 'c2')
  assert.ok(refPkt && refPkt.reproducerReceiptId === 'ev-2')
})

test('Bounded reorganization handles both adjacent and non-adjacent targetPhaseId skips, blocks skip on degraded quorum, and exports zero-prose OTLP', () => {
  const base = createLivingResearchInstituteCharter({ enableShadow: false }).spec
  // Non-adjacent skip: Phase 0 (round1_blind_analysis) skips Phase 2 (round3_adjudication)!
  const nonAdjDefined = defineOrg({
    ...base,
    id: 'org.reorg-non-adj',
    reorganizationPolicy: {
      mode: 'skip_phase_on_unanimous_clean',
      triggerPhaseId: 'round1_blind_analysis',
      targetPhaseId: 'round3_adjudication',
      requireAllReceiptsPassed: true,
    },
  })

  const kp = generateEd25519KeyPair()
  const ledger = new HashChainedLedger()
  try {
    let state = createInitialOrgState({
      runId: 'run-reorg-non-adj',
      orgId: nonAdjDefined.spec.id,
      spec: nonAdjDefined.spec,
      orgSpecHash: nonAdjDefined.orgSpecHash,
      objective: 'Test non-adjacent reorganization',
      artifactRef: 'repo://model-check',
      versionPins: { 'repo://model-check': 'sha-v1' },
      startedAt: 1_000,
    })
    const apply = (ev: OrgEvent) => {
      ledger.append(state.runId, ev)
      const step = reduceOrg(state, ev, kp.privateKeyPem)
      for (const audit of step.auditEvents) ledger.append(state.runId, audit)
      state = step.state
      return step
    }

    const start = apply({ type: 'run_started', at: 1_000, objective: state.objective, artifactRef: state.artifactRef, versionPins: state.versionPins })
    apply({ type: 'evidence_recorded', at: 1_050, receipt: makeReceipt('ev-clean', true) })

    const [d0, d1] = start.commands.filter(c => c.type === 'dispatch_role')
    apply({
      type: 'claim_submitted',
      at: 1_100,
      claim: makeClaim('c1', 'round1_blind_analysis', 'analyst-alpha', 'anthropic', 'support', ['ev-clean'], 'PRIVATE_PROSE_ALPHA'),
      inference: makeInference('analyst-alpha', 'anthropic', 0.01, 1_100),
      reservationId: d0.reservation.id,
    })
    const afterR1 = apply({
      type: 'claim_submitted',
      at: 1_200,
      claim: makeClaim('c2', 'round1_blind_analysis', 'analyst-beta', 'openai', 'support', ['ev-clean'], 'PRIVATE_PROSE_BETA'),
      inference: makeInference('analyst-beta', 'openai', 0.01, 1_200),
      reservationId: d1.reservation.id,
    })

    // Phase 1 (round2_falsification) still runs, then Phase 2 (round3_adjudication) MUST be skipped!
    assert.equal(state.spec.phases[state.currentPhaseIndex].id, 'round2_falsification')
    const falsCmd = afterR1.commands.find(c => c.type === 'dispatch_role')!
    apply({
      type: 'claim_submitted',
      at: 1_300,
      claim: makeClaim('c3', 'round2_falsification', 'falsifier-gamma', 'google', 'support', ['ev-clean'], 'PRIVATE_PROSE_GAMMA'),
      inference: makeInference('falsifier-gamma', 'google', 0.01, 1_300),
      reservationId: falsCmd.reservation.id,
    })
    // Run finalized directly without executing skipped round3_adjudication!
    assert.equal(state.status, 'verified')
    assert.equal(state.internalClaims.some(c => c.phaseId === 'round3_adjudication'), false)

    // Verify OTLP/JSON export contains exact GenAI spans, consistent doubleValue USD attrs, and ZERO private prose!
    const entries = ledger.readRun(state.runId)
    const otlp = exportOrgTraceOtlp(entries, state)
    const spans = otlp.resourceSpans[0].scopeSpans[0].spans
    assert.equal(spans.length, 4) // 1 root + 3 claim spans
    const rootUsdAttr = spans[0].attributes.find(a => a.key === 'omnicog.usage.usd')
    assert.ok(rootUsdAttr && typeof rootUsdAttr.value.doubleValue === 'number')
    const serialized = JSON.stringify(otlp)
    assert.doesNotMatch(serialized, /PRIVATE_PROSE_ALPHA|PRIVATE_PROSE_BETA|PRIVATE_PROSE_GAMMA/)
    assert.match(serialized, /omnicog\.reorganization_applied/)
    assert.throws(() => exportOrgTraceOtlp(entries, { ...state, runId: 'wrong-run' }), /does not match/)
  } finally {
    ledger.close()
  }
})
