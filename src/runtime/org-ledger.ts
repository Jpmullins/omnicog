import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { SQLOutputValue } from 'node:sqlite'
import { canonicalJson, hashJson } from '../kernel/canonical.js'
import { orgEventSchema } from '../kernel/events.js'
import { applyRecord, makeRecord, parseRecord, replayJournal } from '../kernel/journal.js'
import type { JournalRecord, JournalSnapshot } from '../kernel/journal.js'
import { identifier, timestamp } from '../kernel/spec.js'
import { inspectCalibrationSnapshot } from './org-calibration.js'

type AppendOptions = { run: string; command: string; expectedHead: string | null; event: unknown; at?: number; owner?: string }
type ControlLease = { run: string; owner: string }

export const orgExecutionLeaseMs = 30_000
export class ControlLeaseLost extends Error {
  constructor() { super('This control plane no longer holds the service lease.') }
}

function indexedRecord(run: string, row: Record<string, SQLOutputValue>): JournalRecord {
  const record = parseRecord(JSON.parse(String(row.record)))
  if (record.run !== run || record.sequence !== row.sequence || record.id !== row.command || record.hash !== row.hash) {
    throw new Error('The journal index does not match its record.')
  }
  return record
}

export function inspectLedgerSnapshot(database: DatabaseSync) {
  const digest = createHash('sha256')
  let runs = 0
  let events = 0
  let current: JournalSnapshot | undefined
  const commands = new Set<string>()
  const hasJobs = database.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'org_jobs' AND type = 'table'").get()
  const job = hasJobs && database.prepare('SELECT config_hash FROM org_jobs WHERE id = ?')

  function recordHead(snapshot: JournalSnapshot) {
    const { run, hash, sequence } = snapshot.head
    const admission = job && job.get(run)
    if (admission && admission.config_hash !== snapshot.state.configurationHash) {
      throw new Error('The saved job configuration does not match its journal.')
    }
    digest.update(canonicalJson({ run, hash, sequence }) + '\n')
    runs++
  }

  for (const row of database.prepare('SELECT run_id, sequence, command, hash, record FROM org_events ORDER BY run_id, sequence').iterate()) {
    const record = indexedRecord(String(row.run_id), row)
    if (current && current.head.run !== record.run) {
      recordHead(current)
      current = undefined
      commands.clear()
    }
    if (commands.has(record.id)) throw new Error('The journal contains a duplicate command ID.')
    commands.add(record.id)
    current = applyRecord(current, record)
    events++
  }
  if (current) recordHead(current)
  const jobs = hasJobs ? Number(database.prepare('SELECT count(*) AS count FROM org_jobs').get()?.count) : 0
  return { runs, events, jobs, journalHeads: digest.digest('hex'), ...inspectCalibrationSnapshot(database) }
}

export class OrgLedger {
  private readonly database: DatabaseSync
  private readonly cache = new Map<string, JournalSnapshot>()

  constructor(source: string | DatabaseSync, private readonly control?: ControlLease) {
    this.database = typeof source === 'string' ? new DatabaseSync(source) : source
    try {
      this.database.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS org_events (
          run_id TEXT NOT NULL,
          sequence INTEGER NOT NULL,
          command TEXT NOT NULL,
          hash TEXT NOT NULL,
          record TEXT NOT NULL,
          PRIMARY KEY (run_id, sequence),
          UNIQUE (run_id, command)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS org_executors (
          run_id TEXT PRIMARY KEY,
          owner TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        ) STRICT;
      `)
    } catch (error) {
      this.database.close()
      throw error
    }
  }

  close(): void {
    this.cache.clear()
    this.database.close()
  }

  acquire(run: string, owner: string): boolean {
    const acquire = () => {
      const now = Date.now()
      return this.database.prepare(`
        INSERT INTO org_executors VALUES (?, ?, ?) ON CONFLICT(run_id) DO UPDATE SET
          owner = excluded.owner, expires_at = excluded.expires_at WHERE org_executors.expires_at <= ?
      `).run(identifier.parse(run), identifier.parse(owner), now + orgExecutionLeaseMs, now).changes === 1
    }
    return this.control && (run !== this.control.run || owner !== this.control.owner) ? this.write(acquire) : acquire()
  }

  renew(run: string, owner: string): boolean {
    const renew = () => {
      const now = Date.now()
      return this.database.prepare('UPDATE org_executors SET expires_at = ? WHERE run_id = ? AND owner = ? AND expires_at > ?')
        .run(now + orgExecutionLeaseMs, run, owner, now).changes === 1
    }
    return this.control && (run !== this.control.run || owner !== this.control.owner) ? this.write(renew) : renew()
  }

  release(run: string, owner: string): void {
    this.database.prepare('DELETE FROM org_executors WHERE run_id = ? AND owner = ?').run(run, owner)
  }

  assertControlLease(): void {
    if (this.control && !this.database.prepare('SELECT 1 FROM org_executors WHERE run_id = ? AND owner = ? AND expires_at > ?')
      .get(this.control.run, this.control.owner, Date.now())) throw new ControlLeaseLost()
  }

  write<T>(operation: () => T): T {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      this.assertControlLease()
      const result = operation()
      this.database.exec('COMMIT')
      return result
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  append(options: AppendOptions): JournalRecord {
    const run = identifier.parse(options.run)
    const id = identifier.parse(options.command)
    const event = orgEventSchema.parse(options.event)
    const at = timestamp.parse(options.at ?? Date.now())
    const { record, next } = this.write(() => {
      const lease = this.database.prepare('SELECT owner FROM org_executors WHERE run_id = ? AND expires_at > ?')
        .get(run, Date.now())
      if (lease?.owner !== options.owner) throw new Error('This writer does not hold the execution lease.')
      const existing = this.database.prepare('SELECT record FROM org_events WHERE run_id = ? AND command = ?').get(run, id)
      if (existing) {
        const record = parseRecord(JSON.parse(String(existing.record)))
        const { hash, ...payload } = record
        if (hashJson(payload) !== hash || record.run !== run || record.id !== id) throw new Error('The stored command record is corrupt.')
        if (hashJson(record.event) !== hashJson(event)) throw new Error('This command ID was used for a different event.')
        return { record, next: undefined }
      }
      const snapshot = this.readState(run)
      const head = snapshot?.head
      if (options.expectedHead !== (head?.hash ?? null)) throw new Error('The journal head changed. Read the latest state and retry.')
      const record = makeRecord({
        version: 1, run, id, sequence: (head?.sequence ?? 0) + 1, at: Math.max(at, head?.at ?? 0), previous: head?.hash ?? null, event,
      })
      const next = applyRecord(snapshot, record)
      this.database.prepare('INSERT INTO org_events (run_id, sequence, command, hash, record) VALUES (?, ?, ?, ?, ?)')
        .run(run, record.sequence, id, record.hash, canonicalJson(record))
      return { record, next }
    })
    if (next) this.remember(run, next)
    return structuredClone(record)
  }

  load(run: string): JournalSnapshot | undefined {
    const snapshot = this.readState(identifier.parse(run))
    return snapshot && structuredClone(snapshot)
  }

  records(run: string, expectedHead?: string): JournalRecord[] {
    const records = this.readRecords(identifier.parse(run), 0, Number.MAX_SAFE_INTEGER)
    replayJournal(records, expectedHead)
    return records
  }

  export(run: string, expectedHead?: string): string {
    return this.records(run, expectedHead).map(canonicalJson).join('\n') + '\n'
  }

  restore(records: readonly JournalRecord[], expectedHead: string): JournalSnapshot {
    const snapshot = replayJournal(records, expectedHead)
    const { run, sequence } = snapshot.head
    const restored = this.write(() => {
      const current = this.readState(run)
      if (current) {
        const checkpoint = this.database.prepare('SELECT hash FROM org_events WHERE run_id = ? AND sequence = ?').get(run, sequence)
        if (checkpoint?.hash !== expectedHead) throw new Error('The destination run already has different history.')
        return current
      }
      if (this.database.prepare('SELECT owner FROM org_executors WHERE run_id = ? AND expires_at > ?').get(run, Date.now())) {
        throw new Error('An executor holds the destination run lease.')
      }
      const insert = this.database.prepare('INSERT INTO org_events (run_id, sequence, command, hash, record) VALUES (?, ?, ?, ?, ?)')
      for (const record of records) insert.run(run, record.sequence, record.id, record.hash, canonicalJson(record))
      return snapshot
    })
    this.remember(run, restored)
    return structuredClone(restored)
  }

  private remember(run: string, snapshot: JournalSnapshot) {
    this.cache.delete(run)
    if (this.cache.size >= 16) this.cache.delete(this.cache.keys().next().value!)
    this.cache.set(run, snapshot)
  }

  private readState(run: string): JournalSnapshot | undefined {
    const latest = this.database.prepare('SELECT sequence, hash FROM org_events WHERE run_id = ? ORDER BY sequence DESC LIMIT 1').get(run)
    if (!latest) return undefined
    const sequence = Number(latest.sequence)
    let snapshot = this.cache.get(run)
    if (snapshot?.head.sequence === sequence && snapshot.head.hash === latest.hash) return snapshot
    if (snapshot && snapshot.head.sequence >= sequence) snapshot = undefined
    if (snapshot) {
      const cached = this.database.prepare('SELECT hash FROM org_events WHERE run_id = ? AND sequence = ?').get(run, snapshot.head.sequence)
      if (cached?.hash !== snapshot.head.hash) snapshot = undefined
    }
    const records = this.readRecords(run, snapshot?.head.sequence ?? 0, sequence)
    for (const record of records) snapshot = applyRecord(snapshot, record)
    if (!snapshot || snapshot.head.sequence !== sequence || snapshot.head.hash !== latest.hash) {
      throw new Error('The journal head failed verification.')
    }
    this.remember(run, snapshot)
    return snapshot
  }

  private readRecords(run: string, after: number, through: number): JournalRecord[] {
    return this.database.prepare(`
      SELECT sequence, command, hash, record FROM org_events WHERE run_id = ? AND sequence > ? AND sequence <= ? ORDER BY sequence
    `).all(run, after, through).map(row => indexedRecord(run, row))
  }
}
