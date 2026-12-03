import type { DatabaseSync } from 'node:sqlite'

export const DEFAULT_ORG_LEASE_TTL_MS = 30_000

function assertValidTtl(ttlMs: number): void {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error('Execution lease TTL must be a finite positive number of milliseconds.')
  }
}

export function sqliteWriteTransaction<T>(db: DatabaseSync, operation: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = operation()
    db.exec('COMMIT')
    return result
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // SQLite may have already rolled back on constraint/busy failure
    }
    throw err
  }
}

/**
 * SQLite-backed execution write-fencing leases preventing split-brain dual execution
 * when multiple daemon processes point at the same institutional SQLite store.
 */
export class OrgExecutionLeases {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS org_executors (
        run_id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      ) STRICT;
    `)
  }

  acquire(runId: string, owner: string, ttlMs = DEFAULT_ORG_LEASE_TTL_MS, now = Date.now()): boolean {
    if (!runId || !owner) throw new Error('runId and owner are required to acquire an execution lease.')
    assertValidTtl(ttlMs)
    const res = this.db
      .prepare(`
        INSERT INTO org_executors (run_id, owner, expires_at)
        VALUES (?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          owner = excluded.owner,
          expires_at = excluded.expires_at
        WHERE org_executors.expires_at <= ? OR org_executors.owner = excluded.owner
      `)
      .run(runId, owner, Math.trunc(now + ttlMs), Math.trunc(now))
    return Number(res.changes) === 1
  }

  renew(runId: string, owner: string, ttlMs = DEFAULT_ORG_LEASE_TTL_MS, now = Date.now()): boolean {
    assertValidTtl(ttlMs)
    const res = this.db
      .prepare(`
        UPDATE org_executors
        SET expires_at = ?
        WHERE run_id = ? AND owner = ? AND expires_at > ?
      `)
      .run(Math.trunc(now + ttlMs), runId, owner, Math.trunc(now))
    return Number(res.changes) === 1
  }

  release(runId: string, owner: string): void {
    this.db.prepare('DELETE FROM org_executors WHERE run_id = ? AND owner = ?').run(runId, owner)
  }

  currentOwner(runId: string, now = Date.now()): string | undefined {
    const row = this.db
      .prepare('SELECT owner FROM org_executors WHERE run_id = ? AND expires_at > ?')
      .get(runId, Math.trunc(now)) as { owner?: string } | undefined
    return typeof row?.owner === 'string' ? row.owner : undefined
  }

  assertOwned(runId: string, owner: string, now = Date.now()): void {
    const holder = this.currentOwner(runId, now)
    if (holder !== owner) {
      throw new Error(
        holder
          ? `Execution lease for run "${runId}" is held by another active service instance ("${holder}").`
          : `Execution lease for run "${runId}" has expired or is not held by "${owner}".`,
      )
    }
  }
}
