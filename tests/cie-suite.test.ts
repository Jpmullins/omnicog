import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { hashJson } from '../src/kernel/canonical.js'
import { zeroUsage } from '../src/kernel/spec.js'

test('The public CLI compiles an Antigravity charter and runs a pinned benchmark manifest', { timeout: 45_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'omnicog-cie-suite-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('../src/daemon/cli.js', import.meta.url))
  const run = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [cli, ...args], {
    cwd: root, timeout: 15_000, signal: t.signal,
  })).stdout)
  const save = (path: string, object: unknown) => writeFile(join(root, path), JSON.stringify(object))
  const read = async (path: string) => JSON.parse(await readFile(join(root, path), 'utf8'))
  const library = await run('org', 'charters')
  const institute = library.find((data: { id: string }) => data.id === 'living-research-institute')
  assert.equal(library.length, 3)
  const plan = {
    version: 1, archetype: institute.id,
    bindings: Object.fromEntries(institute.requiredBindings.map((role: { id: string }) => [role.id, { route: 'local', family: role.id, model: 'fixture' }])),
    budget: { ...zeroUsage, inferenceCalls: 5, inputTokens: 20480, outputTokens: 960, toolCalls: 1 },
    viability: { phaseFailureLimit: 1, burn: { unit: 'inputTokens', basisPoints: 8000 } },
  }
  await save('charter.json', plan)
  const compiled = await run('org', 'charters', '--input', 'charter.json', '--report', 'spec.json')
  const spec = await read('spec.json')
  assert.equal(hashJson(spec), compiled.specHash)
  assert.deepEqual(spec.phases.map((phase: { kind: string }) => phase.kind), ['draft', 'review', 'falsify'])
  assert.deepEqual(spec.phases.map((phase: { visibility: string }) => phase.visibility), ['self-only', 'anonymized-claims', 'evidence-only'])
  assert.equal(spec.adjudication.humanReview, 'nonapproval')
  assert.equal(spec.adjudication.minimumFamilies, 2)
  assert.deepEqual(spec.viability, { phaseFailureLimit: 1, burn: { unit: 'inputTokens', basisPoints: 8000 } })

  await save('packet-charter.json', { ...plan, checkedEvidenceHandoff: true })
  await run('org', 'charters', '--input', 'packet-charter.json', '--report', 'packet-spec.json')
  assert.deepEqual((await read('packet-spec.json')).phases.map((phase: { visibility: string }) => phase.visibility),
    ['self-only', 'evidence-packets', 'evidence-packets'])

  await save('scaling.json', {
    version: 1, axis: 'cost-micros', reference: { cost: 10, quality: 0 },
    single: [{ cost: 4, quality: 0.6, condition: 'single' }],
    shadow: [{ cost: 5, quality: 0.8, condition: 'shadow' }],
    institution: [{ cost: 3, quality: 0.8, condition: 'institution' }],
  })
  const candidates = [hashJson(spec), hashJson({ ...spec, id: 'alternative' })]
  await save('training.json', {
    version: 1, featureProfile: hashJson('synthetic-workload-feature'), candidates, minimumEpisodes: 3, shrinkage: 1,
    episodes: [1, 2, 3].map(index => ({ id: hashJson(index), workload: 'development', contexts: [{
      context: 'standard', losses: candidates.map((specHash, index) => ({ specHash, lossMilli: index })),
    }] })),
  })
  await save('suite.json', { version: 1, stages: [
    { id: 'scaling', kind: 'scaling', input: 'scaling.json', report: 'scaling-report.json' },
    { id: 'fit', kind: 'fit-compiler', input: 'training.json', report: 'fit-report.json' },
  ] })
  assert.equal((await run('bench', '--manifest', 'suite.json', '--report', 'summary.json')).complete, true)
  const result = await read('summary.json')
  const report = await read('scaling-report.json')
  assert.equal(result.reports[0].reportHash, hashJson(report))
  assert.equal(result.reports[0].inputHash, hashJson(await read('scaling.json')))
  assert.ok(report.institutionalExpansion > 0)
  const policyReport = await read('fit-report.json')
  assert.equal(result.reports[1].reportHash, hashJson(policyReport))
  assert.equal(policyReport.policyHash, hashJson(policyReport.policy))
  assert.deepEqual(policyReport.policy.profiles[0].ranking, candidates)
  await assert.rejects(run('bench', '--manifest', 'suite.json', '--report', 'summary.json'), /new report paths/)
})
