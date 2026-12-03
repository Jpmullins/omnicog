import { useState } from 'react'
import { AlertTriangle, Database, Sparkles, Trash2 } from 'lucide-react'
import type { KnowledgeCrystal } from '../../kernel/index.js'
import type { InvalidateCrystalsRequest, OrgRecord } from '../../shared/org-protocol.js'
import { deriveCrystalVaultStats } from './view-models.js'

export function CrystalVault({
  orgs,
  crystals,
  onInvalidate,
  busy,
}: {
  orgs: OrgRecord[]
  crystals: KnowledgeCrystal[]
  onInvalidate: (orgId: string, req: InvalidateCrystalsRequest) => Promise<void>
  busy: boolean
}) {
  const [filterOrgId, setFilterOrgId] = useState<string>('all')
  const [artifactKey, setArtifactKey] = useState('repo://research-eval/pipeline.py')
  const [newHash, setNewHash] = useState('sha256-mutated-' + String(Date.now()).slice(-4))

  const visible = filterOrgId === 'all' ? crystals : crystals.filter(c => c.orgId === filterOrgId)
  const stats = deriveCrystalVaultStats(visible)
  const targetOrgId = filterOrgId === 'all' ? (orgs[0]?.id ?? '') : filterOrgId

  return (
    <div className="cie-workbench">
      <section className="cie-hud-grid" aria-label="Knowledge Crystal Vault Summary">
        <div className="cie-metric-box">
          <span className="cie-metric-label"><Database size={13} /> Valid Crystals</span>
          <span className="cie-metric-value">{stats.valid} <small className="muted">/ {stats.total}</small></span>
          <small className="muted">Verification-gated institutional memory</small>
        </div>
        <div className="cie-metric-box">
          <span className="cie-metric-label"><AlertTriangle size={13} /> Amber-Cracked</span>
          <span className="cie-metric-value">{stats.amberCracked}</span>
          <small className="muted">Invalidated by bit mutation or epistemic contradiction</small>
        </div>
        <div className="cie-metric-box">
          <span className="cie-metric-label"><Sparkles size={13} /> Compounding Reuse</span>
          <span className="cie-metric-value">{stats.totalTokensSaved.toLocaleString()} tok</span>
          <small className="muted">{stats.totalReuses} verified reuse hit(s) · {stats.tombstoned} tombstoned</small>
        </div>
      </section>

      <section className="cie-card">
        <div className="cie-card-title">
          <span>Living Evidence Ledger (M_inst Knowledge Crystals)</span>
          <select value={filterOrgId} onChange={e => setFilterOrgId(e.target.value)}>
            <option value="all">All Organizations ({crystals.length})</option>
            {orgs.map(o => <option key={o.id} value={o.id}>{o.spec.name}</option>)}
          </select>
        </div>

        {targetOrgId && (
          <div className="cie-actions" style={{ padding: '10px 12px', background: 'var(--canvas)', borderRadius: 10, border: '1px solid var(--border)' }}>
            <strong style={{ fontSize: '0.84rem' }}>Bit-Level Mutation Pulse:</strong>
            <input
              value={artifactKey}
              onChange={e => setArtifactKey(e.target.value)}
              placeholder="artifact path/ref"
              style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border)' }}
            />
            <input
              value={newHash}
              onChange={e => setNewHash(e.target.value)}
              placeholder="observed SHA"
              style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border)' }}
            />
            <button
              type="button"
              className="cie-btn warn"
              disabled={busy || !artifactKey.trim() || !newHash.trim()}
              onClick={() => void onInvalidate(targetOrgId, { currentHashes: { [artifactKey.trim()]: newHash.trim() } })}
            >
              <AlertTriangle size={14} /> Check Hash Drift
            </button>
          </div>
        )}

        <div className="cie-list">
          {visible.length === 0 && (
            <p className="muted">No Knowledge Crystals minted yet. Launch a verified run to mint pinned, receipt-backed Crystals.</p>
          )}
          {visible.map(c => (
            <div key={c.id} className={'cie-crystal-card ' + c.status}>
              <div className="cie-card-title">
                <span>{c.scopeRef}</span>
                <div className="cie-actions">
                  <span className={'cie-badge ' + (c.status === 'valid' ? 'emerald' : c.status === 'amber_cracked' ? 'amber' : 'slate')}>
                    {c.status.replace(/_/g, ' ').toUpperCase()}
                  </span>
                  {c.status !== 'tombstoned' && (
                    <button
                      type="button"
                      className="cie-btn"
                      disabled={busy}
                      onClick={() => void onInvalidate(c.orgId, { crystalId: c.id, tombstoneReason: 'Manually tombstoned by operator.' })}
                    >
                      <Trash2 size={13} /> Tombstone
                    </button>
                  )}
                </div>
              </div>
              <p>{c.claimPredicate}</p>
              {c.invalidationReason && (
                <small style={{ color: '#8c4f05', fontWeight: 600 }}>Decay Reason: {c.invalidationReason}</small>
              )}
              <small className="cie-mono muted">
                id={c.id} · run={c.sourceRunId} · receipts=[{c.evidenceReceiptIds.join(', ')}] · reuses={c.reuseCount}
              </small>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
