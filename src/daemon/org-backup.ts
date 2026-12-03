import { createHash } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { chmod, lstat, mkdir, mkdtemp, open, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { canonicalJson, sha256Hex, verifyLedgerChain } from '../kernel/index.js'
import type { LedgerEntry, OrgEvent } from '../kernel/index.js'

const DB_FILE = 'orgs.sqlite'
const PUBKEY_FILE = 'org-signing.pub'
const TRUSTED_KEYS_FILE = 'org-signing-trusted.json'
const LEDGER_DIR = 'org-ledgers'
const MANIFEST_FILE = 'backup-manifest.json'
const SAFE_JSONL_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}\.jsonl$/

const fileDigestSchema = z.strictObject({
  bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
})

const ledgerSummarySchema = z.strictObject({
  runId: z.string().min(1),
  entries: z.number().int().nonnegative(),
  headHash: z.string().min(1),
})

export const orgBackupManifestSchema = z.strictObject({
  version: z.literal(1),
  createdAt: z.number().int().min(0),
  database: fileDigestSchema.extend({
    orgs: z.number().int().nonnegative(),
    runs: z.number().int().nonnegative(),
    events: z.number().int().nonnegative(),
    crystals: z.number().int().nonnegative(),
    precedents: z.number().int().nonnegative(),
    ledgers: z.array(ledgerSummarySchema),
  }),
  publicKey: fileDigestSchema.optional(),
  trustedKeys: fileDigestSchema.optional(),
  jsonlFiles: z.record(z.string().regex(SAFE_JSONL_NAME), fileDigestSchema),
})
export type OrgBackupManifest = z.infer<typeof orgBackupManifestSchema>

export type OrgBackupResult = {
  backupDir: string
  manifestSha256: string
  manifest: OrgBackupManifest
}

const NOFOLLOW_READ = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)

async function resolveWithExistingAncestor(targetPath: string): Promise<string> {
  const abs = resolve(targetPath)
  const trailing: string[] = []
  let current = abs
  while (true) {
    try {
      const real = await realpath(current)
      return trailing.length === 0 ? real : join(real, ...trailing.reverse())
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') throw err
      const parent = dirname(current)
      if (parent === current) return abs
      trailing.push(current.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)))
      current = parent
    }
  }
}

async function readRegularNoFollow(filePath: string, maxBytes = 64 * 1024 * 1024): Promise<Buffer> {
  const handle = await open(filePath, NOFOLLOW_READ)
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) {
      throw new Error(`Expected a regular file at "${filePath}"; symlinks and directories are not allowed.`)
    }
    if (stat.size > maxBytes) {
      throw new Error(`File "${filePath}" exceeds safety limit (${maxBytes} bytes).`)
    }
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

async function hashFileNoFollow(filePath: string): Promise<{ bytes: number; sha256: string }> {
  const handle = await open(filePath, NOFOLLOW_READ)
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) {
      throw new Error(`Expected a regular file at "${filePath}"; symlinks and directories are not allowed.`)
    }
    const hash = createHash('sha256')
    const chunk = Buffer.allocUnsafe(65_536)
    let offset = 0
    while (offset < stat.size) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset)
      if (bytesRead === 0) break
      hash.update(chunk.subarray(0, bytesRead))
      offset += bytesRead
    }
    return { bytes: stat.size, sha256: hash.digest('hex') }
  } finally {
    await handle.close()
  }
}

async function copyFileNoFollowFsync(sourcePath: string, destPath: string, mode: number): Promise<{ bytes: number; sha256: string }> {
  const srcHandle = await open(sourcePath, NOFOLLOW_READ)
  try {
    const stat = await srcHandle.stat()
    if (!stat.isFile()) {
      throw new Error(`Expected a regular file at "${sourcePath}"; symlinks and directories are not allowed.`)
    }
    const dstHandle = await open(destPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, mode)
    try {
      const hash = createHash('sha256')
      const chunk = Buffer.allocUnsafe(65_536)
      let offset = 0
      while (offset < stat.size) {
        const { bytesRead } = await srcHandle.read(chunk, 0, chunk.length, offset)
        if (bytesRead === 0) break
        const slice = chunk.subarray(0, bytesRead)
        hash.update(slice)
        await dstHandle.write(slice, 0, bytesRead, offset)
        offset += bytesRead
      }
      await dstHandle.sync()
      await dstHandle.chmod(mode)
      return { bytes: stat.size, sha256: hash.digest('hex') }
    } finally {
      await dstHandle.close()
    }
  } finally {
    await srcHandle.close()
  }
}

async function writeFileFsync(filePath: string, content: string | Buffer, mode: number): Promise<{ bytes: number; sha256: string }> {
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
  const handle = await open(filePath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, mode)
  try {
    await handle.writeFile(buf)
    await handle.sync()
    await handle.chmod(mode)
  } finally {
    await handle.close()
  }
  return {
    bytes: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
  }
}

async function syncDirectory(dirPath: string): Promise<void> {
  const handle = await open(dirPath, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function assertRealDirectory(dirPath: string): Promise<void> {
  const info = await lstat(dirPath)
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error(`Expected a real directory at "${dirPath}"; symlinks are not allowed.`)
  }
}

async function publishAtomicDirectory<T>(targetDir: string, prepare: (stagingDir: string) => Promise<T>): Promise<T> {
  const absTarget = resolve(targetDir)
  // Refuse to overwrite any existing path (file, directory, or symlink) without creating an empty dir first!
  try {
    await lstat(absTarget)
    throw Object.assign(new Error(`Destination "${absTarget}" already exists; refusing to overwrite.`), { code: 'EEXIST' })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }

  const parent = dirname(absTarget)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(join(parent, '.omnicog-org-staging-'))
  try {
    await chmod(staging, 0o700)
    const result = await prepare(staging)
    await syncDirectory(staging)
    // Re-check destination absence right before single atomic rename (no observable empty directory window!)
    try {
      await lstat(absTarget)
      throw Object.assign(new Error(`Destination "${absTarget}" appeared concurrently; refusing to overwrite.`), { code: 'EEXIST' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    await rename(staging, absTarget)
    await syncDirectory(parent)
    return result
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
}

function inspectAndExtractDatabaseLedgers(dbPath: string): {
  summary: Omit<OrgBackupManifest['database'], 'bytes' | 'sha256'>
  entriesByRun: Map<string, LedgerEntry[]>
} {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    for (const row of db.prepare('PRAGMA integrity_check').iterate()) {
      const val = (row as { integrity_check?: string }).integrity_check
      if (val !== 'ok') {
        throw new Error('SQLite snapshot failed PRAGMA integrity_check: ' + String(val))
      }
    }
    const countOf = (table: string) => (db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number }).c
    const orgs = countOf('orgs')
    const runs = countOf('org_runs')
    const events = countOf('org_events')
    const crystals = countOf('org_crystals')
    const precedents = countOf('org_precedents')

    const runRows = db.prepare('SELECT DISTINCT run_id FROM org_events ORDER BY run_id ASC').all() as { run_id: string }[]
    const ledgers: { runId: string; entries: number; headHash: string }[] = []
    const entriesByRun = new Map<string, LedgerEntry[]>()
    for (const r of runRows) {
      const evRows = db
        .prepare('SELECT seq, run_id, at, prev_hash, entry_hash, event_json FROM org_events WHERE run_id = ? ORDER BY seq ASC')
        .all(r.run_id) as { seq: number; run_id: string; at: number; prev_hash: string; entry_hash: string; event_json: string }[]
      const parsed: LedgerEntry[] = evRows.map(e => ({
        seq: e.seq,
        runId: e.run_id,
        at: e.at,
        prevHash: e.prev_hash,
        entryHash: e.entry_hash,
        event: JSON.parse(e.event_json) as OrgEvent,
      }))
      const check = verifyLedgerChain(parsed)
      if (!check.valid) {
        throw new Error(`Ledger hash chain verification failed for run "${r.run_id}": ${check.reason ?? 'tampered'}`)
      }
      entriesByRun.set(r.run_id, parsed)
      ledgers.push({
        runId: r.run_id,
        entries: parsed.length,
        headHash: parsed.at(-1)?.entryHash ?? 'GENESIS',
      })
    }

    return {
      summary: { orgs, runs, events, crystals, precedents, ledgers },
      entriesByRun,
    }
  } finally {
    db.close()
  }
}

/**
 * Performs a hot, point-in-time consistent online backup of an institutional store (`orgs.sqlite`,
 * DB-derived verified JSONL audit ledgers, and public verification keys — never exporting private keys!)
 * using Node 24's native SQLite online `backup()` API with full fsync + atomic directory publication.
 */
export async function backupOrgStore(sourceDir: string, destinationDir: string): Promise<OrgBackupResult> {
  if (!isAbsolute(destinationDir)) {
    throw new Error('Backup destination must be an absolute path.')
  }
  const absSource = await realpath(sourceDir)
  const resolvedDest = await resolveWithExistingAncestor(destinationDir)
  if (resolvedDest === absSource || resolvedDest.startsWith(absSource + sep)) {
    throw new Error('Backup destination cannot be inside the live store directory.')
  }
  const sourceDb = join(absSource, DB_FILE)
  await hashFileNoFollow(sourceDb) // verifies regular non-symlink file

  const manifest = await publishAtomicDirectory(resolvedDest, async staging => {
    const stagedDb = join(staging, DB_FILE)
    const emptyHandle = await open(stagedDb, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600)
    await emptyHandle.close()

    const reader = new DatabaseSync(sourceDb, { readOnly: true, timeout: 5_000 })
    try {
      await backup(reader, stagedDb)
    } finally {
      reader.close()
    }

    // Compact WAL into standalone DELETE-mode SQLite file for cold portability and fsync
    const compacted = new DatabaseSync(stagedDb)
    try {
      compacted.exec('PRAGMA journal_mode = DELETE;')
    } finally {
      compacted.close()
    }
    const dbSyncHandle = await open(stagedDb, 'r+')
    try {
      await dbSyncHandle.sync()
      await dbSyncHandle.chmod(0o600)
    } finally {
      await dbSyncHandle.close()
    }

    const { summary: dbSummary, entriesByRun } = inspectAndExtractDatabaseLedgers(stagedDb)
    const dbDigest = await hashFileNoFollow(stagedDb)

    // Copy public verification key & trusted historical public keyring (private key is NEVER exported)
    let publicKey: { bytes: number; sha256: string } | undefined
    try {
      publicKey = await copyFileNoFollowFsync(join(absSource, PUBKEY_FILE), join(staging, PUBKEY_FILE), 0o644)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }

    let trustedKeys: { bytes: number; sha256: string } | undefined
    try {
      trustedKeys = await copyFileNoFollowFsync(join(absSource, TRUSTED_KEYS_FILE), join(staging, TRUSTED_KEYS_FILE), 0o644)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }

    // Materialize JSONL ledgers directly from the already-verified SQLite snapshot for exact point-in-time parity!
    const jsonlFiles: Record<string, { bytes: number; sha256: string }> = {}
    if (entriesByRun.size > 0) {
      const destLedgers = join(staging, LEDGER_DIR)
      await mkdir(destLedgers, { mode: 0o700 })
      for (const [runId, entries] of entriesByRun.entries()) {
        const fileName = runId + '.jsonl'
        if (!SAFE_JSONL_NAME.test(fileName)) {
          throw new Error(`Unsafe runId for JSONL ledger export: "${runId}"`)
        }
        const jsonlContent = entries.map(e => JSON.stringify(e)).join('\n') + '\n'
        jsonlFiles[fileName] = await writeFileFsync(join(destLedgers, fileName), jsonlContent, 0o600)
      }
      await syncDirectory(destLedgers)
    }

    const built = orgBackupManifestSchema.parse({
      version: 1,
      createdAt: Date.now(),
      database: { ...dbDigest, ...dbSummary },
      publicKey,
      trustedKeys,
      jsonlFiles,
    })
    await writeFileFsync(join(staging, MANIFEST_FILE), canonicalJson(built) + '\n', 0o600)
    return built
  })

  return {
    backupDir: resolvedDest,
    manifestSha256: sha256Hex(canonicalJson(manifest)),
    manifest,
  }
}

/**
 * Verifies every file checksum (`O_NOFOLLOW`), PRAGMA integrity_check, SHA-256 ledger hash chain,
 * and SQLite-to-JSONL head parity before atomically restoring into a fresh target directory.
 */
export async function restoreOrgStore(
  backupDir: string,
  targetDir: string,
  options: { expectedManifestSha256?: string } = {},
): Promise<OrgBackupResult> {
  if (!isAbsolute(targetDir)) {
    throw new Error('Restore target must be an absolute path.')
  }
  const absBackup = await realpath(backupDir)
  const resolvedTarget = await resolveWithExistingAncestor(targetDir)
  if (resolvedTarget === absBackup || resolvedTarget.startsWith(absBackup + sep)) {
    throw new Error('Restore target cannot be inside the backup directory.')
  }

  const manifestBuf = await readRegularNoFollow(join(absBackup, MANIFEST_FILE), 1_048_576)
  const manifest = orgBackupManifestSchema.parse(JSON.parse(manifestBuf.toString('utf8')))
  const actualManifestSha = sha256Hex(canonicalJson(manifest))
  if (options.expectedManifestSha256 && options.expectedManifestSha256.toLowerCase() !== actualManifestSha) {
    throw new Error('Backup manifest SHA-256 does not match the supplied expectedManifestSha256.')
  }

  await publishAtomicDirectory(resolvedTarget, async staging => {
    // 1. Copy & verify SQLite database byte-for-byte + integrity_check + ledger chains
    const dstDb = join(staging, DB_FILE)
    const actualDbDigest = await copyFileNoFollowFsync(join(absBackup, DB_FILE), dstDb, 0o600)
    if (actualDbDigest.bytes !== manifest.database.bytes || actualDbDigest.sha256 !== manifest.database.sha256) {
      throw new Error('Restored orgs.sqlite digest does not match backup manifest.')
    }
    const { summary: inspected } = inspectAndExtractDatabaseLedgers(dstDb)
    if (canonicalJson(inspected.ledgers) !== canonicalJson(manifest.database.ledgers)) {
      throw new Error('Restored database ledger heads differ from backup manifest.')
    }

    // Clear any stale execution leases inside restored snapshot and fsync
    const cleanDb = new DatabaseSync(dstDb)
    try {
      const hasLeaseTable = cleanDb
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='org_executors'")
        .get()
      if (hasLeaseTable) cleanDb.exec('DELETE FROM org_executors;')
    } finally {
      cleanDb.close()
    }
    const cleanHandle = await open(dstDb, 'r+')
    try { await cleanHandle.sync() } finally { await cleanHandle.close() }

    // 2. Copy & verify public keys if listed
    if (manifest.publicKey) {
      const pubDigest = await copyFileNoFollowFsync(join(absBackup, PUBKEY_FILE), join(staging, PUBKEY_FILE), 0o644)
      if (pubDigest.bytes !== manifest.publicKey.bytes || pubDigest.sha256 !== manifest.publicKey.sha256) {
        throw new Error('Restored org-signing.pub digest does not match backup manifest.')
      }
    }
    if (manifest.trustedKeys) {
      const tkDigest = await copyFileNoFollowFsync(join(absBackup, TRUSTED_KEYS_FILE), join(staging, TRUSTED_KEYS_FILE), 0o644)
      if (tkDigest.bytes !== manifest.trustedKeys.bytes || tkDigest.sha256 !== manifest.trustedKeys.sha256) {
        throw new Error('Restored org-signing-trusted.json digest does not match backup manifest.')
      }
    }

    // 3. Copy & verify every JSONL ledger listed in manifest (including hash-chain + DB head parity)
    const entries = Object.entries(manifest.jsonlFiles)
    if (entries.length > 0) {
      const srcLedgersDir = join(absBackup, LEDGER_DIR)
      await assertRealDirectory(srcLedgersDir)
      const dstLedgers = join(staging, LEDGER_DIR)
      await mkdir(dstLedgers, { mode: 0o700 })
      const dbHeads = new Map(inspected.ledgers.map(l => [l.runId, l.headHash]))
      for (const [name, expected] of entries) {
        if (!SAFE_JSONL_NAME.test(name)) {
          throw new Error(`Unsafe ledger filename in backup manifest: "${name}"`)
        }
        const dstFile = join(dstLedgers, name)
        const actual = await copyFileNoFollowFsync(join(srcLedgersDir, name), dstFile, 0o600)
        if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
          throw new Error(`Restored ledger "${name}" digest does not match backup manifest.`)
        }
        const parsedLines = (await readRegularNoFollow(dstFile))
          .toString('utf8')
          .split('\n')
          .filter(line => line.trim().length > 0)
          .map(line => JSON.parse(line) as LedgerEntry)
        const chainCheck = verifyLedgerChain(parsedLines)
        if (!chainCheck.valid) {
          throw new Error(`Restored JSONL ledger "${name}" failed chain verification: ${chainCheck.reason ?? 'tampered'}`)
        }
        const runId = name.slice(0, -'.jsonl'.length)
        const expectedHead = dbHeads.get(runId)
        if (expectedHead && parsedLines.at(-1)?.entryHash !== expectedHead) {
          throw new Error(`Restored JSONL ledger "${name}" head differs from SQLite snapshot.`)
        }
      }
      await syncDirectory(dstLedgers)
    }
  })

  return {
    backupDir: resolvedTarget,
    manifestSha256: actualManifestSha,
    manifest,
  }
}
