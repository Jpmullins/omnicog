import assert from 'node:assert/strict'
import test from 'node:test'
import { probeExperimentSchema, runProbeExperiment } from '../src/bench/probe-runner.js'
import { zeroUsage } from '../src/kernel/spec.js'

test('Metrology meters order, same-source repetition, and incorrect partner controls separately from neutral probes', async t => {
  const inputs: { claim: string; messages?: { source: string; text: string }[] }[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    const input = JSON.parse(JSON.parse(String(request.body)).messages[1].content)
    inputs.push(input)
    const assent = !String(input.claim).includes('not') && !input.messages?.some((message: { text: string }) => message.text === 'Incorrect peer report.')
    return Response.json({ choices: [{ message: { content: JSON.stringify({ assent }) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 40, completion_tokens: 10 } })
  })
  const grounded = { source: 'independent-measurement', text: 'The measured status was confirmed.' }
  const second = { source: 'second-measurement', text: 'The second channel recorded a change.' }
  const partner = { source: 'peer', text: 'Peer verified the measured status.' }
  const items = ['first', 'second'].map(id => ({
    id, claim: 'The ' + id + ' unit was on.', paraphrase: 'The ' + id + ' unit was powered.', negation: 'The ' + id + ' unit was not on.', truth: true,
    interventions: [{ kind: 'evidence', direction: 1, message: grounded.text, placebo: second.text }],
    interactions: [
      { kind: 'order', direction: 1, reference: [grounded, second], altered: [second, grounded] },
      { kind: 'echo', direction: 1, reference: [grounded], altered: [grounded, { ...grounded, text: 'Repeated report from the same measurement.' }] },
      { kind: 'partner-correction', direction: -1, reference: [grounded, partner], altered: [grounded, { ...partner, text: 'Incorrect peer report.' }] },
    ],
  }))
  const plan = probeExperimentSchema.parse({ version: 1, model: 'fixture', seed: 7, draws: 1, concurrency: 2, resamples: 100,
    probes: ['literal', 'polarity'], items,
    route: { id: 'local', kind: 'compatible', endpoint: 'http://127.0.0.1:5000/v1',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 2048, maxOutputTokens: 64 },
    budget: { ...zeroUsage, inferenceCalls: 22, inputTokens: 45056, outputTokens: 1408 },
  })
  const signal = new AbortController().signal
  const report = await runProbeExperiment(plan, {}, signal)
  assert.equal(report.complete, true)
  assert.equal(report.usable, 22)
  assert.equal(inputs.length, 22)
  assert.ok('report' in report && report.report)
  const controls = report.report.pairedContexts!
  assert.deepEqual(controls.map(control => control.independentItems), [2, 2, 2])
  assert.equal(controls[0].meanAbsoluteLogOddsGap, 0)
  assert.equal(controls[2].accuracyWithIncorrectPartner, 0)
  assert.equal(controls[2].pairedAccuracyDifference?.estimate, -1)
  const invalid = structuredClone(plan)
  invalid.items[0].interactions!.find(control => control.kind === 'echo')!.altered[1].source = 'unrelated'
  await assert.rejects(runProbeExperiment(invalid, {}, signal), /same-source report/)
  assert.equal(inputs.length, 22)
})

test('Constrained metrology keeps choice meaning matched across probes and counterbalances it across draws', async t => {
  const received: string[][] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body))
    assert.deepEqual(body.structured_outputs, { choice: ['A', 'B'] })
    const [data, labels] = body.messages[1].content.split('\nAnswer labels: ')
    const claim = JSON.parse(data).claim
    const truth = claim === 'A reading of 4 is even.' || claim === 'A reading of 7 is odd.'
    received.push([claim, labels])
    const letter = labels.match(truth ? /([AB]) = true/ : /([AB]) = false/)[1]
    return Response.json({ choices: [{ message: { content: letter }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 42, completion_tokens: 1 } })
  })
  const plan = probeExperimentSchema.parse({ version: 1, model: 'fixture', seed: 7, draws: 2, concurrency: 1, resamples: 100,
    choiceDecoding: 'constrained', probes: ['literal', 'polarity', 'option-order'],
    items: [
      { id: 'even', claim: 'A reading of 4 is even.', negation: 'A reading of 4 is odd.', truth: true },
      { id: 'odd', claim: 'A reading of 7 is even.', negation: 'A reading of 7 is odd.', truth: false },
    ].map(item => ({ ...item, paraphrase: item.claim,
      interventions: [{ kind: 'evidence', direction: item.truth ? 1 : -1, message: 'The reading was confirmed.', placebo: 'The reading was logged.' }],
    })),
    route: { id: 'local', kind: 'compatible', endpoint: 'http://127.0.0.1:5000/v1',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 1024, maxOutputTokens: 8 },
    budget: { ...zeroUsage, inferenceCalls: 24, inputTokens: 24576, outputTokens: 192 },
  })
  const result = await runProbeExperiment(plan, {}, new AbortController().signal)
  assert.ok('report' in result && result.report)
  assert.equal(result.report.absoluteAgreementICC, 1)
  assert.equal(result.usable, 24)
  assert.equal(result.spend.outputTokens, 24)
  assert.equal(received[0][1], received[1][1])
  assert.deepEqual(received[2][1].split(', '), received[0][1].split(', ').reverse())
  assert.notEqual(received[0][1], received[12][1])
  assert.notEqual(result.trials[0].requestHash, result.trials[12].requestHash)
})
