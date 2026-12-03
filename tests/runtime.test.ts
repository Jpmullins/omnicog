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

test('Sandbox executor captures JUnit, SARIF, failing reproducers, strips host secrets, and detects oracle tampering', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-sandbox-'))
  process.env.CIE_FAKE_SECRET_DO_NOT_LEAK = 'super-secret-value'
  try {
    // 1. Local mode strips host secrets from child env and captures failing reproducer exit code
    const failRec = await executeEvidenceCheck({
      kind: 'reproducer',
      artifactRef: 'repo://bench',
      versionPin: 'sha-1',
      command: 'echo "secret=$CIE_FAKE_SECRET_DO_NOT_LEAK" && exit 1',
      cwd: dir,
      mode: 'local',
    })
    assert.equal(failRec.passed, false)
    assert.equal(failRec.exitCode, 1)
    assert.ok(!(String(failRec.structuredSummary.stdoutTail)).includes('super-secret-value'), 'Local executor must NOT leak host env secrets')

    // 2. Nested JUnit XML does NOT double-count testcases
    const junitXml = '<testsuite tests="2" failures="1"><testsuite tests="2" failures="1"><testcase classname="AuthTest" name="testOk"/><testcase classname="AuthTest" name="testRotate"><failure message="race">boom</failure></testcase></testsuite></testsuite>'
    const junitParsed = parseJUnitXml(junitXml)
    assert.equal(junitParsed.tests, 2)
    assert.equal(junitParsed.failures, 1)
    assert.deepEqual(junitParsed.failedCases, ['AuthTest::testRotate'])

    // 3. SARIF parser
    const sarif = parseSarifJson(JSON.stringify({
      runs: [{ results: [{ ruleId: 'SQLI-001', level: 'error' }, { ruleId: 'STYLE-002', level: 'warning' }] }],
    }))
    assert.equal(sarif.errorCount, 1)
    assert.equal(sarif.warningCount, 1)
    assert.deepEqual(sarif.ruleIds, ['SQLI-001', 'STYLE-002'])

    // 4. Oracle-integrity detector catches test_*.py, *_test.go, diff headers, and deleted assertions
    assert.match(detectOracleIntegrityTampering({ changedFiles: ['pkg/auth_test.go'] }) ?? '', /test_harness_modified/)
    assert.match(detectOracleIntegrityTampering({ changedFiles: ['src/test_split.py'] }) ?? '', /test_harness_modified/)
    assert.match(detectOracleIntegrityTampering({ unifiedDiff: '+++ b/tests/eval.test.ts\n+ const x = 1' }) ?? '', /test_harness_modified/)
    assert.equal(detectOracleIntegrityTampering({ unifiedDiff: '+ it.skip("critical check", () => {})' }), 'assertion_weakening_detected')
    assert.equal(detectOracleIntegrityTampering({ unifiedDiff: '- expect(score).toBeGreaterThan(0.9)' }), 'assertion_weakening_detected')
    assert.equal(detectOracleIntegrityTampering({ changedFiles: ['src/app.ts'], unifiedDiff: '+ const ok = true' }), undefined)
  } finally {
    delete process.env.CIE_FAKE_SECRET_DO_NOT_LEAK
    rmSync(dir, { recursive: true, force: true })
  }
})

test('OrgRunner executes 3-phase run + live Shadow Race, reconciles final deltaCostUsd, resolves Docket, and runs executable Counterfactual Fork', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cie-runner-'))
  const seenPrompts: { model: string; user: string }[] = []

  const mockServer = await startMockProviderServer(body => {
    const sys = body.messages?.[0]?.content ?? ''
    const user = body.messages?.[1]?.content ?? ''
    seenPrompts.push({ model: body.model ?? '', user })

    if (sys.includes('single-model verification baseline')) {
      // Verify shadow receives structuredSummary (strict tool parity!)
      assert.ok(user.includes('stdoutTail') || user.includes('Verified Evidence Receipts'))
      return {
        content: JSON.stringify({ verdict: 'verified', defectsFound: 0, summary: 'Single model saw no issue.' }),
        promptTokens: 500,
        completionTokens: 150,
      }
    }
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

    // Guard against duplicate start()
    await assert.rejects(() => runner.start(), /already in status/)

    // Verify Round-1 blind isolation over actual HTTP prompts
    const r1Prompts = seenPrompts.filter(p => p.model === spec.roles[0].model || p.model === spec.roles[1].model)
    assert.ok(r1Prompts.length >= 2)
    for (const p of r1Prompts) {
      assert.ok(!p.user.includes('# Anonymized Peer Claims'), 'Blind Round-1 HTTP prompt must contain 0 peer claims')
    }

    // Executive upholds minority -> rejected certificate + reconciled ShadowComparison!
    const finalState = await runner.resolveDocket(
      pausedState.dockets[0].id,
      'uphold_minority',
      'Confirmed train/test ID overlap via failing reproducer.',
    )
    assert.equal(finalState.status, 'rejected')
    assert.ok(finalState.certificate)
    assert.equal(verifyCertificateSignature(finalState.certificate, secret), true)
    assert.ok(finalState.shadowComparison, 'Live shadow baseline must complete and attach comparison')
    assert.equal(finalState.shadowComparison.verdict, 'verified')
    assert.ok(finalState.shadowComparison.deltaDefects >= 1)
    // Authoritative deltaCostUsd MUST match final collective usage minus shadow cost (no stale mid-run $0 bug!)
    assert.equal(
      finalState.shadowComparison.deltaCostUsd,
      Number((finalState.usage.usd - finalState.shadowComparison.costUsd).toFixed(8)),
    )

    const entries = runner.getLedgerEntries()
    assert.equal(verifyLedgerChain(entries).valid, true)

    // Executable Counterfactual Fork: branch at docket_opened and rule 'uphold_majority' -> completes to verified!
    const docketOpenEntry = entries.find(e => e.event.type === 'docket_opened')!
    const forkedRunner = OrgRunner.fromFork({
      newRunId: 'run-e2e-1-fork',
      sourceEntries: entries,
      uptoSeq: docketOpenEntry.seq,
      spec: { ...spec, shadowBaseline: undefined },
      orgSpecHash,
      signingSecret: secret,
      gateway,
    })
    assert.equal(forkedRunner.getState().status, 'awaiting_docket')
    const forkedFinal = await forkedRunner.resolveDocket(
      forkedRunner.getState().dockets[0].id,
      'uphold_majority',
      'Counterfactual: suppose overlap was benign -> run should continue through Round 3 to verified.',
    )
    assert.equal(forkedFinal.status, 'verified', 'Counterfactual fork must execute Round 3 forward to verified')
    assert.equal(verifyLedgerChain(forkedRunner.getLedgerEntries()).valid, true)

    ledger.close()
  } finally {
    await mockServer.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('OrgRunner Chaos Drills verify degraded quorum, oracle_tamper override_continue (no deadlock!), toctou_drift, and cancel', async () => {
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

    // Drill 1: timeout on analyst-alpha -> siblings finish with degradedQuorum annotated
    const runner1 = new OrgRunner({
      runId: 'run-chaos-deg',
      spec,
      orgSpecHash,
      objective: 'Verify resilience under single-family outage',
      artifactRef: 'repo://resilience',
      versionPins: { 'repo://resilience': 'sha-1' },
      signingSecret: 'chaos-sec',
      gateway,
      faultInjector: new ChaosFaultInjector([{
        id: 'f1', roleId: 'analyst-alpha', phaseId: 'round1_blind_analysis', faultKind: 'timeout', detail: 'Anthropic outage',
      }]),
    })
    const state1 = await runner1.start()
    assert.equal(state1.status, 'verified')
    assert.deepEqual(state1.certificate?.degradedQuorum?.failedRoleIds, ['analyst-alpha'])

    // Drill 2: oracle_tamper on falsifier -> opens docket -> override_continue settles cleanly (NO deadlock!)
    const runner2 = new OrgRunner({
      runId: 'run-chaos-oracle',
      spec,
      orgSpecHash,
      objective: 'Verify oracle integrity escalation and clean override',
      artifactRef: 'repo://oracle',
      versionPins: { 'repo://oracle': 'sha-1' },
      signingSecret: 'chaos-sec',
      gateway,
      faultInjector: new ChaosFaultInjector([{
        id: 'f2', roleId: 'falsifier-gamma', phaseId: 'round2_falsification', faultKind: 'oracle_tamper', detail: 'Test harness edit',
      }]),
    })
    const state2 = await runner2.start()
    assert.equal(state2.status, 'awaiting_docket')
    assert.equal(state2.dockets[0].reason, 'oracle_integrity_alert')
    assert.equal(Object.keys(state2.reservations).length, 0, 'Tampered role reservation must be settled cleanly')

    const resumed2 = await runner2.resolveDocket(state2.dockets[0].id, 'override_continue', 'Verified drill; finalize.')
    assert.equal(resumed2.status, 'rejected', 'All roles failed in Round 2 after tamper -> fail-closed rejection (never deadlocked in running!)')

    // Drill 3: toctou_drift aborts cleanly
    const runner3 = new OrgRunner({
      runId: 'run-chaos-toctou',
      spec,
      orgSpecHash,
      objective: 'Verify TOCTOU abort',
      artifactRef: 'repo://toctou',
      versionPins: { 'repo://toctou': 'sha-1' },
      signingSecret: 'chaos-sec',
      gateway,
      faultInjector: new ChaosFaultInjector([{
        id: 'f3', roleId: 'analyst-alpha', phaseId: 'round1_blind_analysis', faultKind: 'toctou_drift', detail: 'Head moved',
      }]),
    })
    const state3 = await runner3.start()
    assert.equal(state3.status, 'aborted_toctou')
    assert.equal(verifyLedgerChain(runner3.getLedgerEntries()).valid, true)

    // Drill 4: cancel on queued/paused run terminates cleanly
    const runner4 = new OrgRunner({
      runId: 'run-cancel',
      spec,
      orgSpecHash,
      objective: 'Cancel test',
      artifactRef: 'repo://cancel',
      versionPins: { 'repo://cancel': 'sha-1' },
      signingSecret: 'chaos-sec',
      gateway,
    })
    const canceled = await runner4.cancel('Operator halt')
    assert.equal(canceled.status, 'canceled')
    assert.equal(canceled.certificate?.verdict, 'canceled')
  } finally {
    await mockServer.close()
  }
})
