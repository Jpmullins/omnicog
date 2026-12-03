import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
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

function makeReceipt(id: string, kind: EvidenceReceipt['kind'], passed: boolean, flag?: string, at = 1_000, artifactRef = 'repo://omnicog', versionPin = 'sha-abc123'): EvidenceReceipt {
  return {
    id,
    kind,
    artifactRef,
    versionPin,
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

test('Visibility projector enforces Round-1 isolation and strips identity, model cues, roster names, and rhetoric', () => {
  const { spec } = createLivingResearchInstituteCharter()
  const claimA = makeClaim({
    id: 'c1',
    phaseId: 'round1',
    agentId: 'analyst-alpha',
    family: 'anthropic',
    stance: 'support',
    premise: 'As a senior expert using Claude-3.7-Sonnet (Analyst Alpha (Anthropic)), I am 100% confident analyst-alpha verified the cache.',
  })
  const claimB = makeClaim({
    id: 'c2',
    phaseId: 'round1',
    agentId: 'analyst-beta',
    family: 'openai',
    stance: 'refute',
    premise: 'GPT-5.2-mini found a denominator error in benchmark table 2.',
  })

  const blindA = projectDisclosedViews({
    claims: [claimA, claimB],
    mask: 'self_only',
    requestingAgentId: 'analyst-alpha',
    seedKey: 'seed-1',
    maxPremiseChars: 400,
    roster: spec.roles,
  })
  assert.equal(blindA.length, 1)
  assert.equal(blindA[0].claimId, 'c1')

  const peerViews = projectDisclosedViews({
    claims: [claimA, claimB],
    mask: 'anonymized_peer_claims',
    requestingAgentId: 'falsifier-gamma',
    seedKey: 'seed-2',
    maxPremiseChars: 400,
    roster: spec.roles,
  })
  assert.equal(peerViews.length, 2)
  for (const view of peerViews) {
    const src = view.claimId === 'c1' ? claimA : claimB
    assertNoIdentityLeak(view, src)
    assert.ok(!view.neutralPremise.toLowerCase().includes('claude'))
    assert.ok(!view.neutralPremise.toLowerCase().includes('gpt-5'))
    assert.ok(!view.neutralPremise.toLowerCase().includes('analyst alpha'))
    assert.equal(view.structuredFields.author, undefined)
    assert.equal(view.structuredFields.confidence, undefined)
    assert.equal(view.structuredFields.severity, 'high')
  }
})

test('Statistical aggregators enforce Ledermann bound, signed ALS loadings, accuracy-aware simplex QP LDA, and n=3 stacking', () => {
  assert.equal(computeEffectiveSampleDiagnostic(4, 0), 4)
  assert.equal(computeEffectiveSampleDiagnostic(4, 1), 1)
  assert.ok(computeEffectiveSampleDiagnostic(3, 0.2) > 2.0 && computeEffectiveSampleDiagnostic(3, 0.2) < 2.3)

  // Ledermann identifiability bound + heterogeneous signed rank-1 ALS loadings
  assert.throws(() => fitOneFactorDawidSkene([[1, 1, 0], [0, 0, 1]], [1, 0]), /Ledermann/)
  const ds = fitOneFactorDawidSkene(
    [
      [1, 1, 0.9, 0.1],
      [0.9, 0.85, 0.95, 0.2],
      [0.2, 0.25, 0.1, 0.9],
      [0.15, 0.2, 0.15, 0.85],
      [0.8, 0.8, 0.7, 0.3],
      [0, 0, 0, 1],
      [0, 0, 0.1, 0.95],
      [0.7, 0.75, 0.8, 0.25],
    ],
    [1, 1, 1, 1, 1, 0, 0, 0],
  )
  assert.ok(ds.factorLoadingsPos[0] > 0.5 && ds.factorLoadingsPos[1] > 0.5)
  assert.ok(ds.factorLoadingsPos[3] < -0.5, 'Negatively correlated voter must receive a negative factor loading')

  // Simplex-constrained non-negative shrunk LDA assigns 0 weight to an adversarial liar (mu <= 0)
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
  assert.ok(weights[0] > weights[1], 'Higher-accuracy voter must outweigh lower-accuracy correlated voter')

  // Regularized logistic stacking for canonical n=3 cross-family panel
  const X = [
    [1, 1, 0], [1, 1, 1], [1, 0, 0], [1, 1, 0],
    [0, 0, 1], [0, 0, 0], [0, 1, 1], [0, 0, 1],
  ]
  const y = [1, 1, 1, 1, 0, 0, 0, 0]
  const model = fitLogisticStacking(X, y, 0.5)
  assert.ok(predictLogisticStacking(model, [1, 1, 0]) > 0.75)
  assert.ok(predictLogisticStacking(model, [0, 0, 1]) < 0.25)

  const reviewer = createLivingResearchInstituteCharter().spec.roles[2]
  assert.equal(
    checkSeparationOfDuties({ authorId: 'analyst-alpha', authorFamily: 'anthropic', reviewer, separationOfDuties: true, distinctFamilyFromAuthor: true }).allowed,
    true,
  )
  assert.equal(
    checkSeparationOfDuties({ authorId: 'other-google', authorFamily: 'google', reviewer, separationOfDuties: true, distinctFamilyFromAuthor: true }).allowed,
    false,
  )
})

test('Reducer executes blind Round-1 -> Minority-Truth Veto -> Human Docket -> Precedent -> Signed Certificate & auditEvents', () => {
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

  // Empty signing secret must throw
  assert.throws(
    () => reduceOrg(state, { type: 'run_started', at: 1_000, objective: state.objective, artifactRef: state.artifactRef, versionPins: state.versionPins }, ''),
    /signingSecret/,
  )

  const ledger = new HashChainedLedger()
  const applyAndLog = (ev: OrgEvent) => {
    ledger.append(state.runId, ev)
    const step = reduceOrg(state, ev, secret)
    state = step.state
    for (const derived of step.auditEvents) ledger.append(state.runId, derived)
    return step
  }

  let step = applyAndLog({ type: 'run_started', at: 1_000, objective: state.objective, artifactRef: state.artifactRef, versionPins: state.versionPins })
  const roleDispatches = step.commands.filter(c => c.type === 'dispatch_role')
  assert.equal(roleDispatches.length, 2)
  assert.equal(step.commands.filter(c => c.type === 'dispatch_shadow').length, 1)
  assert.equal(roleDispatches[0].visibleClaims.length, 0, 'Blind Round 1 must expose 0 peer claims')
  assert.ok(step.auditEvents.some(e => e.type === 'phase_started'))

  const recPass = makeReceipt('ev-pass', 'test_junit', true, undefined, 1_100)
  applyAndLog({ type: 'evidence_recorded', at: 1_100, receipt: recPass })
  step = applyAndLog({
    type: 'claim_submitted',
    at: 1_200,
    claim: makeClaim({ id: 'c-a', phaseId: 'round1_blind_analysis', agentId: 'analyst-alpha', family: 'anthropic', stance: 'support', premise: 'Headline score reproduces.', receiptIds: ['ev-pass'], at: 1_200 }),
    inference: makeInference('analyst-alpha', 'anthropic', 0.03, 1_200),
    reservationId: roleDispatches[0].reservation.id,
  })
  assert.equal(step.commands.length, 0, 'Barrier must wait for second analyst')

  // Duplicate submission from analyst-alpha must be ignored (no double charge, no premature barrier)
  const dupStep = reduceOrg(state, {
    type: 'claim_submitted',
    at: 1_250,
    claim: makeClaim({ id: 'c-a-dup', phaseId: 'round1_blind_analysis', agentId: 'analyst-alpha', family: 'anthropic', stance: 'support', premise: 'Duplicate.', receiptIds: ['ev-pass'], at: 1_250 }),
    inference: makeInference('analyst-alpha', 'anthropic', 0.50, 1_250),
  }, secret)
  assert.equal(dupStep.state.usage.usd, state.usage.usd, 'Duplicate claim must not double-charge budget')
  assert.equal(dupStep.commands.length, 0, 'Duplicate claim must not trigger barrier')

  step = applyAndLog({
    type: 'claim_submitted',
    at: 1_300,
    claim: makeClaim({ id: 'c-b', phaseId: 'round1_blind_analysis', agentId: 'analyst-beta', family: 'openai', stance: 'support', premise: 'Metrics appear consistent.', receiptIds: ['ev-pass'], at: 1_300 }),
    inference: makeInference('analyst-beta', 'openai', 0.03, 1_300),
    reservationId: roleDispatches[1].reservation.id,
  })
  assert.ok(step.auditEvents.some(e => e.type === 'barrier_revealed'))
  assert.equal(step.commands.length, 1)
  assert.equal(step.commands[0].type, 'dispatch_role')

  const repro = makeReceipt('ev-repro', 'reproducer', false, undefined, 1_400)
  applyAndLog({ type: 'evidence_recorded', at: 1_400, receipt: repro })
  const falsifierResId = step.commands[0].type === 'dispatch_role' ? step.commands[0].reservation.id : undefined
  step = applyAndLog({
    type: 'claim_submitted',
    at: 1_500,
    claim: makeClaim({ id: 'c-f', phaseId: 'round2_falsification', agentId: 'falsifier-gamma', family: 'google', stance: 'refute', premise: 'Train/test split leaks 18% of IDs.', receiptIds: ['ev-repro'], reproducerId: 'ev-repro', at: 1_500 }),
    inference: makeInference('falsifier-gamma', 'google', 0.04, 1_500),
    reservationId: falsifierResId,
  })
  assert.equal(state.status, 'awaiting_docket')
  assert.equal(state.dissentDossiers.length, 1)
  assert.equal(state.dockets.length, 1)
  assert.ok(step.auditEvents.some(e => e.type === 'minority_veto_triggered'))
  assert.ok(step.auditEvents.some(e => e.type === 'docket_opened'))

  step = applyAndLog({
    type: 'docket_resolved',
    at: 1_600,
    docketId: state.dockets[0].id,
    ruling: 'uphold_minority',
    rationale: 'Reproducer confirmed train/test ID overlap; reject release.',
  })
  assert.equal(state.status, 'rejected')
  assert.equal(state.precedents.length, 1)
  assert.equal(state.dissentDossiers[0].status, 'resolved_minority_won')
  assert.ok(state.certificate)
  assert.equal(verifyCertificateSignature(state.certificate, secret), true)
  assert.equal(verifyCertificateSignature(state.certificate, 'wrong-secret'), false)

  // Project derived audit stream into Observation — must produce complete deliverable and timeline
  const entries = ledger.readRun(state.runId)
  assert.equal(verifyLedgerChain(entries).valid, true)
  const obs = eventsToObservation(entries, spec, { runId: state.runId })
  assert.ok(obs.deliverable, 'Derived certificate_issued must populate Observation.deliverable')
  assert.ok(obs.messages.some(m => m.author === 'Quarantine Curtain'))
  assert.ok(obs.messages.some(m => m.author === 'Minority Lifeline'))
})

test('Overruled minority veto resolves cleanly to verified, and mid-phase oracle docket waits for siblings', () => {
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: false })
  const secret = 'override-secret'

  // Scenario A: Mid-Round-1 oracle integrity alert -> sibling arrives while paused -> override_continue -> advances cleanly
  let s = createInitialOrgState({ runId: 'run-oracle-pause', orgId: spec.id, spec, orgSpecHash, objective: 'Check', artifactRef: 'repo://x', versionPins: { a: '1' }, startedAt: 100 })
  let r = reduceOrg(s, { type: 'run_started', at: 100, objective: 'Check', artifactRef: 'repo://x', versionPins: { a: '1' } }, secret)
  s = r.state
  const [d0, d1] = r.commands.filter(c => c.type === 'dispatch_role')

  const badRec = makeReceipt('ev-tamper', 'test_junit', true, 'test_harness_modified', 150)
  r = reduceOrg(s, { type: 'evidence_recorded', at: 150, receipt: badRec }, secret)
  s = r.state
  assert.equal(s.status, 'awaiting_docket')
  const oracleDocketId = s.dockets[0].id

  // First analyst submits while awaiting_docket -> reservation settled, does NOT advance phase
  const okRec = makeReceipt('ev-ok', 'data_check', true, undefined, 160)
  s = reduceOrg(s, { type: 'evidence_recorded', at: 160, receipt: okRec }, secret).state
  r = reduceOrg(s, {
    type: 'claim_submitted',
    at: 170,
    claim: makeClaim({ id: 'ca', phaseId: 'round1_blind_analysis', agentId: 'analyst-alpha', family: 'anthropic', stance: 'support', premise: 'Looks valid.', receiptIds: ['ev-ok'], at: 170 }),
    inference: makeInference('analyst-alpha', 'anthropic', 0.02, 170),
    reservationId: d0.reservation.id,
  }, secret)
  s = r.state
  assert.equal(s.status, 'awaiting_docket')
  assert.equal(r.commands.length, 0)

  // Executive overrides oracle docket while analyst-beta is STILL in flight -> must stay in phase 0!
  r = reduceOrg(s, { type: 'docket_resolved', at: 180, docketId: oracleDocketId, ruling: 'override_continue', rationale: 'Benign formatter diff in test helper.' }, secret)
  s = r.state
  assert.equal(s.status, 'running')
  assert.equal(s.currentPhaseIndex, 0, 'Must NOT skip Round 1 while analyst-beta is still in flight')
  assert.equal(r.commands.length, 0)

  // Now analyst-beta finishes -> barrier completes -> dispatches Round 2 falsifier!
  r = reduceOrg(s, {
    type: 'claim_submitted',
    at: 190,
    claim: makeClaim({ id: 'cb', phaseId: 'round1_blind_analysis', agentId: 'analyst-beta', family: 'openai', stance: 'support', premise: 'Confirmed.', receiptIds: ['ev-ok'], at: 190 }),
    inference: makeInference('analyst-beta', 'openai', 0.02, 190),
    reservationId: d1.reservation.id,
  }, secret)
  s = r.state
  assert.equal(s.currentPhaseIndex, 1)
  const falsifierCmd = r.commands.find(c => c.type === 'dispatch_role')
  assert.ok(falsifierCmd && falsifierCmd.type === 'dispatch_role')

  // Scenario B: Falsifier triggers minority veto -> human rules uphold_majority -> Round 3 synthesizes -> verdict is VERIFIED (not escalated_dissent!)
  const repro = makeReceipt('ev-repro-2', 'reproducer', false, undefined, 200)
  s = reduceOrg(s, { type: 'evidence_recorded', at: 200, receipt: repro }, secret).state
  r = reduceOrg(s, {
    type: 'claim_submitted',
    at: 210,
    claim: makeClaim({ id: 'cf', phaseId: 'round2_falsification', agentId: 'falsifier-gamma', family: 'google', stance: 'refute', premise: 'Possible edge case.', receiptIds: ['ev-repro-2'], reproducerId: 'ev-repro-2', at: 210 }),
    inference: makeInference('falsifier-gamma', 'google', 0.02, 210),
    reservationId: falsifierCmd.reservation.id,
  }, secret)
  s = r.state
  assert.equal(s.status, 'awaiting_docket')
  const vetoDocket = s.dockets.find(d => d.status === 'open')!
  r = reduceOrg(s, { type: 'docket_resolved', at: 220, docketId: vetoDocket.id, ruling: 'uphold_majority', rationale: 'Out of scope input.' }, secret)
  s = r.state
  assert.equal(s.currentPhaseIndex, 2)
  const adjCmd = r.commands.find(c => c.type === 'dispatch_role')
  assert.ok(adjCmd && adjCmd.type === 'dispatch_role')

  r = reduceOrg(s, {
    type: 'claim_submitted',
    at: 230,
    claim: makeClaim({ id: 'cadj', phaseId: 'round3_adjudication', agentId: 'adjudicator-delta', family: 'open-weight', stance: 'support', premise: 'Synthesis complete.', receiptIds: ['ev-ok'], at: 230 }),
    inference: makeInference('adjudicator-delta', 'open-weight', 0.02, 230),
    reservationId: adjCmd.reservation.id,
  }, secret)
  assert.equal(r.state.status, 'verified', 'Overruled minority veto must allow final verdict to become verified')
  assert.ok(r.state.crystals.length >= 1, 'Verified run with passing receipts must mint deduplicated Knowledge Crystals')
})

test('Degraded quorum (annotate vs fail_closed), TOCTOU via receipt versionPin drift, and shadow re-signing', () => {
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: false })
  const secret = 'test-secret'

  // 1. Degraded quorum with annotate_and_continue preserves surviving sibling
  let s1 = createInitialOrgState({ runId: 'run-deg', orgId: spec.id, spec, orgSpecHash, objective: 'Check', artifactRef: 'repo://x', versionPins: { 'repo://x': 'pin-1' }, startedAt: 100 })
  let r1 = reduceOrg(s1, { type: 'run_started', at: 100, objective: 'Check', artifactRef: 'repo://x', versionPins: { 'repo://x': 'pin-1' } }, secret)
  s1 = r1.state
  const [d0, d1] = r1.commands.filter(c => c.type === 'dispatch_role')

  r1 = reduceOrg(s1, { type: 'role_failed', at: 200, phaseId: 'round1_blind_analysis', roleId: 'analyst-alpha', error: 'HTTP 429', reservationId: d0.reservation.id, costUsd: 0.005 }, secret)
  s1 = r1.state
  assert.equal(s1.status, 'running')

  // 2. Automatic TOCTOU abort when evidence receipt reports drifted versionPin for pinned artifactRef
  const driftedRec = makeReceipt('ev-drift', 'data_check', true, undefined, 250, 'repo://x', 'pin-2-mutated')
  const toctou = reduceOrg(s1, { type: 'evidence_recorded', at: 250, receipt: driftedRec }, secret)
  assert.equal(toctou.state.status, 'aborted_toctou')
  assert.equal(toctou.state.certificate?.verdict, 'aborted_toctou')
  assert.ok(toctou.auditEvents.some(e => e.type === 'artifact_mutated'))

  // 3. Shadow completion after terminal certificate cleanly re-signs certificate
  const shadowRes = reduceOrg(toctou.state, {
    type: 'shadow_completed',
    at: 300,
    comparison: {
      strategy: 'single_extended',
      modelFamily: 'anthropic',
      modelSnapshot: 'claude-test',
      verdict: 'verified',
      outputSummary: 'Single model approved.',
      costUsd: 0.02,
      totalTokens: 1000,
      latencyMs: 500,
      defectsFound: 0,
      collectiveDefectsFound: 1,
      deltaCostUsd: -0.01,
      deltaDefects: 1,
      completedAt: 300,
    },
  }, secret)
  assert.ok(shadowRes.state.certificate?.shadowComparison)
  assert.equal(verifyCertificateSignature(shadowRes.state.certificate!, secret), true)

  // 4. fail_closed rejects when a role fails and remaining distinct families < minDistinctFamilies
  const strictCharter = defineOrg({
    ...spec,
    adjudication: { ...spec.adjudication, degradedQuorumPolicy: 'fail_closed', minDistinctFamilies: 2 },
  })
  let sf = createInitialOrgState({ runId: 'run-fail-closed', orgId: strictCharter.spec.id, spec: strictCharter.spec, orgSpecHash: strictCharter.orgSpecHash, objective: 'Strict', artifactRef: 'repo://s', versionPins: { s: '1' }, startedAt: 100 })
  let rf = reduceOrg(sf, { type: 'run_started', at: 100, objective: 'Strict', artifactRef: 'repo://s', versionPins: { s: '1' } }, secret)
  sf = rf.state
  const [f0, f1] = rf.commands.filter(c => c.type === 'dispatch_role')
  sf = reduceOrg(sf, { type: 'role_failed', at: 110, phaseId: 'round1_blind_analysis', roleId: 'analyst-alpha', error: 'Down', reservationId: f0.reservation.id }, secret).state
  rf = reduceOrg(sf, {
    type: 'claim_submitted',
    at: 120,
    claim: makeClaim({ id: 'c-only', phaseId: 'round1_blind_analysis', agentId: 'analyst-beta', family: 'openai', stance: 'support', premise: 'Solo pass.', at: 120 }),
    inference: makeInference('analyst-beta', 'openai', 0.01, 120),
    reservationId: f1.reservation.id,
  }, secret)
  assert.equal(rf.state.status, 'rejected', 'fail_closed must reject when distinct completed families fall below minDistinctFamilies')
})

test('Knowledge Crystals enforce write-gate, deduplication, and dual invalidation inside reducer', () => {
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
    scopeRef: './src/auth/token.ts',
    claimPredicate: 'Refresh token rotates atomically under concurrent requests',
    pinnedArtifactHashes: { 'src/auth/token.ts': 'sha-v1' },
    evidenceReceiptIds: ['ev-1'],
    at: 1000,
  })
  const c1Dup = mintCrystal({
    orgId: 'org-1',
    sourceRunId: 'run-2',
    scopeRef: 'src/auth/token.ts',
    claimPredicate: 'Refresh token rotates atomically under concurrent requests',
    pinnedArtifactHashes: { 'src/auth/token.ts': 'sha-v1' },
    evidenceReceiptIds: ['ev-9'],
    at: 9000,
  })
  assert.equal(c1.id, c1Dup.id, 'Crystal ID must be deterministic across runs for identical scope+predicate')

  const c2 = mintCrystal({
    orgId: 'org-1',
    sourceRunId: 'run-1',
    scopeRef: 'paper/electrolyte-stability',
    claimPredicate: 'Cathode interface remains stable above 4.5V',
    pinnedArtifactHashes: { 'paper-a.pdf': 'pdf-sha-immutable' },
    evidenceReceiptIds: ['ev-2'],
    at: 1000,
  })

  // Path 1: Bit-level mutation cracks c1 inside run_started
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: false })
  const s = createInitialOrgState({
    runId: 'run-crys',
    orgId: spec.id,
    spec,
    orgSpecHash,
    objective: 'Re-verify',
    artifactRef: 'repo://auth',
    versionPins: { 'src/auth/token.ts': 'sha-v2', 'paper-a.pdf': 'pdf-sha-immutable' },
    crystals: [c1, c2],
    startedAt: 2000,
  })
  const started = reduceOrg(s, { type: 'run_started', at: 2000, objective: 'Re-verify', artifactRef: 'repo://auth', versionPins: { 'src/auth/token.ts': 'sha-v2', 'paper-a.pdf': 'pdf-sha-immutable' } }, 'sec')
  assert.equal(started.state.crystals[0].status, 'amber_cracked')
  assert.equal(started.state.crystals[1].status, 'valid')
  assert.ok(started.commands.some(c => c.type === 'persist_crystals'))
  assert.ok(started.auditEvents.some(e => e.type === 'crystal_cracked' && e.crystalId === c1.id))

  // Path 2: Epistemic contradiction cracks c2 even though paper-a.pdf hash never mutated
  const retractReceipt = makeReceipt('ev-retract', 'doc_capture', true, undefined, 3000)
  const retractClaim = makeClaim({
    id: 'c-retract',
    phaseId: 'round2',
    agentId: 'falsifier-gamma',
    family: 'google',
    stance: 'refute',
    scopeRef: 'paper/electrolyte-stability#table-2',
    premise: 'Follow-up study shows rapid degradation above 4.3V.',
    receiptIds: ['ev-retract'],
    at: 3000,
  })
  const epi = evaluateEpistemicContradictions(started.state.crystals, retractClaim, [retractReceipt], 3000)
  assert.deepEqual(epi.crackedIds, [c2.id])
  assert.equal(epi.crystals[1].status, 'amber_cracked')
  assert.ok(epi.crystals[1].contradictedByIds.includes('ev-retract'))

  // Full-snapshot deletion cracks missing pinned artifacts
  const delCheck = evaluateArtifactMutations([c2], {}, 4000, { fullSnapshot: true })
  assert.deepEqual(delCheck.crackedIds, [c2.id])
})

test('Hash-chained ledger is O(1) transactional, catches runId tampering, tolerates partial trailing JSONL, and exports OTel', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-ledger-'))
  try {
    const sqlitePath = join(dir, 'ledger.sqlite')
    const jsonlPath = join(dir, 'events.jsonl')
    const ledger = new HashChainedLedger({ sqlitePath, jsonlPath })
    const { spec } = createLivingResearchInstituteCharter()

    const e1: OrgEvent = { type: 'run_started', at: 10_000.7, objective: 'Verify scaling', artifactRef: 'repo://a', versionPins: { a: '1' } }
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

    // Append truncated trailing crash line to JSONL and ensure tolerateTrailingPartial recovers cleanly
    appendFileSync(jsonlPath, '{"seq":4,"runId":"run-1","broken', 'utf8')
    assert.throws(() => HashChainedLedger.readJsonl(jsonlPath, 'run-1'))
    const recovered = HashChainedLedger.readJsonl(jsonlPath, 'run-1', { tolerateTrailingPartial: true })
    assert.equal(recovered.length, 3)
    assert.equal(verifyLedgerChain(recovered).valid, true)

    // Detect single-field tampering & runId mismatch
    const tampered = structuredClone(entries)
    if (tampered[2].event.type === 'claim_submitted') {
      tampered[2].event.inference.costUsd = 0.0
    }
    const verifyTampered = verifyLedgerChain(tampered)
    assert.equal(verifyTampered.valid, false)
    assert.equal(verifyTampered.brokenAtSeq, 3)

    const mismatchedRun = structuredClone(entries)
    mismatchedRun[1].runId = 'run-2'
    assert.equal(verifyLedgerChain(mismatchedRun).valid, false)

    // OTel GenAI export handles fractional ms safely
    const otel = exportOtelGenAi(entries)
    assert.equal(otel.length, 3)
    assert.equal(otel[0].timestampUnixNano, '10000000000')
    assert.equal(otel[2].attributes['gen_ai.system'], 'anthropic')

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

test('1,000-trace deterministic simulation fuzzer strictly enforces budget cap, zero leaked reservations, isolation, signature, and chain invariants', () => {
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
      for (const derived of res.auditEvents) ledger.append(runId, derived)
      // Strict Invariant 1: committed usage + active reservations NEVER exceed spec.budget.maxUsd
      const reservedUsd = Object.values(state.reservations).reduce((s, r) => s + r.reservedUsd, 0)
      assert.ok(reservedUsd >= 0)
      assert.ok(state.usage.usd >= 0)
      assert.ok(
        state.usage.usd + reservedUsd <= spec.budget.maxUsd + 1e-9,
        `Budget exceeded in trace ${trace}: used=${state.usage.usd}, reserved=${reservedUsd}, max=${spec.budget.maxUsd}`,
      )
      return res.commands
    }

    let commands = apply({ type: 'run_started', at: 1_000, objective: state.objective, artifactRef: state.artifactRef, versionPins: state.versionPins })
    let t = 1_100
    let guard = 0

    while (commands.length > 0 && guard++ < 12) {
      const nextCommands: typeof commands = []
      for (const cmd of commands) {
        if (cmd.type === 'dispatch_role') {
          if (cmd.phaseId === 'round1_blind_analysis') {
            assert.equal(cmd.visibleClaims.length, 0)
          }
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
          assert.equal(verifyCertificateSignature(cmd.certificate, secret), true)
        }
      }
      commands = nextCommands
    }

    // Strict terminal invariant: zero dangling reservations once run finishes
    assert.equal(Object.keys(state.reservations).length, 0, 'Terminal state must release all reservations')
    assert.equal(verifyLedgerChain(ledger.readRun(runId)).valid, true)
  }

  // Budget guards reject NaN / negative estimates & enforce maxRounds
  const badNan = reserveBudget({
    limits: spec.budget,
    usage: { usd: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, activeFlops: 0, wallClockMs: 0, toolCalls: 0, rounds: 1 },
    reservations: {},
    id: 'bad',
    roleId: 'a',
    phaseId: 'p1',
    estimateUsd: Number.NaN,
    estimateTokens: 1000,
    at: 100,
    elapsedWallClockMs: 100,
  })
  assert.equal(badNan.ok, false)

  const overRounds = reserveBudget({
    limits: { ...spec.budget, maxRounds: 2 },
    usage: { usd: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, activeFlops: 0, wallClockMs: 0, toolCalls: 0, rounds: 3 },
    reservations: {},
    id: 'over-r',
    roleId: 'a',
    phaseId: 'p1',
    estimateUsd: 0.01,
    estimateTokens: 100,
    at: 100,
    elapsedWallClockMs: 100,
  })
  assert.equal(overRounds.ok, false)

  const res1 = reserveBudget({
    limits: spec.budget,
    usage: { usd: 0.45, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, activeFlops: 0, wallClockMs: 0, toolCalls: 0, rounds: 1 },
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
      usage: { usd: 0.45, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, activeFlops: 0, wallClockMs: 0, toolCalls: 0, rounds: 1 },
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
    const settled = settleBudget({ usage: { usd: 0.45, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, activeFlops: 0, wallClockMs: 0, toolCalls: 0, rounds: 1 }, reservations: res1.reservations, reservationId: 'r1', actualUsd: 0.01, inputTokens: 200, outputTokens: 100, wallClockMs: 150 })
    assert.equal(Object.keys(settled.reservations).length, 0)
    assert.equal(settled.usage.usd, 0.46)
  }
})
