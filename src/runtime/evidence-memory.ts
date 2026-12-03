import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { canonicalJson, hashJson } from '../kernel/canonical.js'
import { replayJournal } from '../kernel/journal.js'
import { artifactSchema, digest, identifier, summary, timestamp } from '../kernel/spec.js'
import type { ArtifactPin } from '../kernel/spec.js'
import { checkInput, csvTotalCheck } from './org-checks.js'

const claimSchema = z.strictObject({
  id: digest,
  organization: identifier,
  subject: identifier,
  predicate: z.literal('csv-integer-total'),
  column: z.string().min(1).max(120),
  value: z.string().regex(/^-?[0-9]+$/),
  artifact: artifactSchema,
  journalHead: digest,
  evidenceId: identifier,
  sourceHash: digest,
  recordedAt: timestamp,
  expiresAt: timestamp.optional(),
})
export type RememberedFact = z.infer<typeof claimSchema>
type Proof = {
  records: Iterable<unknown>
  expectedHead: string
  artifactText: string
  check: z.infer<typeof csvTotalCheck>
}

type Scope = { organization: string; subject: string }
const auditSchema = z.strictObject({
  organization: identifier, sequence: z.number().int().positive(), at: timestamp,
  previous: digest.nullable(), event: z.string().min(1).max(96), detail: z.unknown(), hash: digest,
})

function checkedProof(proof: Proof, finding: 'supports' | 'contradicts') {
  const { state, head } = replayJournal(proof.records, digest.parse(proof.expectedHead))
  const wanted = finding === 'supports' ? 'approved' : 'rejected'
  const check = csvTotalCheck.parse(proof.check)
  if (state.status !== 'complete' || state.decision?.verdict !== wanted || !state.decision.evidence.includes(check.id)) {
    throw new Error('The decision did not adopt the required verification receipt.')
  }
  const record = state.evidence.get(check.id)
  const [verified] = checkInput(state.artifact, proof.artifactText, [check])
  if (!record?.checked || verified.finding !== finding || canonicalJson(record.receipt) !== canonicalJson(verified)) {
    throw new Error('The evidence could not be independently reproduced from the pinned artifact.')
  }
  return { organization: state.spec.id, artifact: state.artifact, decisionAt: head.at, receipt: record.receipt, check }
}

export class EvidenceMemory {
  private readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    try {
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS org_memory_sources (
          organization TEXT NOT NULL,
          ref TEXT NOT NULL,
          digest TEXT NOT NULL,
          PRIMARY KEY (organization, ref)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS org_memory_claims (
          organization TEXT NOT NULL,
          id TEXT NOT NULL,
          subject TEXT NOT NULL,
          column_name TEXT NOT NULL,
          value TEXT NOT NULL,
          artifact_ref TEXT NOT NULL,
          artifact_hash TEXT NOT NULL,
          expires INTEGER,
          status TEXT NOT NULL CHECK (status IN ('current','contested','superseded','invalidated')),
          claim TEXT NOT NULL,
          PRIMARY KEY (organization, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS org_memory_subject ON org_memory_claims (organization, subject, column_name, status);
        CREATE INDEX IF NOT EXISTS org_memory_source ON org_memory_claims (organization, artifact_ref, artifact_hash);
        CREATE TABLE IF NOT EXISTS org_memory_audit (
          organization TEXT NOT NULL,
          sequence INTEGER NOT NULL,
          at INTEGER NOT NULL,
          hash TEXT NOT NULL,
          record TEXT NOT NULL,
          PRIMARY KEY (organization, sequence)
        ) STRICT;
      `)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close(): void { this.db.close() }

  remember(scope: Scope, proof: Proof, options: { now?: number; expiresAt?: number } = {}): RememberedFact {
    const organization = identifier.parse(scope.organization)
    const subject = identifier.parse(scope.subject)
    const recordedAt = timestamp.parse(options.now ?? Date.now())
    const verified = checkedProof(proof, 'supports')
    if (organization !== verified.organization) throw new Error('The run belongs to a different organization.')
    if (recordedAt < verified.decisionAt || (options.expiresAt !== undefined && options.expiresAt <= recordedAt)) {
      throw new Error('The memory record must follow the decision and have a future expiration.')
    }
    const body = {
      organization, subject, predicate: 'csv-integer-total' as const, column: verified.check.column,
      value: BigInt(verified.check.expected).toString(), artifact: verified.artifact, journalHead: proof.expectedHead,
      evidenceId: verified.receipt.id, sourceHash: verified.receipt.sourceHash,
    }
    const fact = claimSchema.parse({ ...body, id: hashJson(body), recordedAt, expiresAt: options.expiresAt })
    return this.transaction(() => {
      const prior = this.db.prepare('SELECT claim FROM org_memory_claims WHERE organization = ? AND id = ?').get(organization, fact.id)
      const source = this.source(organization, fact.artifact.ref)
      if (source !== undefined && source !== fact.artifact.sha256) throw new Error('Reconcile the source version before importing this result.')
      if (prior) return claimSchema.parse(JSON.parse(String(prior.claim)))
      if (source === undefined) this.setSource(organization, fact.artifact)

      const conflicts = this.db.prepare(`
        SELECT id FROM org_memory_claims WHERE organization = ? AND subject = ? AND column_name = ?
        AND (status = 'contested' OR (status = 'current' AND value <> ? AND (expires IS NULL OR expires > ?))) ORDER BY id
      `).all(organization, subject, fact.column, fact.value, recordedAt).map(row => String(row.id))
      const status = conflicts.length ? 'contested' : 'current'
      this.db.prepare(`
        INSERT INTO org_memory_claims (organization,id,subject,column_name,value,artifact_ref,artifact_hash,expires,status,claim)
        VALUES (?,?,?,?,?,?,?,?,?,?)
      `).run(organization, fact.id, subject, fact.column, fact.value, fact.artifact.ref, fact.artifact.sha256, fact.expiresAt ?? null,
        status, canonicalJson(fact))
      if (conflicts.length) {
        this.db.prepare(`
          UPDATE org_memory_claims SET status = 'contested' WHERE organization = ? AND subject = ? AND column_name = ?
          AND status = 'current' AND (expires IS NULL OR expires > ?)
        `).run(organization, subject, fact.column, recordedAt)
      }
      this.audit(organization, recordedAt, 'claim.remembered', { fact, status, conflicts })
      return fact
    })
  }

  reviseSource(organizationId: string, input: ArtifactPin, previousHash: string, now = Date.now()): number {
    const organization = identifier.parse(organizationId)
    const artifact = artifactSchema.parse(input)
    const previous = digest.parse(previousHash)
    timestamp.parse(now)
    return this.transaction(() => {
      const current = this.source(organization, artifact.ref)
      if (current === artifact.sha256) return 0
      if (current !== previous) throw new Error('The recorded source changed. Read the latest revision before updating it.')
      this.setSource(organization, artifact)
      const obsolete = this.db.prepare(`
        UPDATE org_memory_claims SET status = 'invalidated' WHERE organization = ? AND artifact_ref = ? AND artifact_hash = ?
        AND status IN ('current','contested') RETURNING id
      `).all(organization, artifact.ref, previous).map(row => String(row.id)).sort()
      this.audit(organization, now, 'source.revised', { artifact, previous, invalidated: obsolete })
      return obsolete.length
    })
  }

  challenge(scope: Scope, proof: Proof, now = Date.now()): number {
    const organization = identifier.parse(scope.organization)
    const subject = identifier.parse(scope.subject)
    timestamp.parse(now)
    const verified = checkedProof(proof, 'contradicts')
    if (verified.organization !== organization) throw new Error('The run belongs to a different organization.')
    if (now < verified.decisionAt) throw new Error('The challenge must follow the recorded decision.')
    return this.transaction(() => {
      const affected = this.db.prepare(`
        UPDATE org_memory_claims SET status = 'contested'
        WHERE organization = ? AND subject = ? AND column_name = ? AND value = ? AND status = 'current'
        AND (expires IS NULL OR expires > ?) RETURNING id
      `).all(organization, subject, verified.check.column, BigInt(verified.check.expected).toString(), now)
        .map(row => String(row.id)).sort()
      if (affected.length) this.audit(organization, now, 'claim.challenged', {
        subject, artifact: verified.artifact, receipt: verified.receipt.sourceHash, journalHead: proof.expectedHead, affected,
      })
      return affected.length
    })
  }

  resolve(scope: Scope, factId: string, reason: string, now = Date.now()): void {
    const organization = identifier.parse(scope.organization)
    const subject = identifier.parse(scope.subject)
    const id = digest.parse(factId)
    const explanation = summary.parse(reason)
    timestamp.parse(now)
    this.transaction(() => {
      const row = this.db.prepare(`
        SELECT column_name FROM org_memory_claims WHERE organization = ? AND subject = ? AND id = ?
        AND status = 'contested' AND (expires IS NULL OR expires > ?)
      `).get(organization, subject, id, now)
      if (!row) throw new Error('Choose a current contested claim for this subject.')
      const superseded = this.db.prepare(`
        UPDATE org_memory_claims SET status = 'superseded' WHERE organization = ? AND subject = ? AND column_name = ?
        AND id <> ? AND status IN ('current','contested') RETURNING id
      `).all(organization, subject, String(row.column_name), id).map(value => String(value.id)).sort()
      this.db.prepare("UPDATE org_memory_claims SET status = 'current' WHERE organization = ? AND id = ?").run(organization, id)
      this.audit(organization, now, 'claim.adjudicated', { id, subject, reason: explanation, superseded })
    })
  }

  current(scope: Scope, now = Date.now()): RememberedFact[] {
    return this.db.prepare(`
      SELECT m.claim FROM org_memory_claims m JOIN org_memory_sources s ON s.organization = m.organization
      AND s.ref = m.artifact_ref AND s.digest = m.artifact_hash
      WHERE m.organization = ? AND m.subject = ? AND m.status = 'current'
      AND (m.expires IS NULL OR m.expires > ?) ORDER BY m.id
    `).all(identifier.parse(scope.organization), identifier.parse(scope.subject), timestamp.parse(now))
      .map(row => claimSchema.parse(JSON.parse(String(row.claim))))
  }

  history(organizationId: string, expectedHead?: string) {
    const organization = identifier.parse(organizationId)
    const rows = this.db.prepare('SELECT record FROM org_memory_audit WHERE organization = ? ORDER BY sequence').all(organization)
    let previous: string | null = null
    let at = 0
    const records = rows.map((row, index) => {
      const record = auditSchema.parse(JSON.parse(String(row.record)))
      const { hash, ...data } = record
      if (data.organization !== organization || data.previous !== previous || data.sequence !== index + 1 || data.at < at
        || hashJson(data) !== hash) throw new Error('The organizational memory audit chain failed verification.')
      previous = hash
      at = data.at
      return record
    })
    if (expectedHead !== undefined && expectedHead !== previous) throw new Error('The organizational memory audit head differs.')
    return records
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private source(organization: string, ref: string) {
    return this.db.prepare('SELECT digest FROM org_memory_sources WHERE organization = ? AND ref = ?').get(organization, ref)?.digest
  }

  private setSource(organization: string, artifact: ArtifactPin) {
    this.db.prepare('INSERT INTO org_memory_sources VALUES (?,?,?) ON CONFLICT(organization,ref) DO UPDATE SET digest = excluded.digest')
      .run(organization, artifact.ref, artifact.sha256)
  }

  private audit(organization: string, now: number, event: string, detail: object) {
    const head = this.db.prepare('SELECT sequence, at, hash FROM org_memory_audit WHERE organization = ? ORDER BY sequence DESC LIMIT 1').get(organization)
    const record = { organization, sequence: Number(head?.sequence ?? 0) + 1, at: Math.max(now, Number(head?.at ?? 0)),
      previous: head ? String(head.hash) : null, event, detail }
    const hash = hashJson(record)
    this.db.prepare('INSERT INTO org_memory_audit VALUES (?,?,?,?,?)').run(organization, record.sequence, record.at, hash, canonicalJson({ ...record, hash }))
  }
}
