import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createLivingResearchInstituteCharter,
  HashChainedLedger,
  verifyCertificateSignature,
  verifyLedgerChain,
} from '../src/kernel/index.js'
import {
  ChaosFaultInjector,
  detectOracleIntegrityTampering,
  executeEvidenceCheck,
  OrgRunner,
  parseJUnitXml,
  parseSarifJson,
  ProviderInferenceGateway,
} from '../src/runtime/index.js'

async function startMockProviderServer(responder: (body: { model?: string; messages?: { role: string; content: string }[] }) => { content: string; promptTokens?: number; completionTokens?: number }) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model?: string; messages?: { role: string; content: string }[] }
    const out = responder(parsed)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      id: 'mock-' + Date.now(),
      model: parsed.model ?? 'mock-model',
      choices: [{ message: { content: out.content } }],
      usage: { prompt_tokens: out.promptTokens ?? 400, completion_tokens: out.completionTokens ?? 120 },
    }))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP port')
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }),
  }
}

test('Sandbox executor captures JUnit, SARIF, failing reproducers, and detects oracle integrity tampering', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-sandbox-'))
  try {
    // 1. Failing reproducer exit code
    const failRec = await executeEvidenceCheck({
      kind: 'reproducer',
      artifactRef: 'repo://bench',
      versionPin: 'sha-1',
      command: 'echo "leak_overlap=18%" && exit 1',
      cwd: dir,
      mode: 'local',
    })
    assert.equal(failRec.passed, false)
    assert.equal(failRec.exitCode, 1)
    assert.equal(failRec.oracleIntegrityFlag, undefined)

    // 2. Passing JUnit XML receipt
    const junitXml = '<testsuite tests="3" failures="1" errors="0" skipped="0"><testcase classname="AuthTest" name="testRotate"><failure message="race">boom</failure></testcase></testsuite>'
    const junitParsed = parseJUnitXml(junitXml)
    assert.equal(junitParsed.tests, 3)
    assert.equal(junitParsed.failures, 1)
    assert.deepEqual(junitParsed.failedCases, ['AuthTest::testRotate'])

    // 3. SARIF parser
    const sarif = parseSarifJson(JSON.stringify({
      runs: [{ results: [{ ruleId: 'SQLI-001', level: 'error' }, { ruleId: 'STYLE-002', level: 'warning' }] }],
    }))
    assert.equal(sarif.errorCount, 1)
    assert.equal(sarif.warningCount, 1)
    assert.deepEqual(sarif.ruleIds, ['SQLI-001', 'STYLE-002'])

    // 4. Oracle-integrity detector catches test file modification and assertion weakening
    assert.match(detectOracleIntegrityTampering({ changedFiles: ['src/app.ts', 'tests/auth.test.ts'] }) ?? '', /test_harness_modified/)
    assert.equal(detectOracleIntegrityTampering({ unifiedDiff: '+ it.skip("critical check", () => {})' }), 'assertion_weakening_detected')
    assert.equal(detectOracleIntegrityTampering({ changedFiles: ['src/app.ts'], unifiedDiff: '+ const ok = true' }), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('OrgRunner executes full 3-phase run + live Shadow Race over loopback HTTP, triggers Minority Veto, resolves Docket, and forks counterfactually', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-runner-'))
  const seenPrompts: { model: string; user: string }[] = []

  const mockServer = await startMockProviderServer(body => {
    const sys = body.messages?.[0]?.content ?? ''
    const user = body.messages?.[1]?.content ?? ''
    seenPrompts.push({ model: body.model ?? '', user })

    // Shadow single-model misses the defect and approves
    if (sys.includes('single-model verification baseline')) {
      return {
        content: JSON.stringify({ verdict: 'verified', defectsFound: 0, summary: 'Single model saw no issue.' }),
        promptTokens: 500,
        completionTokens: 150,
      }
    }
    // Falsifier catches the failing reproducer receipt and triggers Minority-Truth Veto
    if (sys.includes('adversarial falsifier')) {
      return {
        content: JSON.stringify({
          stance: 'refute',
          scopeRef: 'eval/split.py',
          claimClass: 'data_leakage',
          neutralPremise: 'Failing reproducer confirms 18% train/test ID leakage.',
          evidenceReceiptIds: ['ev-repro-leak'],
          reproducerReceiptId: 'ev-repro-leak',
        }),
      }
    }
    // Round-1 analysts and adjudicator support
    return {
      content: JSON.stringify({
        stance: 'support',
        scopeRef: 'eval/split.py',
        claimClass: 'reproducibility',
        neutralPremise: 'Headline metrics align with report table.',
        evidenceReceiptIds: ['ev-pass-1'],
      }),
    }
  })

  try {
    const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: true, maxUsd: 2.0 })
    const makeCompat = (id: string, model: string) => ({
      provider: { id, name: id, kind: 'compatible' as const, baseUrl: mockServer.baseUrl, model },
    })
    const gateway = new ProviderInferenceGateway({
      'anthropic-primary': makeCompat('anthropic-primary', spec.roles[0].model),
      'openai-primary': makeCompat('openai-primary', spec.roles[1].model),
      'google-primary': makeCompat('google-primary', spec.roles[2].model),
      'local-vllm': makeCompat('local-vllm', spec.roles[3].model),
    })

    const ledger = new HashChainedLedger({
      sqlitePath: join(dir, 'run.sqlite'),
      jsonlPath: join(dir, 'run.jsonl'),
    })
    const secret = 'stage2-test-secret'
    const passRec = await executeEvidenceCheck({
      kind: 'data_check',
      artifactRef: 'repo://eval',
      versionPin: 'sha-v1',
      command: 'echo "ok"',
      cwd: dir,
      mode: 'local',
    })
    const failRec = await executeEvidenceCheck({
      kind: 'reproducer',
      artifactRef: 'repo://eval',
      versionPin: 'sha-v1',
      command: 'echo "leak" && exit 1',
      cwd: dir,
      mode: 'local',
    })
    // Pin deterministic IDs for mock responder citations
    passRec.id = 'ev-pass-1'
    failRec.id = 'ev-repro-leak'

    const runner = new OrgRunner({
      runId: 'run-e2e-1',
      spec,
      orgSpecHash,
      objective: 'Verify benchmark evaluation pipeline integrity',
      artifactRef: 'repo://eval',
      versionPins: { 'repo://eval': 'sha-v1' },
      signingSecret: secret,
      gateway,
      ledger,
      initialReceipts: [passRec, failRec],
    })

    const pausedState = await runner.start()
    assert.equal(pausedState.status, 'awaiting_docket', 'Falsifier reproducer must trigger Minority-Truth Veto docket')
    assert.equal(pausedState.dockets.length, 1)
    assert.equal(pausedState.dockets[0].reason, 'minority_veto')

    // Verify Round-1 blind isolation over actual HTTP prompts (neither analyst saw peer claims)
    const r1Prompts = seenPrompts.filter(p => p.model === spec.roles[0].model || p.model === spec.roles[1].model)
    assert.ok(r1Prompts.length >= 2)
    for (const p of r1Prompts) {
      assert.ok(!p.user.includes('# Anonymized Peer Claims'), 'Blind Round-1 HTTP prompt must contain 0 peer claims')
    }

    // Executive upholds minority -> rejected certificate + shadow comparison attached & signed!
    const finalState = await runner.resolveDocket(
      pausedState.dockets[0].id,
      'uphold_minority',
      'Confirmed train/test ID overlap via failing reproducer.',
    )
    assert.equal(finalState.status, 'rejected')
    assert.ok(finalState.certificate)
    assert.equal(verifyCertificateSignature(finalState.certificate, secret), true)
    assert.ok(finalState.shadowComparison, 'Live shadow baseline must complete and attach comparison')
    assert.equal(finalState.shadowComparison.verdict, 'verified', 'Shadow single-model missed the defect')
    assert.ok(finalState.shadowComparison.deltaDefects >= 1, 'Collective detected >=1 more defect than shadow baseline')

    const entries = runner.getLedgerEntries()
    assert.equal(verifyLedgerChain(entries).valid, true)

    // Counterfactual Time-Travel Fork: replay prefix before docket resolution -> must reconstruct awaiting_docket!
    const docketOpenEntry = entries.find(e => e.event.type === 'docket_opened')
    assert.ok(docketOpenEntry)
    const forked = OrgRunner.replayPrefixToState({
      newRunId: 'run-e2e-1-fork',
      entries,
      uptoSeq: docketOpenEntry.seq,
      spec,
      orgSpecHash,
      signingSecret: secret,
    })
    assert.equal(forked.state.status, 'awaiting_docket')
    assert.equal(forked.state.dockets.length, 1)

    ledger.close()
  } finally {
    await mockServer.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('OrgRunner Chaos Drills verify degraded quorum (timeout) and oracle tamper escalation without aborting siblings', async () => {
  const mockServer = await startMockProviderServer(() => ({
    content: JSON.stringify({
      stance: 'support',
      scopeRef: 'src/core.ts',
      neutralPremise: 'Checks passed.',
      evidenceReceiptIds: [],
    }),
  }))

  try {
    const { spec, orgSpecHash } = createLivingResearchInstituteCharter({ enableShadow: false })
    const makeCompat = (id: string, model: string) => ({
      provider: { id, name: id, kind: 'compatible' as const, baseUrl: mockServer.baseUrl, model },
    })
    const gateway = new ProviderInferenceGateway({
      'anthropic-primary': makeCompat('anthropic-primary', spec.roles[0].model),
      'openai-primary': makeCompat('openai-primary', spec.roles[1].model),
      'google-primary': makeCompat('google-primary', spec.roles[2].model),
      'local-vllm': makeCompat('local-vllm', spec.roles[3].model),
    })

    // Drill 1: timeout on analyst-alpha -> analyst-beta & downstream phases still finish with degradedQuorum annotated!
    const faults1 = new ChaosFaultInjector([{
      id: 'f1',
      roleId: 'analyst-alpha',
      phaseId: 'round1_blind_analysis',
      faultKind: 'timeout',
      detail: 'Simulated Anthropic outage',
    }])
    const runner1 = new OrgRunner({
      runId: 'run-chaos-deg',
      spec,
      orgSpecHash,
      objective: 'Verify resilience under single-family outage',
      artifactRef: 'repo://resilience',
      versionPins: { 'repo://resilience': 'sha-1' },
      signingSecret: 'chaos-sec',
      gateway,
      faultInjector: faults1,
    })
    const state1 = await runner1.start()
    assert.equal(state1.status, 'verified')
    assert.ok(state1.certificate?.degradedQuorum)
    assert.deepEqual(state1.certificate.degradedQuorum.failedRoleIds, ['analyst-alpha'])
    assert.equal(state1.chaosDrills.length, 1)

    // Drill 2: oracle_tamper on falsifier -> immediately opens oracle_integrity_alert docket!
    const faults2 = new ChaosFaultInjector([{
      id: 'f2',
      roleId: 'falsifier-gamma',
      phaseId: 'round2_falsification',
      faultKind: 'oracle_tamper',
      detail: 'Simulated test harness edit',
    }])
    const runner2 = new OrgRunner({
      runId: 'run-chaos-oracle',
      spec,
      orgSpecHash,
      objective: 'Verify oracle integrity escalation',
      artifactRef: 'repo://oracle',
      versionPins: { 'repo://oracle': 'sha-1' },
      signingSecret: 'chaos-sec',
      gateway,
      faultInjector: faults2,
    })
    const state2 = await runner2.start()
    assert.equal(state2.status, 'awaiting_docket')
    assert.equal(state2.dockets[0].reason, 'oracle_integrity_alert')
  } finally {
    await mockServer.close()
  }
})
