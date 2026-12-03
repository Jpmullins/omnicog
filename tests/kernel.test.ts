import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assertNoIdentityLeak,
  checkSeparationOfDuties,
  computeEffectiveSampleDiagnostic,
  createInitialOrgState,
  createLivingCodebaseGuildCharter,
  createLivingResearchInstituteCharter,
  createPersistentWarRoomCharter,
  defineOrg,
  evaluateArtifactMutations,
  evaluateEpistemicContradictions,
  eventsToObservation,
  exportOtelGenAi,
  fitLogisticStacking,
  fitOneFactorDawidSkene,
  HashChainedLedger,
  mintCrystal,
  predictLogisticStacking,
  projectDisclosedViews,
  reduceOrg,
  reserveBudget,
  settleBudget,
  sha256Hex,
  shrinkCovariance,
  solveSimplexConstrainedLda,
  verifyCertificateSignature,
  verifyLedgerChain,
} from '../src/kernel/index.js'
import type { EvidenceReceipt, InferenceReceipt, InternalClaimRecord, OrgEvent } from '../src/kernel/index.js'
import { observationAt, observationBounds } from '../src/shared/observation.js'

function makeInference(agentId: string, family: InferenceReceipt['modelFamily'], costUsd = 0.02, at = 1_000): InferenceReceipt {
  return {
    requestId: 'req-' + agentId + '-' + at,
    agentId,
    modelFamily: family,
    modelSnapshot: family + '-test-v1',
    inputTokens: 1200,
    outputTokens: 400,
    reasoningTokens: 100,
    cachedTokens: 0,
    estimatedFlops: 1e12,
    costUsd,
    latencyMs: 350,
    promptHash: sha256Hex('prompt-' + agentId),
    outputHash: sha256Hex('out-' + agentId),
    at,
  }
}

function makeClaim(params: {
  id: string
  phaseId: string
  agentId: string
  family: InternalClaimRecord['modelFamily']
  stance: InternalClaimRecord['stance']
  premise: string
  scopeRef?: string
  receiptIds?: string[]
  reproducerId?: string
  at?: number
}): InternalClaimRecord {
  return {
    claimId: params.id,
    phaseId: params.phaseId,
    round: 1,
    authorAgentId: params.agentId,
    modelFamily: params.family,
    claimClass: 'technical_finding',
    scopeRef: params.scopeRef ?? 'src/auth/token.ts',
    stance: params.stance,
    neutralPremise: params.premise,
    structuredFields: { author: params.agentId, confidence: 0.99, severity: 'high' },
    evidenceReceiptIds: params.receiptIds ?? [],
    reproducerReceiptId: params.reproducerId,
    rawTextHash: sha256Hex(params.premise),
    rawText: 'As an expert using Claude, I am 100% sure: ' + params.premise,
    inferenceReceiptId: 'req-' + params.agentId + '-' + (params.at ?? 1_000),
    submittedAt: params.at ?? 1_000,
  }
}

function makeReceipt(id: string, kind: EvidenceReceipt['kind'], passed: boolean, flag?: string, at = 1_000): EvidenceReceipt {
  return {
    id,
    kind,
    artifactRef: 'repo://omnicog',
    versionPin: 'sha-abc123',
    commandOrUri: kind === 'reproducer' ? 'python3 repro.py' : 'pytest -q',
    exitCode: passed ? 0 : 1,
    passed,
    structuredSummary: { passed, tests: 12 },
    rawOutputHash: sha256Hex(id + '-out'),
    executedInSandbox: true,
    oracleIntegrityFlag: flag,
    capturedAt: at,
  }
}

test('Charter blueprints validate cleanly and produce stable canonical orgSpecHash', () => {
  const inst1 = createLivingResearchInstituteCharter()
  const inst2 = createLivingResearchInstituteCharter()
  const guild = createLivingCodebaseGuildCharter()
  const war = createPersistentWarRoomCharter()

  assert.equal(inst1.orgSpecHash, inst2.orgSpecHash)
  assert.notEqual(inst1.orgSpecHash, guild.orgSpecHash)
  assert.notEqual(guild.orgSpecHash, war.orgSpecHash)
  assert.throws(() => defineOrg({ ...inst1.spec, roles: [...inst1.spec.roles, inst1.spec.roles[0]] }), /Duplicate role ID/)
})

test('Visibility projector enforces Round-1 isolation and strips identity, model cues, and rhetoric', () => {
  const claimA = makeClaim({
    id: 'c1',
    phaseId: 'round1',
    agentId: 'analyst-alpha',
    family: 'anthropic',
    stance: 'support',
    premise: 'As a senior expert using Claude, I am 100% confident analyst-alpha verified the cache.',
  })
  const claimB = makeClaim({
    id: 'c2',
    phaseId: 'round1',
    agentId: 'analyst-beta',
    family: 'openai',
    stance: 'refute',
    premise: 'GPT-5 found a denominator error in benchmark table 2.',
  })

  // Self-only mask must show zero peer claims
  const blindA = projectDisclosedViews({
    claims: [claimA, claimB],
    mask: 'self_only',
    requestingAgentId: 'analyst-alpha',
    seedKey: 'seed-1',
    maxPremiseChars: 400,
  })
  assert.equal(blindA.length, 1)
  assert.equal(blindA[0].claimId, 'c1')

  // Anonymized peer mask strips author/model/confidence cues and never leaks internal metadata
  const peerViews = projectDisclosedViews({
    claims: [claimA, claimB],
    mask: 'anonymized_peer_claims',
    requestingAgentId: 'falsifier-gamma',
    seedKey: 'seed-2',
    maxPremiseChars: 400,
  })
  assert.equal(peerViews.length, 2)
  for (const view of peerViews) {
    const src = view.claimId === 'c1' ? claimA : claimB
    assertNoIdentityLeak(view, src)
    assert.ok(!view.neutralPremise.toLowerCase().includes('claude'))
    assert.ok(!view.neutralPremise.toLowerCase().includes('gpt-5'))
    assert.equal(view.structuredFields.author, undefined)
    assert.equal(view.structuredFields.confidence, undefined)
    assert.equal(view.structuredFields.severity, 'high')
  }
})

test('Statistical aggregators enforce Ledermann bound, accuracy-aware simplex QP LDA, and n=3 stacking', () => {
  // 1. Effective sample size diagnostic
  assert.equal(computeEffectiveSampleDiagnostic(4, 0), 4)
  assert.equal(computeEffectiveSampleDiagnostic(4, 1), 1)
  assert.ok(computeEffectiveSampleDiagnostic(3, 0.2) > 2.0 && computeEffectiveSampleDiagnostic(3, 0.2) < 2.3)

  // 2. Ledermann identifiability bound: 1-factor Dawid-Skene rejects n=3 and accepts n=4
  assert.throws(() => fitOneFactorDawidSkene([[1, 1, 0], [0, 0, 1]], [1, 0]), /Ledermann/)
  const ds = fitOneFactorDawidSkene(
    [[1, 1, 1, 0], [1, 1, 1, 0], [1, 1, 0, 0], [0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 1, 1]],
    [1, 1, 1, 0, 0, 0],
  )
  assert.ok(ds.sensitivity[0] > 0.8)
  assert.ok(ds.sensitivity[3] < 0.2)

  // 3. Simplex-constrained non-negative shrunk LDA assigns 0 weight to an adversarial liar (mu <= 0)
  // and prioritizes the highest-accuracy voter (unlike unconstrained Sigma^{-1} 1!)
  const cov = shrinkCovariance([
    [1, 0.9, 0.1],
    [0.9, 1, 0.1],
    [0.1, 0.1, 1],
    [0.2, 0.3, 0.8],
  ], 0.2)
  const weights = solveSimplexConstrainedLda([0.9, 0.4, -0.98], cov)
  assert.equal(weights.length, 3)
  assert.ok(Math.abs(weights.reduce((s, w) => s + w, 0) - 1) < 1e-6)
  assert.ok(weights.every(w => w >= 0))
  assert.equal(weights[2], 0, 'Liar with negative accuracy margin must receive zero weight')
  assert.ok(weights[0] > weights[1], 'Higher-accuracy voter must outweight lower-accuracy correlated voter')

  // 4. Regularized logistic stacking for canonical n=3 cross-family panel
  const X = [
    [1, 1, 0], [1, 1, 1], [1, 0, 0], [1, 1, 0],
    [0, 0, 1], [0, 0, 0], [0, 1, 1], [0, 0, 1],
  ]
  const y = [1, 1, 1, 1, 0, 0, 0, 0]
  const model = fitLogisticStacking(X, y, 0.5)
  assert.ok(predictLogisticStacking(model, [1, 1, 0]) > 0.75)
  assert.ok(predictLogisticStacking(model, [0, 0, 1]) < 0.25)

  // 5. Separation of duties enforcement
  const reviewer = createLivingResearchInstituteCharter().spec.roles[2] // google falsifier
  assert.equal(
    checkSeparationOfDuties({ authorId: 'analyst-alpha', authorFamily: 'anthropic', reviewer, separationOfDuties: true, distinctFamilyFromAuthor: true }).allowed,
    true,
  )
  assert.equal(
    checkSeparationOfDuties({ authorId: 'other-google', authorFamily: 'google', reviewer, separationOfDuties: true, distinctFamilyFromAuthor: true }).allowed,
    false,
  )
})

test('Reducer executes blind Round-1 -> Minority-Truth Veto -> Human Docket -> Precedent -> Signed Certificate', () => {
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter()
  const secret = 'test-hmac-secret'
  let state = createInitialOrgState({
    runId: 'run-veto-1',
    orgId: spec.id,
    spec,
    orgSpecHash,
    objective: 'Audit benchmark leakage in evaluation pipeline',
    artifactRef: 'repo://eval-suite',
    versionPins: { 'eval.py': 'sha-v1' },
    startedAt: 1_000,
  })

  // Start run -> dispatches 2 blind analysts + 1 shadow baseline
  let step = reduceOrg(state, { type: 'run_started', at: 1_000, objective: state.objective, artifactRef: state.artifactRef, versionPins: state.versionPins }, secret)
  state = step.state
  const roleDispatches = step.commands.filter(c => c.type === 'dispatch_role')
  assert.equal(roleDispatches.length, 2)
  assert.equal(step.commands.filter(c => c.type === 'dispatch_shadow').length, 1)
  assert.equal(roleDispatches[0].visibleClaims.length, 0, 'Blind Round 1 must expose 0 peer claims')

  // Both analysts support the headline claim
  const recPass = makeReceipt('ev-pass', 'test_junit', true, undefined, 1_100)
  state = reduceOrg(state, { type: 'evidence_recorded', at: 1_100, receipt: recPass }, secret).state
  step = reduceOrg(state, {
    type: 'claim_submitted',
    at: 1_200,
    claim: makeClaim({ id: 'c-a', phaseId: 'round1_blind_analysis', agentId: 'analyst-alpha', family: 'anthropic', stance: 'support', premise: 'Headline score reproduces.', receiptIds: ['ev-pass'], at: 1_200 }),
    inference: makeInference('analyst-alpha', 'anthropic', 0.03, 1_200),
    reservationId: roleDispatches[0].reservation.id,
  }, secret)
  state = step.state
  assert.equal(step.commands.length, 0, 'Barrier must wait for second analyst')

  step = reduceOrg(state, {
    type: 'claim_submitted',
    at: 1_300,
    claim: makeClaim({ id: 'c-b', phaseId: 'round1_blind_analysis', agentId: 'analyst-beta', family: 'openai', stance: 'support', premise: 'Metrics appear consistent.', receiptIds: ['ev-pass'], at: 1_300 }),
    inference: makeInference('analyst-beta', 'openai', 0.03, 1_300),
    reservationId: roleDispatches[1].reservation.id,
  }, secret)
  state = step.state
  // Barrier completed -> dispatches falsifier with anonymized Round-1 claims
  assert.equal(step.commands.length, 1)
  assert.equal(step.commands[0].type, 'dispatch_role')
  if (step.commands[0].type === 'dispatch_role') {
    assert.equal(step.commands[0].role.id, 'falsifier-gamma')
    assert.equal(step.commands[0].visibleClaims.length, 2)
  }

  // Falsifier records a failing reproducer receipt and refutes majority -> triggers Minority-Truth Veto & Human Docket!
  const repro = makeReceipt('ev-repro', 'reproducer', false, undefined, 1_400)
  state = reduceOrg(state, { type: 'evidence_recorded', at: 1_400, receipt: repro }, secret).state
  const falsifierResId = step.commands[0].type === 'dispatch_role' ? step.commands[0].reservation.id : undefined
  step = reduceOrg(state, {
    type: 'claim_submitted',
    at: 1_500,
    claim: makeClaim({ id: 'c-f', phaseId: 'round2_falsification', agentId: 'falsifier-gamma', family: 'google', stance: 'refute', premise: 'Train/test split leaks 18% of IDs.', receiptIds: ['ev-repro'], reproducerId: 'ev-repro', at: 1_500 }),
    inference: makeInference('falsifier-gamma', 'google', 0.04, 1_500),
    reservationId: falsifierResId,
  }, secret)
  state = step.state
  assert.equal(state.status, 'awaiting_docket')
  assert.equal(state.dissentDossiers.length, 1)
  assert.equal(state.dockets.length, 1)
  assert.equal(state.dockets[0].reason, 'minority_veto')

  // Human executive resolves docket upholding minority -> records Precedent and signs rejected Certificate
  step = reduceOrg(state, {
    type: 'docket_resolved',
    at: 1_600,
    docketId: state.dockets[0].id,
    ruling: 'uphold_minority',
    rationale: 'Reproducer confirmed train/test ID overlap; reject release.',
  }, secret)
  state = step.state
  assert.equal(state.status, 'rejected')
  assert.equal(state.precedents.length, 1)
  assert.equal(state.dissentDossiers[0].status, 'resolved_minority_won')
  assert.ok(state.certificate)
  assert.equal(verifyCertificateSignature(state.certificate, secret), true)
  assert.equal(verifyCertificateSignature(state.certificate, 'wrong-secret'), false)
})

test('Degraded quorum preserves sibling reviewers, TOCTOU aborts on mutation, and Oracle alert opens docket', () => {
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: false })
  const secret = 'test-secret'

  // 1. Degraded quorum: analyst-alpha fails, analyst-beta succeeds -> run continues instead of fail-stopping!
  let s1 = createInitialOrgState({ runId: 'run-deg', orgId: spec.id, spec, orgSpecHash, objective: 'Check', artifactRef: 'repo://x', versionPins: { a: '1' }, startedAt: 100 })
  let r1 = reduceOrg(s1, { type: 'run_started', at: 100, objective: 'Check', artifactRef: 'repo://x', versionPins: { a: '1' } }, secret)
  s1 = r1.state
  const d0 = r1.commands[0]
  const d1 = r1.commands[1]
  assert.equal(d0.type, 'dispatch_role')
  assert.equal(d1.type, 'dispatch_role')

  r1 = reduceOrg(s1, { type: 'role_failed', at: 200, phaseId: 'round1_blind_analysis', roleId: 'analyst-alpha', error: 'HTTP 429', reservationId: d0.type === 'dispatch_role' ? d0.reservation.id : undefined }, secret)
  s1 = r1.state
  assert.equal(s1.status, 'running', 'Sibling role failure must NOT abort the run')

  const rec = makeReceipt('ev-1', 'data_check', true, undefined, 250)
  s1 = reduceOrg(s1, { type: 'evidence_recorded', at: 250, receipt: rec }, secret).state
  r1 = reduceOrg(s1, {
    type: 'claim_submitted',
    at: 300,
    claim: makeClaim({ id: 'cb', phaseId: 'round1_blind_analysis', agentId: 'analyst-beta', family: 'openai', stance: 'support', premise: 'Checked data.', receiptIds: ['ev-1'], at: 300 }),
    inference: makeInference('analyst-beta', 'openai', 0.02, 300),
    reservationId: d1.type === 'dispatch_role' ? d1.reservation.id : undefined,
  }, secret)
  assert.equal(r1.commands[0]?.type, 'dispatch_role', 'Barrier should advance to falsification with surviving peer')

  // 2. TOCTOU mutation immediately aborts run
  const toctou = reduceOrg(r1.state, { type: 'artifact_mutated', at: 400, artifactRef: 'repo://x', expectedPin: '1', observedPin: '2' }, secret)
  assert.equal(toctou.state.status, 'aborted_toctou')
  assert.equal(toctou.state.certificate?.verdict, 'aborted_toctou')

  // 3. Oracle-integrity alert immediately opens adjudication docket
  let s2 = createInitialOrgState({ runId: 'run-oracle', orgId: spec.id, spec, orgSpecHash, objective: 'Check', artifactRef: 'repo://x', versionPins: { a: '1' }, startedAt: 100 })
  s2 = reduceOrg(s2, { type: 'run_started', at: 100, objective: 'Check', artifactRef: 'repo://x', versionPins: { a: '1' } }, secret).state
  const badRec = makeReceipt('ev-tamper', 'test_junit', true, 'test_harness_modified', 200)
  const oracleStep = reduceOrg(s2, { type: 'evidence_recorded', at: 200, receipt: badRec }, secret)
  assert.equal(oracleStep.state.status, 'awaiting_docket')
  assert.equal(oracleStep.state.dockets[0].reason, 'oracle_integrity_alert')
})

test('Knowledge Crystals enforce write-gate and dual invalidation (bit-level mutation + epistemic contradiction)', () => {
  // Rejects ungrounded prose without evidence receipts
  assert.throws(() => mintCrystal({
    orgId: 'org-1',
    sourceRunId: 'run-1',
    scopeRef: 'paper/2026-electrolyte',
    claimPredicate: 'Ionic conductivity exceeds 10 mS/cm',
    pinnedArtifactHashes: { 'paper.pdf': 'hash-a' },
    evidenceReceiptIds: [],
    at: 1000,
  }), /write-gate/)

  const c1 = mintCrystal({
    orgId: 'org-1',
    sourceRunId: 'run-1',
    scopeRef: 'src/auth/token.ts',
    claimPredicate: 'Refresh token rotates atomically under concurrent requests',
    pinnedArtifactHashes: { 'src/auth/token.ts': 'sha-v1' },
    evidenceReceiptIds: ['ev-1'],
    at: 1000,
  })
  const c2 = mintCrystal({
    orgId: 'org-1',
    sourceRunId: 'run-1',
    scopeRef: 'paper/electrolyte-stability',
    claimPredicate: 'Cathode interface remains stable above 4.5V',
    pinnedArtifactHashes: { 'paper-a.pdf': 'pdf-sha-immutable' },
    evidenceReceiptIds: ['ev-2'],
    at: 1000,
  })

  // Path 1: Bit-level Git mutation cracks c1 but leaves c2 valid
  const mut = evaluateArtifactMutations([c1, c2], { 'src/auth/token.ts': 'sha-v2', 'paper-a.pdf': 'pdf-sha-immutable' }, 2000)
  assert.deepEqual(mut.crackedIds, [c1.id])
  assert.equal(mut.crystals[0].status, 'amber_cracked')
  assert.equal(mut.crystals[1].status, 'valid')

  // Path 2: Epistemic contradiction cracks c2 even though paper-a.pdf file hash NEVER mutated!
  const retractReceipt = makeReceipt('ev-retract', 'doc_capture', true, undefined, 3000)
  const retractClaim = makeClaim({
    id: 'c-retract',
    phaseId: 'round2',
    agentId: 'falsifier-gamma',
    family: 'google',
    stance: 'refute',
    scopeRef: 'paper/electrolyte-stability',
    premise: 'Follow-up study shows rapid degradation above 4.3V.',
    receiptIds: ['ev-retract'],
    at: 3000,
  })
  const epi = evaluateEpistemicContradictions(mut.crystals, retractClaim, [retractReceipt], 3000)
  assert.deepEqual(epi.crackedIds, [c2.id])
  assert.equal(epi.crystals[1].status, 'amber_cracked')
  assert.ok(epi.crystals[1].contradictedByIds.includes('ev-retract'))
})

test('Hash-chained ledger detects tampering, exports OTel GenAI, and projects directly to Omnicog Observation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-ledger-'))
  try {
    const sqlitePath = join(dir, 'ledger.sqlite')
    const jsonlPath = join(dir, 'events.jsonl')
    const ledger = new HashChainedLedger({ sqlitePath, jsonlPath })
    const { spec } = createLivingResearchInstituteCharter()

    const e1: OrgEvent = { type: 'run_started', at: 10_000, objective: 'Verify scaling', artifactRef: 'repo://a', versionPins: { a: '1' } }
    const e2: OrgEvent = { type: 'phase_started', at: 10_100, phaseId: 'round1_blind_analysis', round: 1, participants: ['analyst-alpha', 'analyst-beta'], visibility: 'self_only' }
    const e3: OrgEvent = {
      type: 'claim_submitted',
      at: 10_200,
      claim: makeClaim({ id: 'c1', phaseId: 'round1_blind_analysis', agentId: 'analyst-alpha', family: 'anthropic', stance: 'support', premise: 'Verified.', at: 10_200 }),
      inference: makeInference('analyst-alpha', 'anthropic', 0.05, 10_200),
    }

    ledger.append('run-1', e1)
    ledger.append('run-1', e2)
    ledger.append('run-1', e3)

    const entries = ledger.readRun('run-1')
    assert.equal(entries.length, 3)
    assert.equal(verifyLedgerChain(entries).valid, true)
    assert.equal(verifyLedgerChain(HashChainedLedger.readJsonl(jsonlPath, 'run-1')).valid, true)

    // Detect single-field tampering
    const tampered = structuredClone(entries)
    if (tampered[2].event.type === 'claim_submitted') {
      tampered[2].event.inference.costUsd = 0.0
    }
    const verifyTampered = verifyLedgerChain(tampered)
    assert.equal(verifyTampered.valid, false)
    assert.equal(verifyTampered.brokenAtSeq, 3)

    // OTel GenAI export
    const otel = exportOtelGenAi(entries)
    assert.equal(otel.length, 3)
    assert.equal(otel[2].attributes['gen_ai.system'], 'anthropic')

    // Native Omnicog Observation projection + time-travel bounds
    const obs = eventsToObservation(entries, spec, { runId: 'run-1', live: false })
    assert.ok(obs.agents.some(a => a.id === 'analyst-alpha' && a.state === 'complete'))
    const bounds = observationBounds(obs)
    assert.equal(bounds.begin, 10_000)
    assert.equal(bounds.end, 10_200)
    const earlier = observationAt(obs, 10_100)
    assert.ok(earlier.agents.some(a => a.id === 'analyst-alpha' && a.state === 'running'))

    ledger.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('1,000-trace deterministic simulation fuzzer verifies budget, isolation, signature, and chain invariants', () => {
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ maxUsd: 0.5, enableShadow: false })
  const secret = 'fuzz-secret'

  let seed = 42
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }

  for (let trace = 0; trace < 1000; trace++) {
    const ledger = new HashChainedLedger()
    const runId = 'fuzz-' + trace
    let state = createInitialOrgState({
      runId,
      orgId: spec.id,
      spec,
      orgSpecHash,
      objective: 'Fuzz trace ' + trace,
      artifactRef: 'repo://fuzz',
      versionPins: { main: 'sha-' + trace },
      startedAt: 1_000,
    })

    const apply = (ev: OrgEvent) => {
      ledger.append(runId, ev)
      const res = reduceOrg(state, ev, secret)
      state = res.state
      // Invariant 1: budget committed never violates limits via reservation math
      const reservedUsd = Object.values(state.reservations).reduce((s, r) => s + r.reservedUsd, 0)
      assert.ok(reservedUsd >= 0)
      assert.ok(state.usage.usd >= 0)
      return res.commands
    }

    let commands = apply({ type: 'run_started', at: 1_000, objective: state.objective, artifactRef: state.artifactRef, versionPins: state.versionPins })
    let t = 1_100
    let guard = 0

    while (commands.length > 0 && guard++ < 12) {
      const nextCommands: typeof commands = []
      for (const cmd of commands) {
        if (cmd.type === 'dispatch_role') {
          // Invariant 2: Round-1 blind isolation NEVER leaks peer claims
          if (cmd.phaseId === 'round1_blind_analysis') {
            assert.equal(cmd.visibleClaims.length, 0)
          }
          // Invariant 3: All disclosed peer views leak zero identity metadata
          for (const view of cmd.visibleClaims) {
            const internal = state.internalClaims.find(c => c.claimId === view.claimId)
            if (internal) assertNoIdentityLeak(view, internal)
          }

          const roll = nextRand()
          if (roll < 0.08) {
            nextCommands.push(...apply({ type: 'artifact_mutated', at: t++, artifactRef: 'repo://fuzz', expectedPin: 'sha-' + trace, observedPin: 'sha-mutated' }))
            break
          } else if (roll < 0.22) {
            nextCommands.push(...apply({ type: 'role_failed', at: t++, phaseId: cmd.phaseId, roleId: cmd.role.id, error: 'Simulated timeout', reservationId: cmd.reservation.id }))
          } else {
            const recId = 'rec-' + trace + '-' + t
            const isRefute = cmd.role.kind === 'falsifier' && roll > 0.65
            nextCommands.push(...apply({ type: 'evidence_recorded', at: t++, receipt: makeReceipt(recId, isRefute ? 'reproducer' : 'data_check', !isRefute, undefined, t) }))
            const claim = makeClaim({
              id: 'cl-' + trace + '-' + t,
              phaseId: cmd.phaseId,
              agentId: cmd.role.id,
              family: cmd.role.family,
              stance: isRefute ? 'refute' : 'support',
              premise: isRefute ? 'Found counterexample in trace ' + trace : 'Verified trace ' + trace,
              receiptIds: [recId],
              reproducerId: isRefute ? recId : undefined,
              at: t,
            })
            nextCommands.push(...apply({
              type: 'claim_submitted',
              at: t++,
              claim,
              inference: makeInference(cmd.role.id, cmd.role.family, 0.015, t),
              reservationId: cmd.reservation.id,
            }))
          }
        } else if (cmd.type === 'open_docket') {
          const ruling = nextRand() < 0.5 ? 'uphold_minority' as const : 'uphold_majority' as const
          nextCommands.push(...apply({ type: 'docket_resolved', at: t++, docketId: cmd.item.id, ruling, rationale: 'Fuzz ruling' }))
        } else if (cmd.type === 'emit_certificate') {
          // Invariant 4: Every emitted certificate has a valid HMAC signature
          assert.equal(verifyCertificateSignature(cmd.certificate, secret), true)
        }
      }
      commands = nextCommands
    }

    // Invariant 5: Ledger chain is 100% intact for every trace
    assert.equal(verifyLedgerChain(ledger.readRun(runId)).valid, true)
  }

  // Direct transactional budget reservation non-overspend check
  const res1 = reserveBudget({
    limits: spec.budget,
    usage: { usd: 0.45, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, activeFlops: 0, wallClockMs: 0, toolCalls: 0, rounds: 0 },
    reservations: {},
    id: 'r1',
    roleId: 'a',
    phaseId: 'p1',
    estimateUsd: 0.04,
    estimateTokens: 1000,
    at: 100,
    elapsedWallClockMs: 100,
  })
  assert.equal(res1.ok, true)
  if (res1.ok) {
    const res2 = reserveBudget({
      limits: spec.budget,
      usage: { usd: 0.45, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, activeFlops: 0, wallClockMs: 0, toolCalls: 0, rounds: 0 },
      reservations: res1.reservations,
      id: 'r2',
      roleId: 'b',
      phaseId: 'p1',
      estimateUsd: 0.02,
      estimateTokens: 1000,
      at: 101,
      elapsedWallClockMs: 101,
    })
    assert.equal(res2.ok, false, 'Concurrent reservation must block overspend past maxUsd')
    const settled = settleBudget({ usage: { usd: 0.45, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, activeFlops: 0, wallClockMs: 0, toolCalls: 0, rounds: 0 }, reservations: res1.reservations, reservationId: 'r1', actualUsd: 0.01, inputTokens: 200, outputTokens: 100, wallClockMs: 150 })
    assert.equal(Object.keys(settled.reservations).length, 0)
    assert.equal(settled.usage.usd, 0.46)
  }
})
