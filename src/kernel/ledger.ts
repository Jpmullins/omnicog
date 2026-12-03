import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { canonicalJson, sha256Hex } from './spec.js'
import type { OrgEvent } from './types.js'

export const GENESIS_HASH = '0'.repeat(64)

export type LedgerEntry = {
  seq: number
  runId: string
  at: number
  prevHash: string
  entryHash: string
  event: OrgEvent
}

export function computeEntryHash(runId: string, seq: number, prevHash: string, event: OrgEvent): string {
  return sha256Hex(runId + '|' + seq + '|' + prevHash + '|' + canonicalJson(event))
}

export function verifyLedgerChain(entries: readonly LedgerEntry[]): { valid: boolean; brokenAtSeq?: number; reason?: string } {
  let expectedPrev = GENESIS_HASH
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const expectedSeq = i + 1
    if (entry.seq !== expectedSeq) {
      return { valid: false, brokenAtSeq: entry.seq, reason: 'Sequence gap: expected ' + expectedSeq + ', got ' + entry.seq }
    }
    if (entry.prevHash !== expectedPrev) {
      return { valid: false, brokenAtSeq: entry.seq, reason: 'Broken prevHash link at seq ' + entry.seq }
    }
    const recomputed = computeEntryHash(entry.runId, entry.seq, entry.prevHash, entry.event)
    if (entry.entryHash !== recomputed) {
      return { valid: false, brokenAtSeq: entry.seq, reason: 'Tampered entryHash at seq ' + entry.seq }
    }
    expectedPrev = entry.entryHash
  }
  return { valid: true }
}

export type OtelGenAiRecord = {
  timestampUnixNano: string
  eventName: string
  attributes: Record<string, string | number | boolean>
}

export function exportOtelGenAi(entries: readonly LedgerEntry[]): OtelGenAiRecord[] {
  return entries.map(entry => {
    const attrs: Record<string, string | number | boolean> = {
      'cie.run.id': entry.runId,
      'cie.ledger.seq': entry.seq,
      'cie.ledger.entry_hash': entry.entryHash,
      'cie.event.type': entry.event.type,
    }
    if (entry.event.type === 'claim_submitted') {
      attrs['gen_ai.system'] = entry.event.inference.modelFamily
      attrs['gen_ai.request.model'] = entry.event.inference.modelSnapshot
      attrs['gen_ai.usage.input_tokens'] = entry.event.inference.inputTokens
      attrs['gen_ai.usage.output_tokens'] = entry.event.inference.outputTokens
      attrs['cie.usage.reasoning_tokens'] = entry.event.inference.reasoningTokens
      attrs['cie.usage.cost_usd'] = entry.event.inference.costUsd
      attrs['cie.claim.id'] = entry.event.claim.claimId
      attrs['cie.claim.stance'] = entry.event.claim.stance
    } else if (entry.event.type === 'evidence_recorded') {
      attrs['cie.evidence.id'] = entry.event.receipt.id
      attrs['cie.evidence.kind'] = entry.event.receipt.kind
      attrs['cie.evidence.passed'] = entry.event.receipt.passed
    } else if (entry.event.type === 'certificate_issued') {
      attrs['cie.certificate.verdict'] = entry.event.certificate.verdict
      attrs['cie.certificate.n_eff'] = entry.event.certificate.effectiveIndependentVotes
      attrs['cie.certificate.usd'] = entry.event.certificate.totalUsage.usd
    }
    return {
      timestampUnixNano: String(BigInt(entry.at) * 1_000_000n),
      eventName: 'cie.' + entry.event.type,
      attributes: attrs,
    }
  })
}

export class HashChainedLedger {
  private readonly db?: DatabaseSync
  private readonly jsonlPath?: string
  private readonly memoryEntries = new Map<string, LedgerEntry[]>()

  constructor(options: { sqlitePath?: string; jsonlPath?: string } = {}) {
    this.jsonlPath = options.jsonlPath
    if (this.jsonlPath) {
      mkdirSync(dirname(this.jsonlPath), { recursive: true })
    }
    if (options.sqlitePath) {
      mkdirSync(dirname(options.sqlitePath), { recursive: true })
      this.db = new DatabaseSync(options.sqlitePath)
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS org_events (
          run_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          at INTEGER NOT NULL,
          prev_hash TEXT NOT NULL,
          entry_hash TEXT NOT NULL,
          event_json TEXT NOT NULL,
          PRIMARY KEY (run_id, seq)
        );
        CREATE INDEX IF NOT EXISTS idx_org_events_run ON org_events(run_id, seq);
      `)
    }
  }

  append(runId: string, event: OrgEvent): LedgerEntry {
    const existing = this.readRun(runId)
    const last = existing.at(-1)
    const seq = (last?.seq ?? 0) + 1
    const prevHash = last?.entryHash ?? GENESIS_HASH
    const entryHash = computeEntryHash(runId, seq, prevHash, event)
    const entry: LedgerEntry = { seq, runId, at: event.at, prevHash, entryHash, event }

    if (this.db) {
      this.db
        .prepare('INSERT INTO org_events (run_id, seq, at, prev_hash, entry_hash, event_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(entry.runId, entry.seq, entry.at, entry.prevHash, entry.entryHash, JSON.stringify(entry.event))
    } else {
      const list = this.memoryEntries.get(runId) ?? []
      list.push(entry)
      this.memoryEntries.set(runId, list)
    }

    if (this.jsonlPath) {
      appendFileSync(this.jsonlPath, JSON.stringify(entry) + '\n', 'utf8')
    }
    return entry
  }

  readRun(runId: string): LedgerEntry[] {
    if (this.db) {
      const rows = this.db
        .prepare('SELECT seq, run_id, at, prev_hash, entry_hash, event_json FROM org_events WHERE run_id = ? ORDER BY seq ASC')
        .all(runId) as { seq: number; run_id: string; at: number; prev_hash: string; entry_hash: string; event_json: string }[]
      return rows.map(row => ({
        seq: row.seq,
        runId: row.run_id,
        at: row.at,
        prevHash: row.prev_hash,
        entryHash: row.entry_hash,
        event: JSON.parse(row.event_json) as OrgEvent,
      }))
    }
    return [...(this.memoryEntries.get(runId) ?? [])]
  }

  static readJsonl(jsonlPath: string, runId?: string): LedgerEntry[] {
    if (!existsSync(jsonlPath)) return []
    const raw = readFileSync(jsonlPath, 'utf8').trim()
    if (!raw) return []
    const entries = raw.split('\n').filter(Boolean).map(line => JSON.parse(line) as LedgerEntry)
    return runId ? entries.filter(e => e.runId === runId) : entries
  }

  close(): void {
    this.db?.close()
  }
}
