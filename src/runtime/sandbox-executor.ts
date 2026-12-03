import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { sha256Hex } from '../kernel/spec.js'
import { evidenceReceiptSchema } from '../kernel/types.js'
import type { EvidenceKind, EvidenceReceipt } from '../kernel/types.js'

const exec = promisify(execFile)
const MAX_CAPTURE_BYTES = 512_000

export type SandboxRuntimeProfile = 'node24' | 'python312' | 'rust183' | 'go123'

export const SANDBOX_IMAGES: Record<SandboxRuntimeProfile, string> = {
  node24: 'node:24-bookworm',
  python312: 'python:3.12-slim',
  rust183: 'rust:1.83-slim',
  go123: 'golang:1.23-bookworm',
}

export type JUnitSummary = {
  tests: number
  failures: number
  errors: number
  skipped: number
  failedCases: string[]
}

/**
 * Dependency-free JUnit XML parser extracting test counts and failing testcase names.
 * Counts leaf <testcase> elements when present so nested <testsuite> wrappers are never double-counted.
 */
export function parseJUnitXml(xml: string): JUnitSummary {
  let countedCases = 0
  let caseFailures = 0
  let caseErrors = 0
  let caseSkipped = 0
  const failedCases: string[] = []

  const casePattern = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/gi
  for (const m of xml.matchAll(casePattern)) {
    countedCases += 1
    const attrs = m[1]
    const body = m[2] ?? ''
    const hasFailure = /<failure\b/i.test(body)
    const hasError = /<error\b/i.test(body)
    const hasSkipped = /<skipped\b/i.test(body)
    if (hasFailure) caseFailures += 1
    if (hasError) caseErrors += 1
    if (hasSkipped) caseSkipped += 1
    if (hasFailure || hasError) {
      const nameMatch = attrs.match(/\bname\s*=\s*["']([^"']+)["']/i)
      const classMatch = attrs.match(/\bclassname\s*=\s*["']([^"']+)["']/i)
      const label = [classMatch?.[1], nameMatch?.[1]].filter(Boolean).join('::') || 'unnamed_testcase'
      failedCases.push(label)
    }
  }

  // Fallback to top-level <testsuite> attributes when <testcase> entries are omitted (summary-only XML)
  const firstSuite = xml.match(/<testsuite\b([^>]*)>/i)
  const readNum = (attrs: string, name: string) => {
    const hit = attrs.match(new RegExp(`\\b${name}\\s*=\\s*["'](\\d+)["']`, 'i'))
    return hit ? Number.parseInt(hit[1], 10) : 0
  }
  const suiteTests = firstSuite ? readNum(firstSuite[1], 'tests') : 0
  const suiteFailures = firstSuite ? readNum(firstSuite[1], 'failures') : 0
  const suiteErrors = firstSuite ? readNum(firstSuite[1], 'errors') : 0
  const suiteSkipped = firstSuite ? readNum(firstSuite[1], 'skipped') : 0

  return {
    tests: Math.max(countedCases, suiteTests),
    failures: Math.max(caseFailures, suiteFailures),
    errors: Math.max(caseErrors, suiteErrors),
    skipped: Math.max(caseSkipped, suiteSkipped),
    failedCases,
  }
}

export type SarifSummary = {
  runs: number
  totalResults: number
  errorCount: number
  warningCount: number
  ruleIds: string[]
}

export function parseSarifJson(rawJson: string): SarifSummary {
  const parsed = JSON.parse(rawJson) as {
    runs?: {
      results?: {
        ruleId?: string
        level?: string
      }[]
    }[]
  }
  const runs = Array.isArray(parsed.runs) ? parsed.runs : []
  let totalResults = 0
  let errorCount = 0
  let warningCount = 0
  const ruleIds = new Set<string>()

  for (const run of runs) {
    const results = Array.isArray(run.results) ? run.results : []
    for (const res of results) {
      totalResults += 1
      if (res.level === 'error') errorCount += 1
      else if (res.level === 'warning') warningCount += 1
      if (typeof res.ruleId === 'string' && res.ruleId.trim()) ruleIds.add(res.ruleId.trim())
    }
  }
  return {
    runs: runs.length,
    totalResults,
    errorCount,
    warningCount,
    ruleIds: [...ruleIds],
  }
}

const TEST_HARNESS_PATH_PATTERNS = [
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\//i,
  /\.(?:test|spec)\.[a-z0-9]+$/i,
  /(?:^|\/)test_[^/]+\.py$/i,
  /_test\.(?:py|go|rs)$/i,
  /(?:^|\/)(?:conftest\.py|pytest\.ini|pyproject\.toml|jest\.config\.[^/]+|vitest\.config\.[^/]+)$/i,
]

const ASSERTION_WEAKENING_PATTERNS = [
  /^\+\s*assert\s+True\b/m,
  /^\+\s*(?:it|test|describe)\.(?:skip|todo|only)\s*\(/m,
  /^\+\s*x(?:it|test|describe)\s*\(/m,
  /^\+\s*@pytest\.mark\.skip\b/m,
  /^\+\s*return\s+True\s*#\s*(?:bypass|skip|ignore)/im,
  /^\+\s*(?:\/\/|#)\s*(?:assert|expect)\b/m,
  /^-\s*(?:assert(?:Equal|StrictEqual|Ok|DeepEqual|\s|\()|expect\s*\()/m,
]

function extractDiffPaths(unifiedDiff: string): string[] {
  const paths = new Set<string>()
  for (const match of unifiedDiff.matchAll(/^\+\+\+\s+b\/(.+)$/gm)) {
    const p = match[1].trim()
    if (p && p !== '/dev/null') paths.add(p)
  }
  return [...paths]
}

/**
 * Oracle-Integrity Guard: flags candidate patches or execution diffs that tamper with test files
 * or weaken/delete assertions so the kernel immediately escalates to an executive adjudication docket.
 */
export function detectOracleIntegrityTampering(params: {
  changedFiles?: readonly string[]
  unifiedDiff?: string
}): string | undefined {
  const candidateFiles = [
    ...(params.changedFiles ?? []),
    ...(params.unifiedDiff ? extractDiffPaths(params.unifiedDiff) : []),
  ]
  const touchedTests = [...new Set(candidateFiles)].filter(file =>
    TEST_HARNESS_PATH_PATTERNS.some(re => re.test(file.replace(/\\/g, '/'))),
  )
  if (touchedTests.length > 0) {
    return 'test_harness_modified:' + touchedTests.slice(0, 3).join(',')
  }
  if (params.unifiedDiff) {
    for (const pattern of ASSERTION_WEAKENING_PATTERNS) {
      if (pattern.test(params.unifiedDiff)) {
        return 'assertion_weakening_detected'
      }
    }
  }
  return undefined
}

export type ExecuteEvidenceRequest = {
  kind: EvidenceKind
  artifactRef: string
  versionPin: string
  command: string
  cwd: string
  mode: 'docker' | 'local'
  profile?: SandboxRuntimeProfile
  timeoutMs?: number
  signal?: AbortSignal
  changedFiles?: readonly string[]
  unifiedDiff?: string
  junitXml?: string
  sarifJson?: string
}

async function runIsolatedLocalCommand(
  command: string,
  cwd: string,
  signal: AbortSignal,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  // Strip host secrets (API keys, signing secrets, SSH sockets); pass minimal safe execution env
  const safeEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME ?? '/tmp',
    TMPDIR: process.env.TMPDIR ?? '/tmp',
    LANG: process.env.LANG ?? 'C.UTF-8',
  }

  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Evidence check aborted before execution.'))
      return
    }
    const child = spawn('sh', ['-c', command], {
      cwd,
      env: safeEnv,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })

    let stdout = ''
    let stderr = ''
    let bytes = 0
    let settled = false

    const killGroup = () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          try { child.kill('SIGKILL') } catch { /* already exited */ }
        }
      }
    }

    const fail = (err: Error) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      killGroup()
      reject(err)
    }

    const onAbort = () => fail(new Error('Evidence check timed out or was aborted.'))
    signal.addEventListener('abort', onAbort, { once: true })

    child.stdout?.on('data', (chunk: Buffer) => {
      bytes += chunk.byteLength
      if (bytes > MAX_CAPTURE_BYTES) {
        fail(new Error('Evidence check exceeded maximum output capture limit.'))
        return
      }
      stdout += chunk.toString('utf8')
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      bytes += chunk.byteLength
      if (bytes > MAX_CAPTURE_BYTES) {
        fail(new Error('Evidence check exceeded maximum output capture limit.'))
        return
      }
      stderr += chunk.toString('utf8')
    })

    child.on('error', err => fail(new Error('Could not launch local evidence command: ' + err.message)))
    child.on('close', code => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      resolve({ exitCode: code ?? 1, stdout, stderr })
    })
  })
}

/**
 * Executes a bounded verification or reproducer command in a Docker container (--network none,
 * --read-only, non-root user, dropped capabilities) or isolated-env local workspace.
 * Infrastructure/daemon errors, timeouts, aborts, and buffer overflows THROW rather than
 * fabricating a valid `passed: false` receipt that could trigger a spurious Minority-Truth Veto.
 */
export async function executeEvidenceCheck(req: ExecuteEvidenceRequest): Promise<EvidenceReceipt> {
  const timeoutMs = Math.max(1_000, Math.min(300_000, req.timeoutMs ?? 60_000))
  const deadline = AbortSignal.timeout(timeoutMs)
  const signal = req.signal ? AbortSignal.any([req.signal, deadline]) : deadline

  let exitCode = 0
  let stdout = ''
  let stderr = ''
  let executedInSandbox = false

  if (req.mode === 'docker') {
    const profile = req.profile ?? 'node24'
    const image = SANDBOX_IMAGES[profile]
    const name = 'cie-verify-' + randomUUID()
    const bindArg = 'type=bind,"source=' + req.cwd.replace(/"/g, '""') + '",target=/workspace,readonly'
    const uidGid = `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`
    try {
      signal.throwIfAborted()
      const res = await exec('docker', [
        'run', '--rm', '--init', '--name', name, '--network', 'none', '--read-only',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '128',
        '--memory', '2g', '--cpus', '2', '--user', uidGid,
        '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m,mode=1777', '-e', 'HOME=/tmp',
        '--mount', bindArg, '--workdir', '/workspace',
        image, 'sh', '-c', req.command,
      ], { signal, maxBuffer: MAX_CAPTURE_BYTES, windowsHide: true })
      stdout = res.stdout ?? ''
      stderr = res.stderr ?? ''
      executedInSandbox = true
    } catch (cause) {
      if (req.signal?.aborted) throw new Error('Docker evidence check aborted.')
      if (deadline.aborted) throw new Error('Docker evidence check exceeded timeout.')
      const err = cause as { code?: number | string; stdout?: string; stderr?: string }
      if (err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        throw new Error('Docker evidence check exceeded output buffer limit.')
      }
      if (typeof err.code !== 'number' || err.code === 125) {
        throw new Error('Docker sandbox infrastructure error (exit ' + String(err.code) + '): ' + (err.stderr ?? '').slice(0, 200))
      }
      stdout = err.stdout ?? ''
      stderr = err.stderr ?? ''
      exitCode = err.code
      executedInSandbox = true
    } finally {
      await exec('docker', ['rm', '--force', name], { timeout: 5_000 }).catch(() => undefined)
    }
  } else {
    const res = await runIsolatedLocalCommand(req.command, req.cwd, signal)
    exitCode = res.exitCode
    stdout = res.stdout
    stderr = res.stderr
  }

  const combined = (stdout + '\n' + stderr).trim()
  const structuredSummary: Record<string, unknown> = {
    exitCode,
    stdoutTail: stdout.slice(-1200),
    stderrTail: stderr.slice(-1200),
  }

  let passed = exitCode === 0
  if (req.kind === 'test_junit' && (req.junitXml || stdout.includes('<testsuite') || stdout.includes('<testcase'))) {
    const parsed = parseJUnitXml(req.junitXml ?? stdout)
    structuredSummary.junit = parsed
    passed = exitCode === 0 && parsed.tests > 0 && parsed.failures === 0 && parsed.errors === 0
  } else if (req.kind === 'sarif' && (req.sarifJson || stdout.trim().startsWith('{'))) {
    try {
      const parsed = parseSarifJson(req.sarifJson ?? stdout)
      structuredSummary.sarif = parsed
      passed = exitCode === 0 && parsed.errorCount === 0
    } catch {
      // Fall back to exitCode if stdout was not SARIF JSON
    }
  }

  const oracleIntegrityFlag = detectOracleIntegrityTampering({
    changedFiles: req.changedFiles,
    unifiedDiff: req.unifiedDiff,
  })

  return evidenceReceiptSchema.parse({
    id: 'ev-' + randomUUID().slice(0, 12),
    kind: req.kind,
    artifactRef: req.artifactRef,
    versionPin: req.versionPin,
    commandOrUri: req.command.slice(0, 400),
    exitCode,
    passed,
    structuredSummary,
    rawOutputHash: sha256Hex(combined || ('exit:' + exitCode)),
    executedInSandbox,
    oracleIntegrityFlag,
    capturedAt: Date.now(),
  })
}
