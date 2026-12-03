import { useCallback, useEffect, useState } from 'react'
import { Building2, Database, Eye, Gavel, RefreshCw } from 'lucide-react'
import type { Observation } from '../../shared/observation.js'
import type {
  CreateOrgRequest,
  ForkOrgRunRequest,
  InjectChaosRequest,
  InvalidateCrystalsRequest,
  OrgBridgeCommand,
  OrgCertificateVerification,
  OrgRecord,
  OrgRunDetail,
  OrgRunSummary,
  OrgSnapshot,
  ResolveDocketRequest,
  StartOrgRunRequest,
} from '../../shared/org-protocol.js'
import type { DesktopBridge } from '../../shared/protocol.js'
import { CharterStudio } from './CharterStudio.js'
import { CrystalVault } from './CrystalVault.js'
import { GovernanceConsole } from './GovernanceConsole.js'
import { InstitutionObservatory } from './InstitutionObservatory.js'
import { EMPTY_ORG_SNAPSHOT } from './view-models.js'
import './institution.css'

type SuiteSection = 'observatory' | 'charters' | 'crystals' | 'governance'

export function SuiteWorkbench({ desktop }: { desktop?: DesktopBridge }) {
  const [section, setSection] = useState<SuiteSection>('charters')
  const [snapshot, setSnapshot] = useState<OrgSnapshot>(EMPTY_ORG_SNAPSHOT)
  const [selectedOrgId, setSelectedOrgId] = useState<string>()
  const [selectedRunId, setSelectedRunId] = useState<string>()
  const [runDetail, setRunDetail] = useState<OrgRunDetail>()
  const [observation, setObservation] = useState<Observation>()
  const [certCheck, setCertCheck] = useState<OrgCertificateVerification>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const invokeOrg = useCallback(async <T,>(cmd: OrgBridgeCommand): Promise<T> => {
    if (!desktop?.orgs) {
      throw new Error('Institutional control plane requires the Omnicog desktop daemon.')
    }
    return desktop.orgs(cmd) as Promise<T>
  }, [desktop])

  const loadRunDetails = useCallback(async (runId: string) => {
    if (!desktop?.orgs) return
    const [detail, obs] = await Promise.all([
      invokeOrg<OrgRunDetail>({ type: 'getRun', runId }),
      invokeOrg<Observation>({ type: 'getObservation', runId }),
    ])
    setRunDetail(detail)
    setObservation(obs)
    if (detail.state.certificate) {
      const cert = await invokeOrg<OrgCertificateVerification>({ type: 'getCertificate', runId }).catch(() => undefined)
      setCertCheck(cert)
    } else {
      setCertCheck(undefined)
    }
  }, [desktop, invokeOrg])

  const refresh = useCallback(async () => {
    if (!desktop?.orgs) return
    try {
      const snap = await invokeOrg<OrgSnapshot>({ type: 'snapshot' })
      setSnapshot(snap)
      setSelectedOrgId(cur => cur ?? snap.orgs[0]?.id)
      const activeId = selectedRunId ?? snap.runs[0]?.runId
      if (activeId) {
        setSelectedRunId(activeId)
        await loadRunDetails(activeId)
      }
      setError(undefined)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load institutional state.')
    }
  }, [desktop, invokeOrg, loadRunDetails, selectedRunId])

  useEffect(() => {
    void refresh()
    if (!desktop?.watchState) return
    return desktop.watchState(() => { void refresh() })
  }, [desktop, refresh])

  const withBusy = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Institutional operation failed.')
    } finally {
      setBusy(false)
    }
  }

  const handleCreateOrg = (req: CreateOrgRequest) => withBusy(async () => {
    const created = await invokeOrg<OrgRecord>({ type: 'createOrg', payload: req })
    setSelectedOrgId(created.id)
  })

  const handleUpdateBudget = (org: OrgRecord, maxUsd: number, enableShadow: boolean) => withBusy(async () => {
    const nextSpec = {
      ...org.spec,
      budget: { ...org.spec.budget, maxUsd },
      shadowBaseline: org.spec.shadowBaseline
        ? { ...org.spec.shadowBaseline, enabled: enableShadow }
        : enableShadow
          ? {
              enabled: true,
              strategy: 'single_extended' as const,
              family: org.spec.roles[0]?.family ?? 'anthropic',
              providerId: org.spec.roles[0]?.providerId ?? 'anthropic-primary',
              model: org.spec.roles[0]?.model ?? 'claude-sonnet-4-5',
              toolParity: 'strict_identical' as const,
              budgetMatch: 'live_matched_usd' as const,
            }
          : undefined,
    }
    await invokeOrg({ type: 'updateCharter', orgId: org.id, payload: { spec: nextSpec } })
  })

  const handleStartRun = (orgId: string, req: StartOrgRunRequest) => withBusy(async () => {
    const summary = await invokeOrg<OrgRunSummary>({ type: 'startRun', orgId, payload: req })
    setSelectedRunId(summary.runId)
    await loadRunDetails(summary.runId)
    setSection('observatory')
  })

  const handleResolveDocket = (runId: string, docketId: string, req: ResolveDocketRequest) => withBusy(async () => {
    await invokeOrg({ type: 'resolveDocket', runId, docketId, payload: req })
    await loadRunDetails(runId)
  })

  const handleCancelRun = (runId: string) => withBusy(async () => {
    await invokeOrg({ type: 'cancelRun', runId, payload: { reason: 'Canceled from Observatory UI' } })
    await loadRunDetails(runId)
  })

  const handleInjectChaos = (runId: string, req: InjectChaosRequest) => withBusy(async () => {
    await invokeOrg({ type: 'injectChaos', runId, payload: req })
  })

  const handleForkRun = (runId: string, req: ForkOrgRunRequest) => withBusy(async () => {
    const forked = await invokeOrg<OrgRunSummary>({ type: 'forkRun', runId, payload: req })
    setSelectedRunId(forked.runId)
    await loadRunDetails(forked.runId)
    setSection('observatory')
  })

  const handleInvalidateCrystals = (orgId: string, req: InvalidateCrystalsRequest) => withBusy(async () => {
    await invokeOrg({ type: 'invalidateCrystals', orgId, payload: req })
  })

  return (
    <div className="cie-workbench">
      <header className="cie-header">
        <div>
          <h1>Collective Intelligence Suite</h1>
          <small className="muted">Artificial Institutions · Cognitive Observatory · Living Evidence Ledger · Executive Governance</small>
        </div>
        <div className="cie-subnav">
          <button type="button" className={'cie-tab' + (section === 'observatory' ? ' active' : '')} onClick={() => setSection('observatory')}>
            <Eye size={15} /> Observatory
          </button>
          <button type="button" className={'cie-tab' + (section === 'charters' ? ' active' : '')} onClick={() => setSection('charters')}>
            <Building2 size={15} /> Charters ({snapshot.orgs.length})
          </button>
          <button type="button" className={'cie-tab' + (section === 'crystals' ? ' active' : '')} onClick={() => setSection('crystals')}>
            <Database size={15} /> Crystal Vault ({snapshot.crystals.length})
          </button>
          <button type="button" className={'cie-tab' + (section === 'governance' ? ' active' : '')} onClick={() => setSection('governance')}>
            <Gavel size={15} /> Governance ({snapshot.openDockets.length})
          </button>
          <button type="button" className="cie-btn" disabled={busy || !desktop?.orgs} onClick={() => void refresh()}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </header>

      {!desktop?.orgs && (
        <p className="callout" role="status">
          Running in static browser preview without desktop daemon IPC. Launch Omnicog Desktop to execute live or simulated institutional runs.
        </p>
      )}
      {error && <p className="callout warning" role="alert">{error}</p>}

      {snapshot.runs.length > 0 && section === 'observatory' && (
        <div className="cie-actions" style={{ padding: '8px 12px', background: 'var(--surface)', borderRadius: 10, border: '1px solid var(--border)' }}>
          <strong style={{ fontSize: '0.84rem' }}>Run Selector:</strong>
          <select
            value={selectedRunId ?? ''}
            onChange={e => {
              const id = e.target.value
              setSelectedRunId(id)
              void loadRunDetails(id)
            }}
          >
            {snapshot.runs.map(r => (
              <option key={r.runId} value={r.runId}>
                {r.orgName} · {r.runId} [{r.status}] · ${r.costUsd.toFixed(4)}
              </option>
            ))}
          </select>
        </div>
      )}

      {section === 'observatory' && (
        runDetail ? (
          <InstitutionObservatory
            detail={runDetail}
            observation={observation}
            certificateCheck={certCheck}
            snapshot={snapshot}
            onResolveDocket={handleResolveDocket}
            onCancelRun={handleCancelRun}
            onInjectChaos={handleInjectChaos}
            onForkRun={handleForkRun}
            busy={busy}
          />
        ) : (
          <section className="cie-card">
            <p className="muted">No institutional run selected yet. Open <strong>Charters</strong> to launch your first Chartered Organization run.</p>
          </section>
        )
      )}

      {section === 'charters' && (
        <CharterStudio
          orgs={snapshot.orgs}
          selectedOrgId={selectedOrgId}
          onSelectOrg={setSelectedOrgId}
          onCreateOrg={handleCreateOrg}
          onUpdateBudget={handleUpdateBudget}
          onStartRun={handleStartRun}
          busy={busy}
        />
      )}

      {section === 'crystals' && (
        <CrystalVault
          orgs={snapshot.orgs}
          crystals={snapshot.crystals}
          onInvalidate={handleInvalidateCrystals}
          busy={busy}
        />
      )}

      {section === 'governance' && (
        <GovernanceConsole
          openDockets={snapshot.openDockets}
          precedents={snapshot.precedents}
          activeRunDetail={runDetail}
          onResolveDocket={handleResolveDocket}
          onInjectChaos={handleInjectChaos}
          onForkRun={handleForkRun}
          busy={busy}
        />
      )}
    </div>
  )
}
