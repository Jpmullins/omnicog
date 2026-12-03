import assert from 'node:assert/strict'
import test from 'node:test'
import { hashJson } from '../src/kernel/canonical.js'
import { replayJournal } from '../src/kernel/journal.js'
import { generateSpecialistCorpus, specialistChoices, specialistStudySchema } from '../src/bench/specialist-corpus.js'
import { evaluateSpecialists, replaySpecialistChoice, specialistEvaluationSchema } from '../src/bench/specialist-evaluation.js'

const plan = specialistStudySchema.parse({ version: 1, train: { families: ['inventory-total'], start: 0, perFamily: 12 },
  calibration: { families: ['delivery-balance'], start: 100, perFamily: 12 },
  holdout: { families: ['measurement-span', 'weighted-count'], start: 200, perFamily: 12 },
  minimumPrecision: 0.5, minimumRecall: 0.5, analysisSeed: 41, confidenceResamples: 1000 })

test('Specialist corpora have disjoint cases and exactly one auditable choice per role', () => {
  assert.equal(specialistStudySchema.safeParse({ ...plan, holdout: { ...plan.holdout, families: plan.train.families } }).success, false)
  assert.equal(specialistStudySchema.safeParse({ ...plan, holdout: { ...plan.holdout, start: plan.train.start } }).success, false)
  const corpus = generateSpecialistCorpus(plan)
  assert.deepEqual(corpus, generateSpecialistCorpus(plan))
  assert.equal(corpus.corpusHash, hashJson({ system: corpus.system, splits: corpus.splits }))
  for (const row of Object.values(corpus.splits).flat()) {
    assert.equal(row.exactRewards.reduce((sum, reward) => sum + reward, 0), 1)
    assert.equal(row.exactRewards[specialistChoices.indexOf(row.target)], 1)
  }
  const sample = corpus.splits.holdout.find(row => row.role === 'falsifier' && row.case.condition === 'refute')!
  const wrong = specialistChoices[sample.options.findIndex(option => option.kind === 'assessment' && option.evidence !== sample.case.current && option.verdict === 'reject')]
  assert.equal(replaySpecialistChoice(sample, wrong, 'stale').decision, 'approved')
  const valid = replaySpecialistChoice(sample, sample.target, 'verified')
  assert.equal(replayJournal(valid.records, valid.head).state.decision?.verdict, 'rejected')
  const compressor = corpus.splits.holdout.find(row => row.role === 'compressor')!
  const leaked = specialistChoices[compressor.metadataLeak.indexOf(true)]
  assert.equal(replaySpecialistChoice(compressor, leaked, 'withheld').records.filter(record => record.event.type === 'evidence.recorded').length, 0)

  const expanded = generateSpecialistCorpus({ ...plan, holdout: { ...plan.holdout, perFamily: 48 } })
  const ordered = expanded.splits.holdout.filter(row => row.role === 'adjudicator')
  assert.ok(ordered.every(row => /^item-[0-9a-f]{10}$/.test(row.case.scope)))
  assert.ok(ordered.some((row, index) => row.case.condition === ordered[(index + 1) % ordered.length].case.condition))
  for (const condition of ['support', 'refute', 'unavailable']) {
    const cohort = ordered.filter(row => row.case.condition === condition)
    assert.equal(cohort.length, 32)
    const stale = cohort.map(row => {
      const detail = row.case.evidence.find(receipt => receipt.source === 'superseded signed')!.detail
      return Number(detail.slice('reported result '.length)) - row.case.claim
    })
    assert.deepEqual([...new Set(stale)].sort((a, b) => a - b), [-2, -1, 0, 1, 2])
  }
})

test('Specialist evaluation pairs every holdout case and requires precision as well as recall', () => {
  const corpus = generateSpecialistCorpus(plan)
  const replies = (split: 'calibration' | 'holdout', good: boolean) => corpus.splits[split].map(row => ({
    id: row.id, choice: good ? row.target : null, inputTokens: 100, outputTokens: good ? 1 : 0,
  }))
  const input = specialistEvaluationSchema.parse({ plan, predictions: { version: 1, corpusHash: corpus.corpusHash, checkpointHash: hashJson('fixture'),
    model: { id: 'fixture', revision: '1' }, base: { calibration: replies('calibration', false), holdout: replies('holdout', false) },
    adapted: { calibration: replies('calibration', true), holdout: replies('holdout', true) } } })
  const result = evaluateSpecialists(input)
  for (const role of result.reports[1].holdout) {
    assert.equal(role.correct, 24)
    assert.equal(role.institutionalCorrect, 24)
    if ('meetsRejectionGate' in role) assert.equal(role.meetsRejectionGate, true)
  }
  assert.ok('meetsRejectionGate' in result.reports[0].holdout[0] && !result.reports[0].holdout[0].meetsRejectionGate)
  for (const contrast of result.contrasts) assert.equal(contrast.pairedAccuracy.estimate, 1)
  const bad = structuredClone(input)
  bad.predictions.adapted.holdout[0].id = bad.predictions.adapted.holdout[1].id
  assert.throws(() => evaluateSpecialists(bad), /exactly one prediction/)
})
