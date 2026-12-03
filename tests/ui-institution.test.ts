import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createInitialOrgState,
  createLivingResearchInstituteCharter,
  mintCrystal,
  reduceOrg,
  sha256Hex,
} from '../src/kernel/index.js'
import type { EvidenceReceipt, InferenceReceipt, InternalClaimRecord } from '../src/kernel/index.js'
import { CharterStudio } from '../src/ui/institution/CharterStudio.js'
import { CrystalVault } from '../src/ui/institution/CrystalVault.js'
import { DeltaOrgHud } from '../src/ui/institution/DeltaOrgHud.js'
import { GovernanceConsole } from '../src/ui/institution/GovernanceConsole.js'
import { ProvenanceDag } from '../src/ui/institution/ProvenanceDag.js'
import {
  activeMinorityLifelines,
  deriveCrystalVaultStats,
  deriveDecorrelationSummary,
  deriveQuarantineStatus,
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

test('Stage 5 UI view-models and React SSR render all 6 Collective Intelligence Observatory instruments cleanly', () => {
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
  assert.match(hudHtml, /anthropic/)
  assert.match(hudHtml, /google/)

  const provHtml = renderToStaticMarkup(createElement(ProvenanceDag, { state }))
  assert.match(provHtml, /Raw ↔ Peer X-Ray/)
  assert.match(provHtml, /Identity Scrubbed/)
  assert.match(provHtml, /ev-repro/)

  const vaultHtml = renderToStaticMarkup(createElement(CrystalVault, {
    orgs: [{ id: spec.id, spec, orgSpecHash, createdAt: 1000, updatedAt: 1000 }],
    crystals: [crackedCrystal],
    onInvalidate: async () => undefined,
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

  const studioHtml = renderToStaticMarkup(createElement(CharterStudio, {
    orgs: [{ id: spec.id, spec, orgSpecHash, createdAt: 1000, updatedAt: 1000 }],
    selectedOrgId: spec.id,
    onSelectOrg: () => undefined,
    onCreateOrg: async () => undefined,
    onUpdateBudget: async () => undefined,
    onStartRun: async () => undefined,
    busy: false,
  }))
  assert.match(studioHtml, /Living Research Institute/)
  assert.match(studioHtml, /Launch Chartered Run/)
})
