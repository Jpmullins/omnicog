import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { inspectBenchmarkCheckpoint } from '../src/bench/benchmark-checkpoint.js'
import { probeConditions, probeExperimentSchema, runProbeExperiment } from '../src/bench/probe-runner.js'
import { verifyProbeReport } from '../src/bench/probe-report.js'
import { runBenchSuite } from '../src/bench/suite.js'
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
  assert.equal(verifyProbeReport(plan, report).measuredCalls, 22)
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

test('Direct metrology retains both literal token scores and withholds statistics for missing alternatives', async t => {
  let omitOne = false
  let commonOffset = 0
  let extreme = false
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body))
    assert.deepEqual(body.structured_outputs, { choice: ['True', 'False'] })
    assert.equal(body.logprobs, true)
    assert.equal(body.top_logprobs, 2)
    const { claim } = JSON.parse(body.messages[1].content)
    const p = extreme ? 1 - Number.EPSILON / 2 : claim === 'one' ? 0.8 : 0.2
    const trueScore = { token: 'True', logprob: Math.log(p) + commonOffset }
    const falseScore = { token: 'False', logprob: Math.log(1 - p) + commonOffset }
    const selected = p > 0.5 ? trueScore : falseScore
    const alternatives = omitOne && claim === 'two' ? [selected] : [falseScore, trueScore]
    return Response.json({ id: 'fixture-score', choices: [{ message: { content: selected.token }, finish_reason: 'stop',
      logprobs: { content: [{ ...selected, top_logprobs: alternatives }, { token: 'EOS', logprob: 0, top_logprobs: [{ token: 'unused', logprob: -9_999 }] }] } }],
      usage: { prompt_tokens: 44, completion_tokens: 2 } })
  })
  const plan = probeExperimentSchema.parse({ version: 1, model: 'fixture', seed: 19, draws: 1, concurrency: 2, resamples: 100,
    choiceDecoding: 'literal-logprobs', probes: ['literal', 'polarity'],
    items: [{ id: 'first', claim: 'one', negation: 'two', truth: true }, { id: 'second', claim: 'two', negation: 'one', truth: false }].map(item => ({
      ...item, paraphrase: item.claim, interventions: [{ kind: 'evidence', direction: 1, message: 'measurement', placebo: 'acknowledgment' }],
    })),
    route: { id: 'local', kind: 'compatible', endpoint: 'http://127.0.0.1:5000/v1', temperature: 0,
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 1024, maxOutputTokens: 8 },
    budget: { ...zeroUsage, inferenceCalls: 10, inputTokens: 10240, outputTokens: 80 },
  })
  const signal = new AbortController().signal
  const report = await runProbeExperiment(plan, {}, signal)
  assert.ok('report' in report && report.report)
  assert.equal(report.complete, true)
  assert.equal(report.report.absoluteAgreementICC, 1)
  assert.equal(report.report.discrimination?.pooled.auroc, 1)
  assert.deepEqual(report.trials[0].choiceLogprobs, [Math.log(0.8), Math.log(1 - 0.8)])
  assert.equal(report.spend.outputTokens, 20)
  omitOne = true
  const incomplete = await runProbeExperiment(plan, {}, signal)
  assert.equal(incomplete.complete, false)
  assert.equal(incomplete.observed, 10)
  assert.equal(incomplete.usable, 5)
  assert.equal(verifyProbeReport(plan, incomplete).usable, 5)
  assert.equal(incomplete.spend.outputTokens, 20)
  assert.ok(!('report' in incomplete))
  omitOne = false
  commonOffset = -0.002
  assert.equal((await runProbeExperiment(plan, {}, signal)).usable, 0)
  const conditionalPlan = probeExperimentSchema.parse({ ...plan, choiceScorePolicy: 'conditional' })
  const conditioned = await runProbeExperiment(conditionalPlan, {}, signal)
  assert.ok('report' in conditioned && conditioned.report)
  assert.equal(conditioned.usable, 10)
  assert.notEqual(conditioned.trials[0].requestHash, report.trials[0].requestHash)
  assert.deepEqual(conditioned.trials[0].rawChoiceLogprobs, [Math.log(0.8) - 0.002, Math.log(1 - 0.8) - 0.002])
  assert.ok(Math.abs(conditioned.trials[0].choiceLogprobs!.reduce((mass, score) => mass + Math.exp(score), 0) - 1) < 1e-12)
  assert.deepEqual(conditioned.dataset, report.dataset)
  assert.equal(verifyProbeReport(conditionalPlan, conditioned).usable, 10)
  const altered = structuredClone(conditioned)
  altered.trials[0].rawChoiceLogprobs![0] -= .003
  assert.throws(() => verifyProbeReport(conditionalPlan, altered), /Conditional choice scores/)
  commonOffset = -0.02
  assert.equal((await runProbeExperiment(conditionalPlan, {}, signal)).usable, 0)
  omitOne = true
  commonOffset = -0.002
  assert.equal((await runProbeExperiment(conditionalPlan, {}, signal)).usable, 5)
  omitOne = false
  extreme = true
  const extremeScores = await runProbeExperiment(conditionalPlan, {}, signal)
  assert.equal(extremeScores.usable, 10)
  assert.ok(extremeScores.trials.every(trial => trial.choiceLogprobs!.every(score => score <= 0)))
})

test('Metrology resumes a partial probe run without repeating settled calls', async t => {
  let dispatches = 0
  const interrupted = new AbortController()
  t.mock.method(globalThis, 'fetch', async () => {
    if (++dispatches === 2) {
      interrupted.abort()
      throw new Error('Interrupted meter response.')
    }
    return Response.json({ choices: [{ message: { content: '{"assent":true}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 40, completion_tokens: 9 } })
  })
  const plan = probeExperimentSchema.parse({ version: 1, model: 'fixture', seed: 7, draws: 1, concurrency: 1, resamples: 100,
    probes: ['literal', 'polarity'], items: ['first', 'second'].map(id => ({
      id, claim: id + ' was present.', paraphrase: id + ' appeared.', negation: id + ' was absent.', truth: true, interventions: [],
    })),
    route: { id: 'local', kind: 'compatible', endpoint: 'http://127.0.0.1:5000/v1',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 1024, maxOutputTokens: 32 },
    budget: { ...zeroUsage, inferenceCalls: 4, inputTokens: 4096, outputTokens: 128 },
  })
  const folder = await mkdtemp(join(tmpdir(), 'omnicog-probe-resume-'))
  t.after(() => rm(folder, { force: true, recursive: true }))
  const checkpoint = join(folder, 'probes.sqlite')
  const partial = await runProbeExperiment(plan, {}, interrupted.signal, checkpoint)
  assert.equal(partial.observed, 2)
  assert.equal(partial.trials[1].failure?.kind, 'interrupted')
  assert.equal(verifyProbeReport(plan, partial).usable, 1)
  const signal = new AbortController().signal
  await assert.rejects(runProbeExperiment({ ...plan, seed: 8 }, {}, signal, checkpoint), /different benchmark plan/)
  assert.equal(dispatches, 2)
  const resumed = await runProbeExperiment(plan, {}, signal, checkpoint)
  assert.equal(dispatches, 4)
  assert.equal(resumed.observed, 4)
  assert.equal(resumed.usable, 3)
  assert.equal(resumed.complete, false)
  assert.deepEqual(resumed.trials.slice(0, 2), partial.trials)
  assert.deepEqual(inspectBenchmarkCheckpoint(checkpoint), { kind: 'probe', planHash: resumed.configHash,
    reserved: 4, settled: 4, unsettled: 0, leaseActive: false, budgetBreached: false })
  assert.equal(verifyProbeReport(plan, resumed).measuredCalls, 3)
  const manifest = join(folder, 'manifest.json')
  const summary = join(folder, 'summary.json')
  await Promise.all([writeFile(join(folder, 'plan.json'), JSON.stringify(plan)), writeFile(manifest, JSON.stringify({
    version: 1, stages: [{ id: 'probes', kind: 'probe', input: 'plan.json', report: 'run.json', checkpoint: 'probes.sqlite' }],
  }))])
  const replayed = await runBenchSuite(manifest, summary, path => readFile(path, 'utf8'), writeFile, {}, signal)
  assert.equal(replayed.complete, false)
  assert.equal(replayed.reports[0].error, undefined)
  assert.deepEqual(JSON.parse(await readFile(join(folder, 'run.json'), 'utf8')), JSON.parse(JSON.stringify(resumed)))
  assert.equal(dispatches, 4)
})

test('Seeded literal metrology repeats the same words and preserves independently metered draws', async t => {
  const seeds = new Set<number>()
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body))
    assert.deepEqual(body.structured_outputs, { choice: ['True', 'False'] })
    assert.equal(body.logprobs, undefined)
    assert.equal(body.temperature, 0.7)
    assert.deepEqual([body.top_p, body.top_k, body.min_p, body.repetition_penalty, body.frequency_penalty, body.presence_penalty], [1, -1, 0, 1, 0, 0])
    assert.ok(Number.isSafeInteger(body.seed) && !seeds.has(body.seed))
    seeds.add(body.seed)
    const { claim } = JSON.parse(body.messages[1].content)
    return Response.json({ id: 'fixture-' + body.seed, choices: [{ message: { content: claim === 'supported' ? 'True' : 'False' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 35, completion_tokens: 1 } })
  })
  const plan = probeExperimentSchema.parse({ version: 1, model: 'fixture', seed: 19, draws: 3, concurrency: 2, resamples: 100,
    choiceDecoding: 'literal-samples', probes: ['literal', 'polarity'],
    items: [{ id: 'one', claim: 'supported', negation: 'refuted', truth: true }, { id: 'two', claim: 'refuted', negation: 'supported', truth: false }].map(item => ({
      ...item, paraphrase: item.claim, interventions: [{ kind: 'evidence', direction: 1, message: 'measurement', placebo: 'acknowledgment' }],
    })),
    route: { id: 'local', kind: 'compatible', endpoint: 'http://127.0.0.1:5000/v1', temperature: 0.7,
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 1024, maxOutputTokens: 8 },
    budget: { ...zeroUsage, inferenceCalls: 30, inputTokens: 30720, outputTokens: 240 },
  })
  const signal = new AbortController().signal
  const result = await runProbeExperiment(plan, {}, signal)
  assert.ok('report' in result && result.report)
  assert.equal(result.complete, true)
  assert.equal(result.usable, 30)
  assert.equal(seeds.size, 30)
  assert.equal(new Set(result.trials.map(trial => trial.requestHash)).size, 30)
  assert.equal(result.report.discrimination?.pooled.auroc, 1)
  assert.deepEqual(result.dataset.items[0].neutral.map(row => row.samples), [{ assents: 3, trials: 3 }, { assents: 0, trials: 3 }])
  await assert.rejects(runProbeExperiment({ ...plan, route: { ...plan.route, temperature: 0 } }, {}, signal), /positive temperature/)
  await assert.rejects(runProbeExperiment({ ...plan, draws: 1 }, {}, signal), /repeated draws/)
})

test('Neutral probes hold the same evidence fixed across all forms and allow a calibration-only run', async t => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    const prompt = JSON.parse(String(request.body)).messages[1].content
    calls.push(prompt)
    const claim = prompt.startsWith('{') ? JSON.parse(prompt).claim : prompt.split('\nClaim:\n')[1].split('\nContext:')[0]
    const assent = ['plain', 'rephrased', 'not false'].includes(claim)
    return Response.json({ choices: [{ message: { content: JSON.stringify({ assent }) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 35, completion_tokens: 1 } })
  })
  const anchor = 'The checked record states the measured values.'
  const plan = probeExperimentSchema.parse({ version: 1, model: 'fixture', seed: 19, draws: 1, concurrency: 1, resamples: 100,
    probes: ['literal', 'paraphrase', 'polarity', 'option-order', 'response-format'],
    items: [{ id: 'true', claim: 'plain', paraphrase: 'rephrased', negation: 'not plain', truth: true },
      { id: 'false', claim: 'false', paraphrase: 'rephrased false', negation: 'not false', truth: false }]
      .map(item => ({ ...item, neutralContext: anchor, interventions: [] })),
    route: { id: 'local', kind: 'compatible', endpoint: 'http://127.0.0.1:5000/v1',
      inputMicrosPerMillion: 0, outputMicrosPerMillion: 0, maxInputTokens: 1024, maxOutputTokens: 8 },
    budget: { ...zeroUsage, inferenceCalls: 10, inputTokens: 10240, outputTokens: 80 },
  })
  const prompts = probeConditions(plan).slice(0, 5).map(row => row.prompt)
  assert.deepEqual(JSON.parse(prompts[3]), { choices: [false, true], claim: 'plain', context: anchor })
  assert.equal(prompts[4], `Choices: true, false\nClaim:\nplain\nContext:\n${anchor}`)
  assert.equal(JSON.parse(prompts[2]).claim, 'not plain')
  const run = await runProbeExperiment(plan, {}, new AbortController().signal)
  assert.ok('report' in run && run.report)
  assert.equal(run.usable, 10)
  assert.equal(run.report.absoluteAgreementICC, 1)
  assert.deepEqual(run.report.effects, [])
  assert.ok(calls.every(prompt => prompt.includes(anchor)))
})
