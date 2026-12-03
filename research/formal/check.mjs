import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const jar = resolve(process.argv[2] ?? '')
const expectedDigest = '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88'
assert.ok(process.argv[2], 'Supply the path to tla2tools.jar from the v1.7.4 release.')
assert.equal(createHash('sha256').update(readFileSync(jar)).digest('hex'), expectedDigest, 'The TLC jar does not match the pinned release.')

const specification = readFileSync(new URL('Institution.tla', import.meta.url), 'utf8')
const configuration = readFileSync(new URL('Institution.cfg', import.meta.url), 'utf8')
const workspace = mkdtempSync(join(tmpdir(), 'omnicog-institution-tlc-'))

function run(name, module, config, expected) {
  const cwd = join(workspace, name)
  mkdirSync(cwd)
  writeFileSync(join(cwd, 'Institution.tla'), module)
  writeFileSync(join(cwd, 'Institution.cfg'), config)
  const result = spawnSync('java', ['-XX:+UseParallelGC', '-Xmx768m', '-jar', jar, '-workers', '2', 'Institution.tla'], {
    cwd, encoding: 'utf8', timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (expected) {
    assert.notEqual(result.status, 0, name + '\n' + result.stdout)
    assert.match(result.stdout, expected, name + '\n' + result.stdout + result.stderr)
    console.log(name + ' produced the expected counterexample.')
    return
  }
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /Model checking completed\. No error has been found/)
  console.log(result.stdout.match(/\d+ states generated, \d+ distinct states found, 0 states left on queue\./)?.[0] ?? result.stdout)
}

try {
  run('registered-model', specification, configuration)
  run('degraded-decision-reachability', specification, configuration + '\nINVARIANT NoDegradedDecision\n',
    /Invariant NoDegradedDecision is violated/)

  const unguardedClose = specification.replace('/\\ status = "running" /\\ FinishedPhase', '/\\ status = "running"')
  assert.notEqual(unguardedClose, specification)
  run('unsettled-phase-closure', unguardedClose, configuration, /(?:Invariant CompleteNeedsReports is violated|Temporal properties were violated)/)

  const unqualifiedFallback = specification.replace('            /\\ Approvals \\cup Unavailable = Reviewers\n', '')
  assert.notEqual(unqualifiedFallback, specification)
  run('unqualified-degraded-approval', unqualifiedFallback, configuration, /Invariant ApprovalSafety is violated/)
} finally { rmSync(workspace, { recursive: true, force: true }) }
