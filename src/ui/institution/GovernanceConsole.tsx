import { useEffect, useMemo, useState } from 'react'
import { Flame, Gavel, GitFork, Scale, ShieldAlert } from 'lucide-react'
import type { AdjudicationDocketItem, HumanPrecedent } from '../../kernel/index.js'
import type {
  ForkOrgRunRequest,
  InjectChaosRequest,
  OrgRunDetail,
  ResolveDocketRequest,
} from '../../shared/org-protocol.js'
import { formatForkPointLabel, getForkableEntries } from './view-models.js'

export function GovernanceConsole({
  openDockets,
  precedents,
  activeRunDetail,
  onResolveDocket,
  onInjectChaos,
  onForkRun,
  busy,
}: {
  openDockets: (AdjudicationDocketItem & { orgId: string; orgName: string })[]
  precedents: HumanPrecedent[]
  activeRunDetail?: OrgRunDetail
  onResolveDocket: (runId: string, docketId: string, req: ResolveDocketRequest) => Promise<void>
  onInjectChaos: (runId: string, req: InjectChaosRequest) => Promise<void>
  onForkRun: (runId: string, req: ForkOrgRunRequest) => Promise<void>
  busy: boolean
}) {
  const forkableEntries = useMemo(
    () => (activeRunDetail ? getForkableEntries(activeRunDetail.entries) : []),
    [activeRunDetail],
  )
  const defaultRoleId = activeRunDetail?.state.spec.roles[0]?.id ?? ''
  const defaultForkSeq = forkableEntries.at(-1)?.seq ?? 1

  const [rationales, setRationales] = useState<Record<string, string>>({})
  const [chaosRole, setChaosRole] = useState<string>(defaultRoleId)
  const [chaosKind, setChaosKind] = useState<InjectChaosRequest['faultKind']>('timeout')
  const [forkSeq, setForkSeq] = useState<number>(defaultForkSeq)

  useEffect(() => {
    if (!activeRunDetail) return
    const roles = activeRunDetail.state.spec.roles
    setChaosRole(cur => (roles.some(r => r.id === cur) ? cur : (roles[0]?.id ?? '')))
  }, [activeRunDetail?.state.runId, activeRunDetail?.state.spec.roles])

  useEffect(() => {
    if (forkableEntries.length === 0) return
    setForkSeq(cur => (forkableEntries.some(e => e.seq === cur) ? cur : forkableEntries[forkableEntries.length - 1].seq))
  }, [activeRunDetail?.state.runId, forkableEntries])

  const canInjectChaos = Boolean(
    activeRunDetail &&
    chaosRole &&
    (activeRunDetail.state.status === 'running' || activeRunDetail.state.status === 'awaiting_docket'),
  )

  return (
    <div className="cie-grid-2">
      <section className="cie-card">
        <div className="cie-card-title">
          <span><Gavel size={16} /> Executive Adjudication Docket ({openDockets.length} open)</span>
        </div>

        <div className="cie-list">
          {openDockets.length === 0 && (
            <p className="muted">No open adjudication dockets. Minority-Truth Vetoes and Oracle-Integrity Alerts appear here for executive ruling.</p>
          )}
          {openDockets.map(d => {
            const rationale = rationales[d.id] ?? ''
            const isMinority = d.reason === 'minority_veto'
            return (
              <div key={d.id} className="cie-crystal-card amber_cracked">
                <div className="cie-card-title">
                  <span><ShieldAlert size={14} /> {d.orgName} · {d.reason.replace(/_/g, ' ')}</span>
                  <span className="cie-badge crimson">AWAITING RULING</span>
                </div>
                <p>{d.summary}</p>
                <small className="cie-mono muted">
                  run={d.runId} · docket={d.id} · receipts=[{d.evidenceReceiptIds.join(', ') || 'none'}]
                </small>
                <input
                  aria-label={`Precedent rationale for docket ${d.id}`}
                  value={rationale}
                  onChange={e => setRationales(prev => ({ ...prev, [d.id]: e.target.value }))}
                  placeholder="Enter binding precedent rationale…"
                  style={{ padding: '7px 9px', borderRadius: 7, border: '1px solid var(--border)' }}
                />
                <div className="cie-actions">
                  {isMinority ? (
                    <>
                      <button
                        type="button"
                        className="cie-btn danger"
                        disabled={busy}
                        onClick={() => void onResolveDocket(d.runId, d.id, {
                          ruling: 'uphold_minority',
                          rationale: rationale.trim() || 'Upheld receipt-backed minority counterexample.',
                        })}
                      >
                        Uphold Minority (Reject)
                      </button>
                      <button
                        type="button"
                        className="cie-btn cie-btn-primary"
                        disabled={busy}
                        onClick={() => void onResolveDocket(d.runId, d.id, {
                          ruling: 'uphold_majority',
                          rationale: rationale.trim() || 'Upheld majority consensus after reviewing evidence.',
                        })}
                      >
                        Uphold Majority (Continue)
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="cie-btn danger"
                      disabled={busy}
                      onClick={() => void onResolveDocket(d.runId, d.id, {
                        ruling: 'reject_artifact',
                        rationale: rationale.trim() || `Rejected artifact on ${d.reason.replace(/_/g, ' ')}.`,
                      })}
                    >
                      Reject Artifact
                    </button>
                  )}
                  <button
                    type="button"
                    className="cie-btn warn"
                    disabled={busy}
                    onClick={() => void onResolveDocket(d.runId, d.id, {
                      ruling: 'override_continue',
                      rationale: rationale.trim() || 'Executive override to continue run.',
                    })}
                  >
                    Override & Continue
                  </button>
                </div>
              </div>
            )
          })}
        </div>

        <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '4px 0' }} />
        <div className="cie-card-title">
          <span><Scale size={15} /> Binding Human Precedents ({precedents.length})</span>
        </div>
        <div className="cie-list">
          {precedents.length === 0 && <p className="muted">No executive precedents recorded yet.</p>}
          {precedents.map(p => (
            <div key={p.id} className="cie-metric-box">
              <div className="cie-card-title">
                <span className="cie-badge emerald">{p.ruling}</span>
                <small className="cie-mono muted">{p.scopeRef}</small>
              </div>
              <small>{p.rationale}</small>
            </div>
          ))}
        </div>
      </section>

      <section className="cie-card">
        <div className="cie-card-title">
          <span><GitFork size={16} /> Counterfactual Time-Travel Forking</span>
        </div>
        {activeRunDetail && forkableEntries.length > 0 ? (
          <div className="cie-form-grid">
            <small className="muted">
              Branch a new counterfactual run from any post-start ledger sequence point of <code className="cie-mono">{activeRunDetail.state.runId}</code> to test alternative rulings or institutional settings.
            </small>
            <label>
              Fork Point (Ledger Sequence)
              <select value={forkSeq} onChange={e => setForkSeq(Number(e.target.value))}>
                {forkableEntries.map(e => (
                  <option key={e.seq} value={e.seq}>{formatForkPointLabel(e)}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="cie-btn cie-btn-primary"
              disabled={busy}
              onClick={() => void onForkRun(activeRunDetail.state.runId, {
                uptoSeq: forkSeq,
                simulateDemo: activeRunDetail.executionMode === 'simulated_demo',
                awaitSettled: activeRunDetail.executionMode === 'simulated_demo',
              })}
            >
              <GitFork size={15} /> Fork Timeline at seq #{forkSeq}
            </button>
          </div>
        ) : (
          <p className="muted">Select a started run in the Observatory to enable counterfactual time-travel forking.</p>
        )}

        <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '4px 0' }} />
        <div className="cie-card-title">
          <span><Flame size={16} /> Live Chaos Drill Harness</span>
        </div>
        {activeRunDetail ? (
          <div className="cie-form-grid">
            <label>
              Target Role
              <select value={chaosRole} onChange={e => setChaosRole(e.target.value)}>
                {activeRunDetail.state.spec.roles.map(r => (
                  <option key={r.id} value={r.id}>{r.name} ({r.family})</option>
                ))}
              </select>
            </label>
            <label>
              Fault Class
              <select value={chaosKind} onChange={e => setChaosKind(e.target.value as typeof chaosKind)}>
                <option value="timeout">Simulated Provider Timeout (Degraded Quorum)</option>
                <option value="rate_limit_429">HTTP 429 Rate Limit</option>
                <option value="oracle_tamper">Oracle-Integrity Test Harness Tamper</option>
                <option value="malicious_sycophant">Malicious Sycophant Flip</option>
                <option value="toctou_drift">Mid-Run TOCTOU Artifact Mutation</option>
              </select>
            </label>
            <button
              type="button"
              className="cie-btn warn"
              disabled={busy || !canInjectChaos}
              onClick={() => void onInjectChaos(activeRunDetail.state.runId, {
                roleId: chaosRole,
                faultKind: chaosKind,
                detail: `Operator-triggered ${chaosKind} drill on ${chaosRole}`,
              })}
            >
              <Flame size={15} /> {canInjectChaos ? 'Inject Chaos Fault' : 'Run must be active to inject live fault'}
            </button>
          </div>
        ) : (
          <p className="muted">Select an active run to arm live Chaos Drills.</p>
        )}
      </section>
    </div>
  )
}
