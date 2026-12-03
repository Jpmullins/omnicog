import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { contentHash } from '../src/kernel/canonical.js'
import { checkInput, organizationCheck } from '../src/runtime/org-checks.js'

test('The standard Node test reporter produces evidence the institution can verify', t => {
  const root = mkdtempSync(join(tmpdir(), 'omnicog-report-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'sample.test.mjs'), "import test from 'node:test'\ntest('sample', () => {})\ntest.skip('skipped', () => {})\n")
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  const text = execFileSync(process.execPath, ['--test', '--test-reporter=junit', 'sample.test.mjs'], { cwd: root, encoding: 'utf8', env })
  const result = checkInput({ ref: 'node-tests.xml', sha256: contentHash(text) }, text, [
    organizationCheck.parse({ id: 'tests', kind: 'junit-tests', minimumExecuted: 1 }),
  ])
  assert.equal(result[0].finding, 'supports')
  assert.match(result[0].summary, /1 executed tests, 0 failures, and 1 skipped tests/)
})

test('A pinned JUnit report distinguishes execution, skips and failure from missing evidence', () => {
  const check = organizationCheck.parse({ id: 'test-results', kind: 'junit-tests', minimumExecuted: 2 })
  const source = '<testsuites tests="3" failures="0" errors="0" skipped="1"><testsuite tests="3"><testcase name="first"/>' +
    '<testcase name="second"/><testcase name="third"><skipped/></testcase></testsuite></testsuites>'
  const pin = (text: string) => ({ ref: 'test-results.xml', sha256: contentHash(text) })
  const [evidence] = checkInput(pin(source), source, [check])
  assert.equal(evidence.finding, 'supports')
  assert.match(evidence.summary, /2 executed tests, 0 failures, and 1 skipped/)
  assert.deepEqual(checkInput(pin(source), source, [check])[0], evidence)
  const tooFew = source.replace('name="second"/>', 'name="second"><skipped/></testcase>').replace('skipped="1"', 'skipped="2"')
  assert.equal(checkInput(pin(tooFew), tooFew, [check])[0].finding, 'inconclusive')
  const failure = source.replace('name="second"/>', 'name="second"><failure/></testcase>').replace('failures="0"', 'failures="1"')
  assert.equal(checkInput(pin(failure), failure, [check])[0].finding, 'contradicts')
  assert.throws(() => checkInput(pin(source), failure, [check]), /pinned artifact/)
  const dishonest = source.replace('tests="3"', 'tests="4"')
  assert.throws(() => checkInput(pin(dishonest), dishonest, [check]), /counters disagree/)
  const unsupported = '<!DOCTYPE testsuites><testsuites/>'
  assert.throws(() => checkInput(pin(unsupported), unsupported, [check]), /document type/)
})

test('Pinned SARIF records distinguish measured findings from an incomplete analyzer invocation', () => {
  const check = organizationCheck.parse({ id: 'scan', kind: 'sarif-findings', maximumWarnings: 1 })
  const make = (results: object[], executionSuccessful = true) => JSON.stringify({
    version: '2.1.0', runs: [{ tool: { driver: { name: 'fixture checker' } }, results, invocations: [{ executionSuccessful }] }],
  })
  const checkReport = (text: string) => checkInput({ ref: 'findings.sarif', sha256: contentHash(text) }, text, [check])[0].finding
  assert.equal(checkReport(make([{ level: 'warning' }])), 'supports')
  assert.equal(checkReport(make([{ level: 'error' }, { level: 'note' }])), 'contradicts')
  assert.equal(checkReport(make([{}, {}])), 'contradicts')
  assert.equal(checkReport(make([], false)), 'inconclusive')
  assert.throws(() => checkReport(JSON.stringify({ version: '2.1.0', runs: [] })))
})

test('An npm engine receipt binds the exact release, declared range and manifest bytes', () => {
  const check = organizationCheck.parse({ id: 'node', kind: 'npm-node-engine-range', packageName: '@fixture/reader',
    packageVersion: '2.3.4', expectedRange: '^18.20.0 || >=20' })
  const manifest = { name: '@fixture/reader', version: '2.3.4' }
  const inspect = (data: object) => {
    const text = JSON.stringify(data)
    return checkInput({ ref: 'package.json', sha256: contentHash(text) }, text, [check])[0]
  }
  const declared = { ...manifest, engines: { node: ' ^18.20.0 || >=20 ' } }
  const receipt = inspect(declared)
  assert.equal(receipt.finding, 'supports')
  assert.equal(inspect({ ...declared, engines: { node: '^20.0.0' } }).finding, 'contradicts')
  assert.equal(inspect({ ...declared, engines: { node: 'soon' } }).finding, 'inconclusive')
  assert.equal(inspect({ ...declared, engines: { npm: '>=10' } }).finding, 'inconclusive')
  assert.equal(inspect(manifest).finding, 'inconclusive')
  assert.throws(() => inspect({ ...declared, version: '2.3.5' }), /checked package and release/)
  assert.notEqual(inspect({ ...declared, scripts: { prepare: 'exit 1' } }).sourceHash, receipt.sourceHash)
  assert.throws(() => organizationCheck.parse({ ...check, expectedRange: 'garbage' }), /valid Node.js version range/)
})
