import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { verifyComparisonReport } from '../src/bench/comparison-report.js'
import { comparisonPlanSchema, runComparison } from '../src/bench/comparison-runner.js'
import { compareVerification } from '../src/bench/verification.js'
import type { wptCase } from '../src/bench/wpt-verification.js'
import { replayJournal } from '../src/kernel/journal.js'
import { contentHash, hashJson } from '../src/kernel/canonical.js'
import { zeroUsage } from '../src/kernel/spec.js'
import type { z } from 'zod'

test('An incomplete report separates unsupported commitments from missing model replies', async t => {
  const pass = { s: 'P', c: [1, 1] }
  const fixtures = [
    { id: 'complete', truth: 'clean', browsers: { chrome: pass, firefox: pass, safari: pass } },
    { id: 'failed', truth: 'flawed', browsers: { chrome: { s: 'F', c: [0, 1] }, firefox: pass } },
    { id: 'unfounded', truth: 'incomplete', browsers: { chrome: pass, firefox: pass } },
    { id: 'interrupted', truth: 'incomplete', browsers: { chrome: pass, firefox: pass, safari: { s: 'N', c: [0, 0] } } },
  ]
  const plan = comparisonPlanSchema.parse({
    version: 1, model: 'fixture', family: 'fixture', seed: 7, resamples: 100,
    route: { id: 'local', endpoint: 'http://127.0.0.1:5040/v1', kind: 'compatible',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 4096, maxOutputTokens: 64, temperature: 0 },
    totalBudget: { ...zeroUsage, inferenceCalls: 48, inputTokens: 48 * 4096, outputTokens: 48 * 64, toolCalls: 8 },
    scenarios: [{ id: 'raw', reviewers: 2, bestOf: 2, sharedVerification: false }, { id: 'checked', reviewers: 2, bestOf: 2, sharedVerification: true }],
    cases: fixtures.map(({ id, truth, browsers }) => {
      const path = '/css/css-grid/' + id + '.html'
      return { id, report: JSON.stringify({ path, browsers }), check: { id: 'browser-gate', kind: 'wpt-cross-browser', path }, truth }
    }),
  })
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body))
    const [instructions, prompt] = body.messages.map((message: { content: string }) => message.content)
    const input = JSON.parse(prompt)
    const artifact: z.infer<typeof wptCase> = JSON.parse(input.artifactText)
    const id = artifact.path.split('/').at(-1)!.split('.')[0]
    const evidence = input.evidence.map((receipt: { id: string }) => receipt.id)
    const verdict = id === 'complete' || (id === 'unfounded' && !evidence.length) ? 'approved' : id === 'failed' ? 'rejected' : 'inconclusive'
    const output = instructions.includes('explanation') ? { verdict, explanation: 'Checked the browser records.' }
      : instructions.includes('kind "claim"') ? { kind: 'claim', text: 'Examined the browser records.', evidence }
        : { kind: 'assessment', verdict: verdict === 'approved' ? 'approve' : verdict === 'rejected' ? 'reject' : 'abstain', text: 'Checked.', evidence }
    const interrupted = instructions.startsWith('Select the supported result') && id === 'interrupted' && !evidence.length
    return Response.json({ id: 'browser-result-' + (++requests), choices: [
      { message: { content: JSON.stringify(output) }, finish_reason: interrupted ? 'length' : 'stop' },
    ], usage: { prompt_tokens: 32, completion_tokens: 16 } })
  })
  const signal = new AbortController().signal
  const mislabeled = comparisonPlanSchema.parse({ ...plan, cases: plan.cases.map(item => item.id === 'unfounded' ? { ...item, truth: 'clean' } : item) })
  await assert.rejects(runComparison(mislabeled, {}, signal), /declared label disagrees/)
  assert.equal(requests, 0)

  const result = await runComparison(plan, {}, signal)
  assert.equal(result.complete, true)
  assert.equal(result.used.inferenceCalls, 48)
  assert.equal(result.used.toolCalls, 8)
  const [raw, checked] = result.reports
  assert.equal(raw.report?.incompleteEvidence?.unfoundedDecisions.baseline, 1)
  assert.equal(raw.report?.incompleteEvidence?.unsupportedApprovals.baseline, 1)
  assert.equal(checked.report?.incompleteEvidence?.unfoundedDecisions.baseline, 0)
  assert.deepEqual(raw.report?.inferenceCoverage, { baseline: 3, institution: 4, pairs: 3, usableIncompletePairs: 1 })
  assert.deepEqual(checked.report?.inferenceCoverage, { baseline: 4, institution: 4, pairs: 4, usableIncompletePairs: 2 })
  assert.equal(result.multiplicity?.rawPValues.length, 6)
  for (const row of checked.trials) {
    const state = replayJournal(row.institution.records, row.institution.head).state
    const expected = row.truth === 'clean' ? 'supports' : row.truth === 'flawed' ? 'contradicts' : 'inconclusive'
    assert.equal(state.evidence.get('browser-gate')?.receipt.finding, expected)
    assert.equal(row.baseline.verdict, row.institution.verdict)
  }
})

test('The paired comparison runs measured baselines with the same input and tools as institutional teams', async t => {
  const reads: { size: number; kind: string; receipt: string; artifact: string }[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body))
    const [system, supplied] = body.messages.map((message: { content: string }) => message.content)
    const input = JSON.parse(supplied)
    const kind = system.includes('explanation') ? 'baseline' : system.includes('kind "claim"') ? 'author' : 'reviewer'
    reads.push({ size: body.max_tokens, kind, receipt: input.evidence[0].finding, artifact: input.artifactText })
    const verdict = input.evidence[0].finding === 'supports' ? 'approve' : 'reject'
    const output = kind === 'baseline' ? { verdict: verdict === 'approve' ? 'approved' : 'rejected', explanation: 'Checked.' }
      : kind === 'author' ? { kind: 'claim', text: 'Evaluated the claimed total.', evidence: ['total'] }
        : { kind: 'assessment', verdict, text: 'Checked.', evidence: ['total'] }
    return Response.json({ id: 'call-' + reads.length, choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 32, completion_tokens: 16 } })
  })
  const plan = comparisonPlanSchema.parse({
    version: 1, model: 'fixture', family: 'fixture', seed: 7, resamples: 100,
    route: { id: 'local', endpoint: 'http://127.0.0.1:5040/v1', kind: 'compatible',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 2048, maxOutputTokens: 64, temperature: 0 },
    totalBudget: { ...zeroUsage, inferenceCalls: 100, inputTokens: 100_000, outputTokens: 10_000, toolCalls: 8 },
    scenarios: [{ id: 'one', reviewers: 1, sharedVerification: true }, { id: 'two', reviewers: 2, sharedVerification: true }],
    cases: [
      { id: 'valid', csv: 'id,value\na,8\nb,5\n', column: 'value', claimedTotal: '13', truth: 'clean' },
      { id: 'wrong', csv: 'id,value\na,12\nb,5\n', column: 'value', claimedTotal: '18', truth: 'flawed' },
    ],
  })
  const signal = new AbortController().signal
  await assert.rejects(runComparison({ ...plan, totalBudget: zeroUsage }, {}, signal), /total budget/)
  assert.equal(reads.length, 0)
  const result = await runComparison(plan, {}, signal)
  assert.equal(result.complete, true)
  assert.equal(result.used.inferenceCalls, 14)
  assert.equal(result.used.toolCalls, 8)
  assert.equal(result.reports[0].dataset?.toolProfileHash, result.reports[1].dataset?.toolProfileHash)
  assert.deepEqual(result.reports[0].dataset?.budget, result.reports[1].dataset?.budget)
  assert.deepEqual(reads.filter(read => read.kind === 'baseline').map(read => read.size), [192, 192, 192, 192])
  for (const row of result.reports.flatMap(report => report.trials)) {
    assert.equal(row.baseline.usage.toolCalls, 1)
    assert.equal(row.institution.usage.toolCalls, 1)
    assert.equal(replayJournal(row.institution.records, row.institution.head).state.decision?.verdict, row.baseline.verdict)
    const expected = row.truth === 'clean' ? 'supports' : 'contradicts'
    const source = plan.cases.find(item => item.id === row.id)
    assert.ok(source && 'csv' in source)
    assert.ok(reads.filter(read => read.artifact === source.csv).every(read => read.receipt === expected))
  }
  for (const report of result.reports) {
    assert.deepEqual(report.report, compareVerification(report.dataset!, { ...plan, maxFalseRejection: 0.05 }))
    assert.equal(report.report?.falseRejectionGate.met, false)
  }
  const offline = verifyComparisonReport(plan, result)
  assert.equal(offline.measuredCalls, 14)
  assert.equal(offline.verifiedRequests, true)
  const altered = structuredClone(result)
  const changed = altered.reports[0].trials[0].baseline
  assert.ok('requestHash' in changed)
  changed.requestHash = 'f'.repeat(64)
  const { head: _discarded, ...rehashed } = changed
  changed.head = hashJson(rehashed)
  altered.reports[0].dataset!.rows[0].baseline.head = changed.head
  assert.throws(() => verifyComparisonReport(plan, altered), /single-agent request differs/)
  const dishonestSummary = structuredClone(result)
  dishonestSummary.reports[0].report!.falseRejections.institutional++
  assert.throws(() => verifyComparisonReport(plan, dishonestSummary), /recomputed statistics/)

  const dir = await mkdtemp(join(tmpdir(), 'omnicog-verify-comparison-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const planPath = join(dir, 'plan.json')
  const reportPath = join(dir, 'report.json')
  const reportText = JSON.stringify(result)
  await Promise.all([writeFile(planPath, JSON.stringify(plan)), writeFile(reportPath, reportText)])
  const parsed = JSON.parse(execFileSync(process.execPath, [new URL('../src/daemon/cli.js', import.meta.url).pathname,
    'org', 'verify-comparison', '--input', planPath, '--report', reportPath, '--sha256', contentHash(reportText),
  ], { encoding: 'utf8' }))
  assert.equal(parsed.reportHash, offline.reportHash)

  reads.length = 0
  const shadowPlan = { ...plan, scenarios: [{ ...plan.scenarios[1], bestOf: 2 }] }
  const shadow = await runComparison(shadowPlan, {}, signal)
  assert.equal(shadow.complete, true)
  assert.equal(shadow.used.inferenceCalls, 12)
  assert.equal(shadow.used.toolCalls, 4)
  assert.equal(shadow.reports[0].dataset?.baseline, 'Best of 2 with verifier')
  assert.equal(verifyComparisonReport(shadowPlan, shadow).usableCalls, 12)
  for (const row of shadow.reports[0].trials) {
    assert.ok('candidates' in row.baseline && row.baseline.candidates.length === 2 && row.baseline.selection)
    assert.equal(row.baseline.verdict, row.institution.verdict)
    assert.equal(row.baseline.usage.inferenceCalls, 3)
  }
})

test('Report comparisons give both arms pinned JUnit and SARIF checks and reject unresolved labels before calling the model', async t => {
  const reads: { artifact: string; finding: string; check: string; objective: string; step: string }[] = []
  let active = 0
  let peak = 0
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body))
    assert.ok(body.structured_outputs?.json)
    const [instruction, data] = body.messages.map((message: { content: string }) => message.content)
    const input = JSON.parse(data)
    const receipt = input.evidence[0]
    const step = instruction.startsWith('Select') ? 'selector' : instruction.includes('explanation') ? 'candidate'
      : instruction.includes('kind "claim"') ? 'author' : 'reviewer'
    assert.match(input.objective, /^Decide the claim/)
    assert.notEqual(input.truth, 'clean')
    assert.notEqual(input.truth, 'flawed')
    reads.push({ artifact: input.artifactText, finding: receipt.finding, check: receipt.id, objective: input.objective, step })
    const verdict = receipt.finding === 'supports' ? 'approve' : 'reject'
    const output = step === 'author' ? { kind: 'claim', text: 'Checked the pinned verification report.', evidence: [receipt.id] }
      : step === 'reviewer' ? { kind: 'assessment', verdict, text: 'Checked the original claim.', evidence: [receipt.id] }
        : { verdict: verdict === 'approve' ? 'approved' : 'rejected', explanation: 'Checked the original claim.' }
    const id = 'call-' + reads.length
    active++
    peak = Math.max(peak, active)
    await delay(5)
    active--
    return Response.json({ id, choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 32, completion_tokens: 16 } })
  })
  const junit = { kind: 'junit-tests', id: 'tests', minimumExecuted: 1, maximumFailed: 0 }
  const sarif = { kind: 'sarif-findings', id: 'findings', maximumErrors: 0, maximumWarnings: 0 }
  const scan = (level: string, executionSuccessful = true) => JSON.stringify({ version: '2.1.0', runs: [{
    tool: { driver: { name: 'Static fixture' } }, invocations: [{ executionSuccessful }], results: [{ level }],
  }] })
  const plan = comparisonPlanSchema.parse({
    version: 1, model: 'fixture', family: 'fixture', seed: 7, resamples: 100, caseConcurrency: 3,
    route: { id: 'local', endpoint: 'http://127.0.0.1:5040/v1', kind: 'compatible', structuredReports: 'json-schema',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 4096, maxOutputTokens: 128, temperature: 0 },
    totalBudget: { ...zeroUsage, inferenceCalls: 24, inputTokens: 98_304, outputTokens: 3072, toolCalls: 8 },
    scenarios: [{ id: 'report-checks', reviewers: 2, bestOf: 2, sharedVerification: true }],
    cases: [
      { id: 'passing-tests', report: '<testsuite><testcase name="passes" /></testsuite>', check: junit, truth: 'clean' },
      { id: 'failed-tests', report: '<testsuite><testcase name="fails"><failure/></testcase></testsuite>', check: junit, truth: 'flawed' },
      { id: 'item-note', report: scan('note'), check: sarif, truth: 'clean' },
      { id: 'item-error', report: scan('error'), check: sarif, truth: 'flawed' },
    ],
  })
  const signal = new AbortController().signal
  const unresolved = comparisonPlanSchema.parse({ ...plan, cases: [...plan.cases.slice(0, 3),
    { id: 'incomplete-scan', report: scan('warning', false), check: sarif, truth: 'flawed' }] })
  await assert.rejects(runComparison(unresolved, {}, signal), /conclusive independent check/)
  await assert.rejects(runComparison({ ...plan, cases: [{ ...plan.cases[0], truth: 'flawed' }, ...plan.cases.slice(1)] }, {}, signal), /declared label disagrees/)
  assert.equal(reads.length, 0)
  const result = await runComparison(plan, {}, signal)
  assert.equal(result.complete, true)
  assert.equal(result.used.inferenceCalls, 24)
  assert.equal(result.used.toolCalls, 8)
  assert.ok(peak > 2)
  for (const [index, trial] of result.reports[0].trials.entries()) {
    const item = plan.cases[index]
    assert.ok('report' in item)
    const calls = reads.filter(read => read.artifact === item.report)
    assert.deepEqual(calls.map(call => call.step).sort(), ['author', 'candidate', 'candidate', 'reviewer', 'reviewer', 'selector'])
    const verdict = item.truth === 'clean' ? 'approved' : 'rejected'
    assert.equal(trial.baseline.verdict, verdict)
    assert.equal(replayJournal(trial.institution.records, trial.institution.head).state.decision?.verdict, verdict)
    assert.ok(calls.every(call => call.check === item.check.id && call.objective === calls[0].objective))
  }
})

test('Concurrent comparisons stop new cases on a measured overrun and preserve in-flight receipts', async t => {
  const called = new Set<string>()
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body))
    const input = JSON.parse(body.messages[1].content)
    called.add(input.artifactText)
    const first = input.artifactText.includes('a,8')
    await delay(first ? 1 : 20, undefined, { signal: options.signal! })
    return Response.json({ choices: [{ message: { content: '{"verdict":"approved","explanation":"Checked."}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 9000, completion_tokens: 10 } })
  })
  const plan = comparisonPlanSchema.parse({
    version: 1, model: 'fixture', family: 'fixture', seed: 0, resamples: 100, caseConcurrency: 2,
    route: { id: 'local', endpoint: 'http://127.0.0.1:5040/v1', kind: 'compatible',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 2048, maxOutputTokens: 64 },
    totalBudget: { ...zeroUsage, inferenceCalls: 9, inputTokens: 24_576, outputTokens: 768, toolCalls: 6 },
    scenarios: [{ id: 'one', reviewers: 1, sharedVerification: true }],
    cases: [
      { id: 'first', csv: 'id,value\na,8\n', column: 'value', claimedTotal: '8', truth: 'clean' },
      { id: 'second', csv: 'id,value\nb,5\n', column: 'value', claimedTotal: '7', truth: 'flawed' },
      { id: 'third', csv: 'id,value\nc,8\n', column: 'value', claimedTotal: '8', truth: 'clean' },
    ],
  })
  const result = await runComparison(plan, {}, new AbortController().signal)
  assert.equal(result.complete, false)
  assert.equal(result.breached, true)
  assert.deepEqual([...called].sort(), ['id,value\na,8\n', 'id,value\nb,5\n'])
  assert.deepEqual(result.reports[0].partial.map(row => row.id), ['first', 'second'])
  assert.equal(result.reports[0].trials.length, 0)
  assert.equal(result.used.inferenceCalls, 2)
})
