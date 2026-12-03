import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createInitialOrgState,
  createLivingResearchInstituteCharter,
  HashChainedLedger,
  mintCrystal,
  reduceOrg,
  sha256Hex,
} from '../src/kernel/index.js'
import type { EvidenceReceipt, InferenceReceipt, InternalClaimRecord, LedgerEntry } from '../src/kernel/index.js'
import { orgBridgeCommandSchema } from '../src/shared/org-protocol.js'
import { CharterStudio } from '../src/ui/institution/CharterStudio.js'
import { CrystalVault } from '../src/ui/institution/CrystalVault.js'
import { DeltaOrgHud } from '../src/ui/institution/DeltaOrgHud.js'
import { GovernanceConsole } from '../src/ui/institution/GovernanceConsole.js'
import { InstitutionalTopologyStage } from '../src/ui/institution/InstitutionalTopologyStage.js'
import { InstitutionObservatory } from '../src/ui/institution/InstitutionObservatory.js'
import { ProvenanceDag } from '../src/ui/institution/ProvenanceDag.js'
import { SuiteWorkbench } from '../src/ui/institution/SuiteWorkbench.js'
import { buildTopologySnapshot } from '../src/ui/institution/topology-model.js'
import {
  activeMinorityLifelines,
  deriveCrystalVaultStats,
  deriveDecorrelationSummary,
  deriveQuarantineStatus,
  EMPTY_ORG_SNAPSHOT,
  formatForkPointLabel,
  getForkableEntries,
  pairClaimsWithDisclosedViews,
} from '../src/ui/institution/view-models.js'

function makeInf(agentId: string, family: InferenceReceipt['modelFamily'], at: number): InferenceReceipt {
  return {
    requestId: 'req-' + agentId,
    agentId,
    modelFamily: family,
    modelSnapshot: family + '-v1',
    inputTokens: 500,
    outputTokens: 150,
    reasoningTokens: 0,
    cachedTokens: 0,
    estimatedFlops: 1e11,
    costUsd: 0.01,
    latencyMs: 50,
    promptHash: sha256Hex('p-' + agentId),
    outputHash: sha256Hex('o-' + agentId),
    at,
  }
}

function makeClaim(id: string, phaseId: string, agentId: string, family: InternalClaimRecord['modelFamily'], stance: InternalClaimRecord['stance'], premise: string, receiptIds: string[]): InternalClaimRecord {
  return {
    claimId: id,
    phaseId,
    round: 1,
    authorAgentId: agentId,
    modelFamily: family,
    claimClass: 'finding',
    scopeRef: 'eval/split.py',
    stance,
    neutralPremise: premise,
    structuredFields: { severity: 'high' },
    evidenceReceiptIds: receiptIds,
    reproducerReceiptId: stance === 'refute' ? receiptIds[0] : undefined,
    rawTextHash: sha256Hex(premise),
    inferenceReceiptId: 'req-' + agentId,
    submittedAt: 1000,
  }
}

test('Stage 5 UI view-models and React SSR render all Collective Intelligence Observatory instruments cleanly', () => {
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: true })
  const secret = 'ui-test-secret'
  let state = createInitialOrgState({
    runId: 'run-ui-1',
    orgId: spec.id,
    spec,
    orgSpecHash,
    objective: 'Verify evaluation split integrity',
    artifactRef: 'repo://eval',
    versionPins: { 'repo://eval': 'sha-v1' },
    startedAt: 1_000,
  })

  // Queued state -> not active, awaits start
  const queuedQ = deriveQuarantineStatus(state)
  assert.equal(queuedQ.active, false)
  assert.match(queuedQ.label, /Awaiting run start/)

  // 0-claim decorrelation must be 0.00
  assert.equal(deriveDecorrelationSummary(state).effectiveIndependentVotes, 0)

  // Round 1 active -> Quarantine Curtain MUST be active!
  let step = reduceOrg(state, { type: 'run_started', at: 1_000, objective: state.objective, artifactRef: state.artifactRef, versionPins: state.versionPins }, secret)
  state = step.state
  assert.equal(deriveQuarantineStatus(state).active, true)

  const passRec: EvidenceReceipt = {
    id: 'ev-pass', kind: 'data_check', artifactRef: 'repo://eval', versionPin: 'sha-v1',
    commandOrUri: 'pytest -q', exitCode: 0, passed: true, structuredSummary: { ok: true },
    rawOutputHash: sha256Hex('pass'), executedInSandbox: true, capturedAt: 1_100,
  }
  const failRec: EvidenceReceipt = {
    id: 'ev-repro', kind: 'reproducer', artifactRef: 'repo://eval', versionPin: 'sha-v1',
    commandOrUri: 'python3 repro.py', exitCode: 1, passed: false, structuredSummary: { overlap: 18 },
    rawOutputHash: sha256Hex('fail'), executedInSandbox: true, capturedAt: 1_200,
  }
  state = reduceOrg(state, { type: 'evidence_recorded', at: 1_100, receipt: passRec }, secret).state
  state = reduceOrg(state, { type: 'evidence_recorded', at: 1_200, receipt: failRec }, secret).state

  const [d0, d1] = step.commands.filter(c => c.type === 'dispatch_role')
  state = reduceOrg(state, { type: 'claim_submitted', at: 1_300, claim: makeClaim('c1', 'round1_blind_analysis', 'analyst-alpha', 'anthropic', 'support', 'Claude verified metrics.', ['ev-pass']), inference: makeInf('analyst-alpha', 'anthropic', 1_300), reservationId: d0.reservation.id }, secret).state
  step = reduceOrg(state, { type: 'claim_submitted', at: 1_400, claim: makeClaim('c2', 'round1_blind_analysis', 'analyst-beta', 'openai', 'support', 'Metrics match table.', ['ev-pass']), inference: makeInf('analyst-beta', 'openai', 1_400), reservationId: d1.reservation.id }, secret)
  state = step.state

  // Round 2 revealed -> Quarantine Curtain revealed!
  assert.equal(deriveQuarantineStatus(state).active, false)

  const falsifierCmd = step.commands.find(c => c.type === 'dispatch_role')!
  state = reduceOrg(state, {
    type: 'claim_submitted',
    at: 1_500,
    claim: makeClaim('c3', 'round2_falsification', 'falsifier-gamma', 'google', 'refute', 'Reproducer confirms 18% leakage.', ['ev-repro']),
    inference: makeInf('falsifier-gamma', 'google', 1_500),
    reservationId: falsifierCmd.type === 'dispatch_role' ? falsifierCmd.reservation.id : undefined,
  }, secret).state

  // Verify view-models
  const dec = deriveDecorrelationSummary(state)
  assert.equal(dec.distinctFamilies.length, 3)
  assert.ok(dec.effectiveIndependentVotes > 2.0)
  assert.equal(activeMinorityLifelines(state).length, 1)

  const xray = pairClaimsWithDisclosedViews(state)
  assert.equal(xray.length, 3)
  assert.ok(xray[0].disclosed && !xray[0].disclosed.neutralPremise.toLowerCase().includes('claude'))

  const crystal = mintCrystal({
    orgId: spec.id,
    sourceRunId: 'run-ui-0',
    scopeRef: 'eval/split.py',
    claimPredicate: 'Split is disjoint.',
    pinnedArtifactHashes: { 'repo://eval': 'sha-v0' },
    evidenceReceiptIds: ['ev-pass'],
    at: 500,
  })
  const crackedCrystal = { ...crystal, status: 'amber_cracked' as const, invalidationReason: 'Source Mutated: repo://eval' }
  const vaultStats = deriveCrystalVaultStats([crystal, crackedCrystal])
  assert.equal(vaultStats.valid, 1)
  assert.equal(vaultStats.amberCracked, 1)

  // Real React SSR rendering checks for every Suite UI component
  const hudHtml = renderToStaticMarkup(createElement(DeltaOrgHud, { state }))
  assert.match(hudHtml, /Decorrelation Prism \(n_eff\)/)
  assert.match(hudHtml, /aria-label="Compute budget usage"/)
  assert.match(hudHtml, /anthropic/)
  assert.match(hudHtml, /google/)

  // Canceled run without shadow shows "Not completed" instead of "Racing…"
  const canceledState = { ...state, status: 'canceled' as const, shadowComparison: undefined }
  const canceledHudHtml = renderToStaticMarkup(createElement(DeltaOrgHud, { state: canceledState }))
  assert.match(canceledHudHtml, /Not completed/)
  assert.doesNotMatch(canceledHudHtml, /Racing…/)
  assert.match(deriveQuarantineStatus(canceledState).label, /Run terminated/)

  const provHtml = renderToStaticMarkup(createElement(ProvenanceDag, { state }))
  assert.match(provHtml, /Raw ↔ Peer X-Ray/)
  assert.match(provHtml, /Identity Scrubbed/)
  assert.match(provHtml, /ev-repro/)

  // Tampered ledger with valid HMAC must render CRIMSON Integrity Warning badge
  const certState = {
    ...state,
    certificate: {
      runId: state.runId,
      orgId: state.orgId,
      orgSpecHash,
      verdict: 'verified' as const,
      summary: 'Verified',
      artifactRef: state.artifactRef,
      versionPins: state.versionPins,
      claimIds: ['c1'],
      evidenceReceiptIds: ['ev-pass'],
      distinctModelFamilies: ['anthropic' as const],
      effectiveIndependentVotes: 1,
      unresolvedMinorityReports: [],
      totalUsage: state.usage,
      issuedAt: 2000,
      expiresAt: 100_000,
      signingKeyId: 'key-1',
      signature: 'deadbeef'.repeat(8),
    },
  }
  const tamperedProvHtml = renderToStaticMarkup(createElement(ProvenanceDag, {
    state: certState,
    certificateCheck: {
      certificate: certState.certificate,
      signatureValid: true,
      ledgerValid: false,
      ledgerEntryCount: 5,
    },
  }))
  assert.match(tamperedProvHtml, /cie-badge crimson[^>]*>Integrity Warning/)

  const vaultHtml = renderToStaticMarkup(createElement(CrystalVault, {
    orgs: [{ id: spec.id, spec, orgSpecHash, createdAt: 1000, updatedAt: 1000 }],
    crystals: [crackedCrystal],
    onInvalidate: async () => ({ affectedIds: [] }),
    busy: false,
  }))
  assert.match(vaultHtml, /AMBER CRACKED/)
  assert.match(vaultHtml, /Source Mutated/)

  const govHtml = renderToStaticMarkup(createElement(GovernanceConsole, {
    openDockets: state.dockets.map(d => ({ ...d, orgId: spec.id, orgName: spec.name })),
    precedents: [],
    activeRunDetail: { state, entries: [], ledgerValid: true, executionMode: 'simulated_demo' },
    onResolveDocket: async () => undefined,
    onInjectChaos: async () => undefined,
    onForkRun: async () => undefined,
    busy: false,
  }))
  assert.match(govHtml, /Executive Adjudication Docket/)
  assert.match(govHtml, /Uphold Minority/)
  assert.match(govHtml, /Live Chaos Drill Harness/)

  // Oracle tamper docket renders "Reject Artifact" instead of "Uphold Minority"
  const oracleDocketGovHtml = renderToStaticMarkup(createElement(GovernanceConsole, {
    openDockets: [{
      id: 'docket-oracle-1',
      runId: state.runId,
      createdAt: 1500,
      reason: 'oracle_integrity_alert',
      summary: 'Test harness mutated during execution',
      evidenceReceiptIds: ['ev-repro'],
      status: 'open',
      orgId: spec.id,
      orgName: spec.name,
    }],
    precedents: [],
    onResolveDocket: async () => undefined,
    onInjectChaos: async () => undefined,
    onForkRun: async () => undefined,
    busy: false,
  }))
  assert.match(oracleDocketGovHtml, /Reject Artifact/)
  assert.doesNotMatch(oracleDocketGovHtml, /Uphold Minority/)

  const studioHtml = renderToStaticMarkup(createElement(CharterStudio, {
    orgs: [{ id: spec.id, spec, orgSpecHash, createdAt: 1000, updatedAt: 1000 }],
    selectedOrgId: spec.id,
    onSelectOrg: () => undefined,
    onCreateOrg: async () => true,
    onUpdateBudget: async () => undefined,
    onStartRun: async () => undefined,
    busy: false,
  }))
  assert.match(studioHtml, /Living Research Institute/)
  assert.match(studioHtml, /Launch Chartered Run/)

  // InstitutionObservatory SSR with Retina Vector Topology Stage + WAI-ARIA tablist/tab/tabpanel
  const obsHtml = renderToStaticMarkup(createElement(InstitutionObservatory, {
    detail: { state, entries: [], ledgerValid: true, executionMode: 'simulated_demo' },
    snapshot: { ...EMPTY_ORG_SNAPSHOT, openDockets: state.dockets.map(d => ({ ...d, orgId: spec.id, orgName: spec.name })) },
    onResolveDocket: async () => undefined,
    onCancelRun: async () => undefined,
    onInjectChaos: async () => undefined,
    onForkRun: async () => undefined,
    onExportTrace: async () => undefined,
    busy: false,
  }))
  assert.match(obsHtml, /Retina Vector Cognitive Observatory/)
  assert.match(obsHtml, /cie-stage-svg/)
  assert.match(obsHtml, /VERIFIABLE EVIDENCE RECEIPT RAIL/)
  assert.match(obsHtml, /role="tablist"/)
  assert.match(obsHtml, /role="tab"/)
  assert.match(obsHtml, /role="tabpanel"/)
  assert.match(obsHtml, /Minority-Truth Lifeline Active:/)

  // SuiteWorkbench SSR (verifies no CSS/Node bundler incompatibilities + Hot Backup button)
  const wbHtml = renderToStaticMarkup(createElement(SuiteWorkbench, {}))
  assert.match(wbHtml, /<h2[^>]*>Collective Intelligence Suite<\/h2>/)
  assert.match(wbHtml, /Hot Backup/)
  assert.match(wbHtml, /Running in static browser preview/)
})

test('Stage C Retina Vector Topology model replays Quarantine Curtain, Minority-Truth Lifeline, and Ed25519 Seal across ledger seqs', () => {
  const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: false })
  const secret = 'topo-test-secret'
  const ledger = new HashChainedLedger()
  try {
    let state = createInitialOrgState({
      runId: 'run-topo-1',
      orgId: spec.id,
      spec,
      orgSpecHash,
      objective: 'Replay vector topology',
      artifactRef: 'repo://eval',
      versionPins: { 'repo://eval': 'sha-v1' },
      startedAt: 1_000,
    })
    const apply = (ev: Parameters<typeof reduceOrg>[1]) => {
      ledger.append(state.runId, ev)
      const step = reduceOrg(state, ev, secret)
      for (const audit of step.auditEvents) ledger.append(state.runId, audit)
      state = step.state
      return step
    }

    const start = apply({ type: 'run_started', at: 1_000, objective: state.objective, artifactRef: state.artifactRef, versionPins: state.versionPins })
    const startSeq = ledger.readRun(state.runId).at(-1)!.seq
    apply({
      type: 'evidence_recorded',
      at: 1_100,
      receipt: {
        id: 'ev-repro', kind: 'reproducer', artifactRef: 'repo://eval', versionPin: 'sha-v1',
        commandOrUri: 'python3 repro.py', exitCode: 1, passed: false, structuredSummary: { leak: true },
        rawOutputHash: sha256Hex('repro'), executedInSandbox: true, capturedAt: 1_100,
      },
    })
    const [d0, d1] = start.commands.filter(c => c.type === 'dispatch_role')
    apply({ type: 'claim_submitted', at: 1_200, claim: makeClaim('c1', 'round1_blind_analysis', 'analyst-alpha', 'anthropic', 'support', 'Alpha check passed.', []), inference: makeInf('analyst-alpha', 'anthropic', 1_200), reservationId: d0.reservation.id })
    const afterR1 = apply({ type: 'claim_submitted', at: 1_300, claim: makeClaim('c2', 'round1_blind_analysis', 'analyst-beta', 'openai', 'support', 'Beta check passed.', []), inference: makeInf('analyst-beta', 'openai', 1_300), reservationId: d1.reservation.id })
    const falsCmd = afterR1.commands.find(c => c.type === 'dispatch_role')!
    apply({ type: 'claim_submitted', at: 1_400, claim: makeClaim('c3', 'round2_falsification', 'falsifier-gamma', 'google', 'refute', 'Reproducer confirms leakage.', ['ev-repro']), inference: makeInf('falsifier-gamma', 'google', 1_400), reservationId: falsCmd.reservation.id })

    const entries = ledger.readRun(state.runId)
    const detail = { state, entries, ledgerValid: true, executionMode: 'simulated_demo' as const }

    // At replaySeq === 0: MUST NOT leak final claims, receipts, or certificate!
    const zeroSnap = buildTopologySnapshot(detail, 0)
    assert.equal(zeroSnap.isReplaying, true)
    assert.equal(zeroSnap.projectedStatus, 'queued')
    assert.equal(zeroSnap.receipts.length, 0)
    assert.equal(zeroSnap.lifelines.length, 0)
    assert.equal(zeroSnap.chambers[0].quarantineActive, false)

    // At startSeq: Round-1 Quarantine Curtain MUST be active!
    const earlySnap = buildTopologySnapshot(detail, startSeq)
    assert.equal(earlySnap.isReplaying, true)
    assert.equal(earlySnap.projectedStatus, 'running')
    assert.equal(earlySnap.chambers[0].quarantineActive, true)
    assert.equal(earlySnap.lifelines.length, 0)

    // At live head: Round-1 revealed, Minority-Truth Lifeline conduit + non-overlapping Docket node present!
    const headSnap = buildTopologySnapshot(detail, null)
    assert.equal(headSnap.isReplaying, false)
    assert.equal(headSnap.projectedStatus, 'awaiting_docket')
    assert.equal(headSnap.chambers[0].quarantineActive, false)
    assert.equal(headSnap.chambers[0].barrierRevealed, true)
    assert.equal(headSnap.lifelines.length, 1)
    assert.ok(headSnap.conduits.some(c => c.kind === 'minority_lifeline'))
    assert.ok(headSnap.docketNode && headSnap.docketNode.openCount === 1)
    assert.ok(headSnap.docketNode.y + headSnap.docketNode.h < headSnap.sealNode.y, 'docketNode must not overlap sealNode')

    // Single-agent-per-phase charter with open docket MUST ALSO have zero overlap between docketNode and sealNode!
    const singleAgentSpec = {
      ...spec,
      phases: spec.phases.map(p => ({ ...p, participants: [p.participants[0]] })),
    }
    const singleSnap = buildTopologySnapshot({ ...detail, state: { ...state, spec: singleAgentSpec } }, null)
    assert.ok(singleSnap.docketNode)
    assert.ok(singleSnap.docketNode.y + singleSnap.docketNode.h < singleSnap.sealNode.y, 'Single-agent docketNode must not overlap sealNode')

    // Tampered ledger with certificateCheck=undefined MUST render crimson warning and NEVER green SIGNATURE + CHAIN OK!
    const tamperedStageHtml = renderToStaticMarkup(createElement(InstitutionalTopologyStage, {
      detail: { ...detail, ledgerValid: false },
    }))
    assert.match(tamperedStageHtml, /cie-seal-status-pill crimson[^>]*>CHAIN TAMPERED/)
    assert.doesNotMatch(tamperedStageHtml, /SIGNATURE \+ CHAIN OK/)

    const stageHtml = renderToStaticMarkup(createElement(InstitutionalTopologyStage, { detail }))
    assert.match(stageHtml, /role="group"/)
    assert.match(stageHtml, /EXECUTIVE DOCKET OPEN/)
    assert.match(stageHtml, /Replay ledger sequence/)
    assert.match(stageHtml, /ANT/)
    assert.match(stageHtml, /OAI/)
    assert.match(stageHtml, /GGL/)
  } finally {
    ledger.close()
  }
})

test('Stage 5 fork point helpers filter pre-run_started entries and format labels accurately', () => {
  const entries: LedgerEntry[] = [
    {
      seq: 1,
      runId: 'run-1',
      at: 100,
      prevHash: 'GENESIS',
      entryHash: 'h1',
      event: { type: 'evidence_recorded', at: 100, receipt: { id: 'ev-0', kind: 'data_check', artifactRef: 'a', versionPin: 'v1', commandOrUri: 'check', passed: true, structuredSummary: {}, rawOutputHash: 'aa', executedInSandbox: true, capturedAt: 100 } },
    },
    {
      seq: 2,
      runId: 'run-1',
      at: 200,
      prevHash: 'h1',
      entryHash: 'h2',
      event: { type: 'run_started', at: 200, objective: 'obj', artifactRef: 'repo://a', versionPins: {} },
    },
    {
      seq: 3,
      runId: 'run-1',
      at: 300,
      prevHash: 'h2',
      entryHash: 'h3',
      event: { type: 'barrier_revealed', at: 300, phaseId: 'round1', round: 1, disclosedCount: 2, distinctFamilies: ['anthropic', 'openai'] },
    },
  ]

  const forkable = getForkableEntries(entries)
  assert.deepEqual(forkable.map(e => e.seq), [2, 3])
  assert.match(formatForkPointLabel(entries[0]), /seq #1 · evidence \(data_check: PASS\)/)
  assert.match(formatForkPointLabel(entries[1]), /seq #2 · run_started \(repo:\/\/a\)/)
  assert.match(formatForkPointLabel(entries[2]), /seq #3 · barrier_revealed \(round1\)/)
})

test('Stage 5 orgBridgeCommandSchema validates all 15 IPC commands and rejects malformed or reserved inputs', () => {
  const { spec } = createLivingResearchInstituteCharter()

  const validCommands = [
    { type: 'snapshot' },
    { type: 'getPublicKey' },
    { type: 'createOrg', payload: { blueprint: 'living_research_institute', id: 'org.custom-lab', enableShadow: true } },
    { type: 'updateCharter', orgId: 'org.custom-lab', payload: { spec } },
    { type: 'startRun', orgId: 'org.custom-lab', payload: { objective: 'Audit', artifactRef: 'repo://a', versionPins: { 'repo://a': 'v1' }, simulateDemo: true } },
    { type: 'getRun', runId: 'run-abc123' },
    { type: 'getObservation', runId: 'run-abc123' },
    { type: 'getCertificate', runId: 'run-abc123' },
    { type: 'getTrace', runId: 'run-abc123' },
    { type: 'backupStore', payload: {} },
    { type: 'resolveDocket', runId: 'run-abc123', docketId: 'docket-1', payload: { ruling: 'reject_artifact', rationale: 'Tampered', awaitSettled: false } },
    { type: 'cancelRun', runId: 'run-abc123', payload: { reason: 'Stopped' } },
    { type: 'injectChaos', runId: 'run-abc123', payload: { roleId: 'analyst-alpha', faultKind: 'timeout', detail: 'drill' } },
    { type: 'forkRun', runId: 'run-abc123', payload: { uptoSeq: 2, simulateDemo: true } },
    { type: 'invalidateCrystals', orgId: 'org.custom-lab', payload: { currentHashes: { 'repo://a': 'sha-new' } } },
  ]
  for (const cmd of validCommands) {
    assert.ok(orgBridgeCommandSchema.safeParse(cmd).success, `Expected valid command: ${cmd.type}`)
  }

  // Negative cases: reserved IDs (including public-key and backup), path traversal, unknown fields, bad command type
  assert.equal(orgBridgeCommandSchema.safeParse({ type: 'startRun', orgId: 'runs', payload: { objective: 'x', artifactRef: 'a' } }).success, false)
  assert.equal(orgBridgeCommandSchema.safeParse({ type: 'startRun', orgId: 'snapshot', payload: { objective: 'x', artifactRef: 'a' } }).success, false)
  assert.equal(orgBridgeCommandSchema.safeParse({ type: 'startRun', orgId: 'public-key', payload: { objective: 'x', artifactRef: 'a' } }).success, false)
  assert.equal(orgBridgeCommandSchema.safeParse({ type: 'startRun', orgId: 'backup', payload: { objective: 'x', artifactRef: 'a' } }).success, false)
  assert.equal(orgBridgeCommandSchema.safeParse({ type: 'getRun', runId: '../escape' }).success, false)
  assert.equal(orgBridgeCommandSchema.safeParse({ type: 'snapshot', extraField: true }).success, false)
  assert.equal(orgBridgeCommandSchema.safeParse({ type: 'unknownCommand' }).success, false)
})
