import assert from 'node:assert/strict'
import test from 'node:test'
import { comparisonPlanSchema, runComparison } from '../src/bench/comparison-runner.js'
import { compareVerification } from '../src/bench/verification.js'
import { replayJournal } from '../src/kernel/journal.js'
import { zeroUsage } from '../src/kernel/spec.js'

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
    assert.ok(reads.filter(read => read.artifact === plan.cases.find(item => item.id === row.id)?.csv).every(read => read.receipt === expected))
  }
  for (const report of result.reports) {
    assert.deepEqual(report.report, compareVerification(report.dataset!, { ...plan, maxFalseRejection: 0.05 }))
    assert.equal(report.report?.falseRejectionGate.met, false)
  }
  reads.length = 0
  const shadow = await runComparison({ ...plan, scenarios: [{ ...plan.scenarios[1], bestOf: 2 }] }, {}, signal)
  assert.equal(shadow.complete, true)
  assert.equal(shadow.used.inferenceCalls, 12)
  assert.equal(shadow.used.toolCalls, 4)
  assert.equal(shadow.reports[0].dataset?.baseline, 'Best of 2 with verifier')
  for (const row of shadow.reports[0].trials) {
    assert.ok('candidates' in row.baseline && row.baseline.candidates.length === 2 && row.baseline.selection)
    assert.equal(row.baseline.verdict, row.institution.verdict)
    assert.equal(row.baseline.usage.inferenceCalls, 3)
  }
})
