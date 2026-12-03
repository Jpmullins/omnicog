import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { canonicalJson, sha256Hex, verifyLedgerChain } from '../kernel/index.js'
import type { LedgerEntry, OrgEvent } from '../kernel/index.js'

const DB_FILE = 'orgs.sqlite'
const PUBKEY_FILE = 'org-signing.pub'
const LEDGER_DIR = 'org-ledgers'
const MANIFEST_FILE = 'backup-manifest.json'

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
  jsonlFiles: z.record(z.string().min(1), fileDigestSchema),
})
export type OrgBackupManifest = z.infer<typeof orgBackupManifestSchema>

export type OrgBackupResult = {
  backupDir: string
  manifestSha256: string
  manifest: OrgBackupManifest
}

async function assertRegularFile(filePath: string) {
  const info = await lstat(filePath)
  if (!info.isFile()) {
    throw new Error(`Expected a regular file at "${filePath}"; symlinks and directories are not allowed.`)
  }
  return info
}

async function hashRegularFile(filePath: string): Promise<{ bytes: number; sha256: string }> {
  const info = await assertRegularFile(filePath)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk)
  }
  return { bytes: info.size, sha256: hash.digest('hex') }
}

async function syncDirectory(dirPath: string): Promise<void> {
  const handle = await open(dirPath, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function publishAtomicDirectory<T>(targetDir: string, prepare: (stagingDir: string) => Promise<T>): Promise<T> {
  const absTarget = resolve(targetDir)
  const parent = dirname(absTarget)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(join(parent, '.omnicog-org-staging-'))
  try {
    await chmod(staging, 0o700)
    const result = await prepare(staging)
    await syncDirectory(staging)
    // Reserve destination atomically (fails with EEXIST if destination already exists!)
    await mkdir(absTarget, { mode: 0o700 })
    try {
      await rename(staging, absTarget)
    } catch (err) {
      await rmdir(absTarget).catch(() => undefined)
      throw err
    }
    await syncDirectory(parent)
    return result
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
}

function inspectAndVerifyDatabase(dbPath: string): Omit<OrgBackupManifest['database'], 'bytes' | 'sha256'> {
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
      ledgers.push({
        runId: r.run_id,
        entries: parsed.length,
        headHash: parsed.at(-1)?.entryHash ?? 'GENESIS',
      })
    }

    return { orgs, runs, events, crystals, precedents, ledgers }
  } finally {
    db.close()
  }
}

/**
 * Performs a hot, consistent online backup of an institutional store (`orgs.sqlite`,
 * verified JSONL audit ledgers, and public verification key — never exporting the private key!)
 * using Node 24's native SQLite online `backup()` API with atomic directory publication.
 */
export async function backupOrgStore(sourceDir: string, destinationDir: string): Promise<OrgBackupResult> {
  if (!isAbsolute(destinationDir)) {
    throw new Error('Backup destination must be an absolute path.')
  }
  const absSource = await realpath(sourceDir)
  const absDest = resolve(destinationDir)
  if (absDest === absSource || absDest.startsWith(absSource + sep)) {
    throw new Error('Backup destination cannot be inside the live store directory.')
  }
  const sourceDb = join(absSource, DB_FILE)
  await assertRegularFile(sourceDb)

  const manifest = await publishAtomicDirectory(absDest, async staging => {
    const stagedDb = join(staging, DB_FILE)
    const emptyHandle = await open(stagedDb, 'wx', 0o600)
    await emptyHandle.close()

    const reader = new DatabaseSync(sourceDb, { readOnly: true, timeout: 5_000 })
    try {
      await backup(reader, stagedDb)
    } finally {
      reader.close()
    }

    // Compact WAL into standalone DELETE-mode SQLite file for cold portability
    const compacted = new DatabaseSync(stagedDb)
    try {
      compacted.exec('PRAGMA journal_mode = DELETE;')
    } finally {
      compacted.close()
    }
    await chmod(stagedDb, 0o600)

    const dbSummary = inspectAndVerifyDatabase(stagedDb)
    const dbDigest = await hashRegularFile(stagedDb)

    // Copy public verification key if present (private key is intentionally NOT included in backups)
    let publicKey: { bytes: number; sha256: string } | undefined
    const sourcePub = join(absSource, PUBKEY_FILE)
    try {
      await assertRegularFile(sourcePub)
      const destPub = join(staging, PUBKEY_FILE)
      await copyFile(sourcePub, destPub)
      await chmod(destPub, 0o644)
      publicKey = await hashRegularFile(destPub)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }

    // Copy per-run JSONL ledgers if present
    const jsonlFiles: Record<string, { bytes: number; sha256: string }> = {}
    const sourceLedgers = join(absSource, LEDGER_DIR)
    try {
      const names = (await readdir(sourceLedgers)).filter(name => name.endsWith('.jsonl')).sort()
      if (names.length > 0) {
        const destLedgers = join(staging, LEDGER_DIR)
        await mkdir(destLedgers, { mode: 0o700 })
        for (const name of names) {
          if (name.includes('..') || name.includes('/') || name.includes('\\')) continue
          const srcFile = join(sourceLedgers, name)
          await assertRegularFile(srcFile)
          const dstFile = join(destLedgers, name)
          await copyFile(srcFile, dstFile)
          await chmod(dstFile, 0o600)
          jsonlFiles[name] = await hashRegularFile(dstFile)
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }

    const built = orgBackupManifestSchema.parse({
      version: 1,
      createdAt: Date.now(),
      database: { ...dbDigest, ...dbSummary },
      publicKey,
      jsonlFiles,
    })
    await writeFile(join(staging, MANIFEST_FILE), canonicalJson(built) + '\n', { flag: 'wx', mode: 0o600, flush: true })
    return built
  })

  return {
    backupDir: absDest,
    manifestSha256: sha256Hex(canonicalJson(manifest)),
    manifest,
  }
}

/**
 * Verifies every checksum, PRAGMA integrity_check, and SHA-256 ledger hash chain in a backup
 * before atomically restoring it into a fresh target directory.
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
  const manifestPath = join(absBackup, MANIFEST_FILE)
  const manifestInfo = await assertRegularFile(manifestPath)
  if (manifestInfo.size > 1_048_576) {
    throw new Error('Backup manifest exceeds maximum allowed size (1 MiB).')
  }
  const manifest = orgBackupManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')))
  const actualManifestSha = sha256Hex(canonicalJson(manifest))
  if (options.expectedManifestSha256 && options.expectedManifestSha256.toLowerCase() !== actualManifestSha) {
    throw new Error('Backup manifest SHA-256 does not match the supplied expectedManifestSha256.')
  }

  const absTarget = resolve(targetDir)
  await publishAtomicDirectory(absTarget, async staging => {
    // 1. Copy & verify SQLite database byte-for-byte + integrity_check + ledger chains
    const srcDb = join(absBackup, DB_FILE)
    const dstDb = join(staging, DB_FILE)
    await assertRegularFile(srcDb)
    await copyFile(srcDb, dstDb)
    await chmod(dstDb, 0o600)
    const actualDbDigest = await hashRegularFile(dstDb)
    if (actualDbDigest.bytes !== manifest.database.bytes || actualDbDigest.sha256 !== manifest.database.sha256) {
      throw new Error('Restored orgs.sqlite digest does not match backup manifest.')
    }
    const inspected = inspectAndVerifyDatabase(dstDb)
    if (canonicalJson(inspected.ledgers) !== canonicalJson(manifest.database.ledgers)) {
      throw new Error('Restored database ledger heads differ from backup manifest.')
    }

    // Clear any stale execution leases inside restored snapshot so the new service instance can acquire cleanly
    const cleanDb = new DatabaseSync(dstDb)
    try {
      const hasLeaseTable = cleanDb
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='org_executors'")
        .get()
      if (hasLeaseTable) cleanDb.exec('DELETE FROM org_executors;')
    } finally {
      cleanDb.close()
    }

    // 2. Copy & verify public key if listed
    if (manifest.publicKey) {
      const srcPub = join(absBackup, PUBKEY_FILE)
      const dstPub = join(staging, PUBKEY_FILE)
      await assertRegularFile(srcPub)
      await copyFile(srcPub, dstPub)
      await chmod(dstPub, 0o644)
      const pubDigest = await hashRegularFile(dstPub)
      if (pubDigest.bytes !== manifest.publicKey.bytes || pubDigest.sha256 !== manifest.publicKey.sha256) {
        throw new Error('Restored org-signing.pub digest does not match backup manifest.')
      }
    }

    // 3. Copy & verify every JSONL ledger listed in manifest
    const entries = Object.entries(manifest.jsonlFiles)
    if (entries.length > 0) {
      const dstLedgers = join(staging, LEDGER_DIR)
      await mkdir(dstLedgers, { mode: 0o700 })
      for (const [name, expected] of entries) {
        if (name.includes('..') || name.includes('/') || name.includes('\\')) {
          throw new Error(`Unsafe ledger filename in backup manifest: "${name}"`)
        }
        const srcFile = join(absBackup, LEDGER_DIR, name)
        const dstFile = join(dstLedgers, name)
        await assertRegularFile(srcFile)
        await copyFile(srcFile, dstFile)
        await chmod(dstFile, 0o600)
        const actual = await hashRegularFile(dstFile)
        if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
          throw new Error(`Restored ledger "${name}" digest does not match backup manifest.`)
        }
      }
    }
  })

  return {
    backupDir: absTarget,
    manifestSha256: actualManifestSha,
    manifest,
  }
}
