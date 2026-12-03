import { useState } from 'react'
import { AlertOctagon, Download, ShieldAlert, ShieldCheck, Square } from 'lucide-react'
import type {
  ForkOrgRunRequest,
  InjectChaosRequest,
  OrgCertificateVerification,
  OrgRunDetail,
  OrgSnapshot,
  ResolveDocketRequest,
} from '../../shared/org-protocol.js'
import { DeltaOrgHud } from './DeltaOrgHud.js'
import { GovernanceConsole } from './GovernanceConsole.js'
import { InstitutionalTopologyStage } from './InstitutionalTopologyStage.js'
import { ProvenanceDag } from './ProvenanceDag.js'
import { activeMinorityLifelines } from './view-models.js'

function runStatusTone(status: OrgRunDetail['state']['status']): string {
  if (status === 'verified') return 'emerald'
  if (status === 'rejected' || status === 'aborted_toctou' || status === 'budget_exhausted') return 'crimson'
  if (status === 'canceled') return 'slate'
  return 'amber'
}

export function InstitutionObservatory({
  detail,
  certificateCheck,
  snapshot,
  onResolveDocket,
  onCancelRun,
  onInjectChaos,
  onForkRun,
  onExportTrace,
  busy,
}: {
  detail: OrgRunDetail
  certificateCheck?: OrgCertificateVerification
  snapshot: OrgSnapshot
  onResolveDocket: (runId: string, docketId: string, req: ResolveDocketRequest) => Promise<void>
  onCancelRun: (runId: string) => Promise<void>
  onInjectChaos: (runId: string, req: InjectChaosRequest) => Promise<void>
  onForkRun: (runId: string, req: ForkOrgRunRequest) => Promise<void>
  onExportTrace?: (runId: string) => Promise<void>
  busy: boolean
}) {
  const [subTab, setSubTab] = useState<'provenance' | 'governance' | 'ledger'>('provenance')

  const lifelines = activeMinorityLifelines(detail.state)
  const canCancel = detail.state.status === 'running' || detail.state.status === 'awaiting_docket'
  const runOpenDockets = snapshot.openDockets.filter(d => d.runId === detail.state.runId)

  return (
    <div className="cie-obs-stack">
      {/* Unified Run Summary + Integrated KPI Strip */}
      <section className="cie-hero-card">
        <div className="cie-hero-top">
          <div className="cie-hero-identity">
            <div className="cie-hero-title-row">
              <h3>{detail.state.spec.name}</h3>
              <span className={'cie-status-tag ' + runStatusTone(detail.state.status)}>
                {detail.state.status.replace(/_/g, ' ')}
              </span>
              <span className="cie-meta-pill">
                {detail.executionMode === 'live_provider' ? 'Live Providers' : 'Simulated Demo'}
              </span>
            </div>
            <p className="cie-hero-objective">{detail.state.objective}</p>
            <div className="cie-hero-submeta">
              <span className="cie-mono-chip">{detail.state.artifactRef}</span>
              <span className="cie-mono-tight muted">{detail.state.runId}</span>
            </div>
          </div>

          <div className="cie-hero-actions">
            <span className={'cie-integrity-pill ' + (detail.ledgerValid ? 'emerald' : 'crimson')}>
              {detail.ledgerValid ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
              {detail.ledgerValid ? `Hash Chain Valid (${detail.entries.length})` : 'Chain Tampered'}
            </span>
            {onExportTrace && detail.entries.length > 0 && (
              <button type="button" className="cie-btn-ghost" disabled={busy} onClick={() => void onExportTrace(detail.state.runId)}>
                <Download size={13} /> OTLP Trace
              </button>
            )}
            {canCancel && (
              <button type="button" className="cie-btn danger" disabled={busy} onClick={() => void onCancelRun(detail.state.runId)}>
                <Square size={12} /> Cancel
              </button>
            )}
          </div>
        </div>

        <DeltaOrgHud state={detail.state} />
      </section>

      {lifelines.map(lifeline => (
        <div key={lifeline.id} className="cie-lifeline-banner" role="alert">
          <div className="cie-lifeline-banner-copy">
            <AlertOctagon size={15} />
            <span>
              <strong>{lifeline.status === 'open' ? 'Minority-Truth Lifeline Active:' : 'Minority-Truth Lifeline Upheld:'}</strong>{' '}
              {lifeline.summary}
            </span>
          </div>
          <span className="cie-status-tag crimson">{lifeline.status.replace(/_/g, ' ')}</span>
        </div>
      ))}

      <InstitutionalTopologyStage
        detail={detail}
        certificateCheck={certificateCheck}
      />

      {/* Editorial Underline Sub-Tabs */}
      <div className="cie-underline-tabs" role="tablist" aria-label="Observatory inspection views">
        <button
          id="cie-tab-provenance"
          type="button"
          role="tab"
          aria-selected={subTab === 'provenance'}
          aria-controls="cie-panel-provenance"
          className={'cie-underline-tab' + (subTab === 'provenance' ? ' active' : '')}
          onClick={() => setSubTab('provenance')}
        >
          Raw ↔ Peer X-Ray & Receipts
        </button>
        <button
          id="cie-tab-governance"
          type="button"
          role="tab"
          aria-selected={subTab === 'governance'}
          aria-controls="cie-panel-governance"
          className={'cie-underline-tab' + (subTab === 'governance' ? ' active' : '')}
          onClick={() => setSubTab('governance')}
        >
          Adjudication, Forking & Chaos
          {runOpenDockets.length > 0 && <span className="cie-tab-count amber">{runOpenDockets.length}</span>}
        </button>
        <button
          id="cie-tab-ledger"
          type="button"
          role="tab"
          aria-selected={subTab === 'ledger'}
          aria-controls="cie-panel-ledger"
          className={'cie-underline-tab' + (subTab === 'ledger' ? ' active' : '')}
          onClick={() => setSubTab('ledger')}
        >
          Hash-Chained Ledger
          <span className="cie-tab-count">{detail.entries.length}</span>
        </button>
      </div>

      {subTab === 'provenance' && (
        <div id="cie-panel-provenance" role="tabpanel" aria-labelledby="cie-tab-provenance">
          <ProvenanceDag state={detail.state} certificateCheck={certificateCheck} />
        </div>
      )}

      {subTab === 'governance' && (
        <div id="cie-panel-governance" role="tabpanel" aria-labelledby="cie-tab-governance">
          <GovernanceConsole
            key={detail.state.runId}
            openDockets={runOpenDockets}
            precedents={detail.state.precedents}
            activeRunDetail={detail}
            onResolveDocket={onResolveDocket}
            onInjectChaos={onInjectChaos}
            onForkRun={onForkRun}
            busy={busy}
          />
        </div>
      )}

      {subTab === 'ledger' && (
        <section id="cie-panel-ledger" role="tabpanel" aria-labelledby="cie-tab-ledger" className="cie-card">
          <div className="cie-card-title">
            <span>Append-Only SHA-256 Hash-Chained Event Stream</span>
            <span className={'cie-status-tag ' + (detail.ledgerValid ? 'emerald' : 'crimson')}>
              {detail.ledgerValid ? 'Verified' : 'Invalid'}
            </span>
          </div>
          <div className="cie-ledger-table">
            {detail.entries.map(e => (
              <div key={e.seq} className="cie-ledger-row">
                <span className="cie-ledger-seq">#{e.seq}</span>
                <span className="cie-ledger-type">{e.event.type}</span>
                <span className="cie-ledger-payload">{JSON.stringify(e.event).slice(0, 180)}</span>
                <span className="cie-ledger-hash">{e.entryHash.slice(0, 12)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
