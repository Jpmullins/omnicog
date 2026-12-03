import { lazy, Suspense, useMemo, useState } from 'react'
import { AlertOctagon, Lock, LockOpen, ShieldCheck, Square } from 'lucide-react'
import { observationAt } from '../../shared/observation.js'
import type { Observation } from '../../shared/observation.js'
import { replayActivity } from '../../shared/replay-activity.js'
import type {
  ForkOrgRunRequest,
  InjectChaosRequest,
  OrgCertificateVerification,
  OrgRunDetail,
  OrgSnapshot,
  ResolveDocketRequest,
} from '../../shared/org-protocol.js'
import { ReplayTransport } from '../ReplayTransport.js'
import { DeltaOrgHud } from './DeltaOrgHud.js'
import { GovernanceConsole } from './GovernanceConsole.js'
import { ProvenanceDag } from './ProvenanceDag.js'
import { activeMinorityLifelines, deriveQuarantineStatus } from './view-models.js'

const SwarmMap = lazy(() => import('../SwarmMap.js'))

export function InstitutionObservatory({
  detail,
  observation,
  certificateCheck,
  snapshot,
  onResolveDocket,
  onCancelRun,
  onInjectChaos,
  onForkRun,
  busy,
}: {
  detail: OrgRunDetail
  observation?: Observation
  certificateCheck?: OrgCertificateVerification
  snapshot: OrgSnapshot
  onResolveDocket: (runId: string, docketId: string, req: ResolveDocketRequest) => Promise<void>
  onCancelRun: (runId: string) => Promise<void>
  onInjectChaos: (runId: string, req: InjectChaosRequest) => Promise<void>
  onForkRun: (runId: string, req: ForkOrgRunRequest) => Promise<void>
  busy: boolean
}) {
  const [selectedAgent, setSelectedAgent] = useState<string>()
  const [replayCursor, setReplayCursor] = useState<number | null>(null)
  const [subTab, setSubTab] = useState<'provenance' | 'governance' | 'ledger'>('provenance')

  const displayedObs = useMemo(() => {
    if (!observation) return undefined
    return replayCursor === null ? observation : observationAt(observation, replayCursor)
  }, [observation, replayCursor])

  const activity = useMemo(() => (observation ? replayActivity(observation) : undefined), [observation])

  const quarantine = deriveQuarantineStatus(detail.state)
  const lifelines = activeMinorityLifelines(detail.state)
  const canCancel = detail.state.status === 'running' || detail.state.status === 'awaiting_docket'
  const runOpenDockets = snapshot.openDockets.filter(d => d.runId === detail.state.runId)

  return (
    <div className="cie-workbench">
      <div className={'cie-quarantine-banner ' + (quarantine.active ? 'active' : 'revealed')}>
        <span>
          {quarantine.active ? <Lock size={15} /> : <LockOpen size={15} />} {' '}
          <strong>{quarantine.phaseTitle}:</strong> {quarantine.label}
        </span>
        <div className="cie-actions">
          <span className="cie-badge slate">{detail.executionMode === 'live_provider' ? 'Live Providers' : 'Simulated Demo'}</span>
          <span className={'cie-badge ' + (detail.ledgerValid ? 'emerald' : 'crimson')}>
            <ShieldCheck size={12} /> {detail.ledgerValid ? `Hash Chain Valid (${detail.entries.length})` : 'Chain Tampered'}
          </span>
          {canCancel && (
            <button type="button" className="cie-btn danger" disabled={busy} onClick={() => void onCancelRun(detail.state.runId)}>
              <Square size={13} /> Cancel Run
            </button>
          )}
        </div>
      </div>

      {lifelines.map(lifeline => (
        <div key={lifeline.id} className="cie-lifeline-banner" role="alert">
          <span>
            <AlertOctagon size={16} />{' '}
            <strong>{lifeline.status === 'open' ? 'Minority-Truth Lifeline Active:' : 'Minority-Truth Lifeline Upheld:'}</strong>{' '}
            {lifeline.summary}
          </span>
          <span className="cie-badge crimson">{lifeline.status.replace(/_/g, ' ')}</span>
        </div>
      ))}

      <DeltaOrgHud state={detail.state} />

      {displayedObs && (
        <section className="cie-card">
          <div className="cie-card-title">
            <span>Cognitive Observatory (3D / 2D Spatial Topology & Time-Travel Replay)</span>
            <small className="cie-mono muted">
              {detail.parentRunId ? `Forked from ${detail.parentRunId} @ seq #${detail.forkedFromSeq}` : detail.state.runId}
            </small>
          </div>
          <div className="cie-map-frame">
            <div className="cie-map-stage">
              <Suspense fallback={<p className="map-empty">Loading 3D Cognitive Observatory…</p>}>
                <SwarmMap
                  roster={displayedObs.agents}
                  visible={displayedObs.agents}
                  messages={displayedObs.messages}
                  selected={selectedAgent}
                  onSelect={setSelectedAgent}
                />
              </Suspense>
            </div>
            {activity && (
              <ReplayTransport
                activity={activity}
                position={{ cursor: replayCursor, seek: setReplayCursor }}
                live={displayedObs.live}
                compact
              />
            )}
          </div>
        </section>
      )}

      <div className="cie-subnav" role="tablist" aria-label="Observatory inspection views">
        <button
          id="cie-tab-provenance"
          type="button"
          role="tab"
          aria-selected={subTab === 'provenance'}
          aria-controls="cie-panel-provenance"
          className={'cie-tab' + (subTab === 'provenance' ? ' active' : '')}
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
          className={'cie-tab' + (subTab === 'governance' ? ' active' : '')}
          onClick={() => setSubTab('governance')}
        >
          Adjudication, Forking & Chaos ({runOpenDockets.length})
        </button>
        <button
          id="cie-tab-ledger"
          type="button"
          role="tab"
          aria-selected={subTab === 'ledger'}
          aria-controls="cie-panel-ledger"
          className={'cie-tab' + (subTab === 'ledger' ? ' active' : '')}
          onClick={() => setSubTab('ledger')}
        >
          Hash-Chained Ledger ({detail.entries.length})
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
            <span className={'cie-badge ' + (detail.ledgerValid ? 'emerald' : 'crimson')}>
              {detail.ledgerValid ? 'VERIFIED' : 'INVALID'}
            </span>
          </div>
          <div className="cie-list">
            {detail.entries.map(e => (
              <div key={e.seq} className="cie-metric-box">
                <div className="cie-card-title">
                  <span className="cie-mono">#{e.seq} · {e.event.type}</span>
                  <small className="cie-mono muted">hash={e.entryHash.slice(0, 14)}… ← {e.prevHash.slice(0, 10)}…</small>
                </div>
                <small className="cie-mono muted">{JSON.stringify(e.event).slice(0, 260)}</small>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
