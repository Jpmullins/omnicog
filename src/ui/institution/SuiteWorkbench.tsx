import { useCallback, useEffect, useRef, useState } from 'react'
import { Building2, Database, Eye, Gavel, HardDriveDownload, RefreshCw } from 'lucide-react'
import type { OtlpTraceExport } from '../../kernel/index.js'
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
import { download } from '../Editor.js'
import { CharterStudio } from './CharterStudio.js'
import { CrystalVault } from './CrystalVault.js'
import { GovernanceConsole } from './GovernanceConsole.js'
import { InstitutionObservatory } from './InstitutionObservatory.js'
import { EMPTY_ORG_SNAPSHOT } from './view-models.js'

type SuiteSection = 'observatory' | 'charters' | 'crystals' | 'governance'

function runDotTone(status: OrgRunSummary['status']): string {
  if (status === 'verified') return 'emerald'
  if (status === 'rejected' || status === 'aborted_toctou' || status === 'budget_exhausted') return 'crimson'
  if (status === 'canceled') return 'slate'
  return 'amber'
}

export function SuiteWorkbench({ desktop }: { desktop?: DesktopBridge }) {
  const [section, setSection] = useState<SuiteSection>('charters')
  const [snapshot, setSnapshot] = useState<OrgSnapshot>(EMPTY_ORG_SNAPSHOT)
  const [selectedOrgId, setSelectedOrgId] = useState<string>()
  const [selectedRunId, setSelectedRunId] = useState<string>()
  const [runDetail, setRunDetail] = useState<OrgRunDetail>()
  const [certCheck, setCertCheck] = useState<OrgCertificateVerification>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()

  const selectedRunIdRef = useRef<string | undefined>(undefined)
  const snapshotRef = useRef<OrgSnapshot>(EMPTY_ORG_SNAPSHOT)
  const snapshotSeqRef = useRef(0)
  const detailSeqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const invokeOrg = useCallback(async <T,>(cmd: OrgBridgeCommand): Promise<T> => {
    if (!desktop?.orgs) {
      throw new Error('Institutional control plane requires the Omnicog desktop daemon.')
    }
    return desktop.orgs(cmd) as Promise<T>
  }, [desktop])

  const loadRunDetails = useCallback(async (runId: string) => {
    if (!desktop?.orgs) return
    const seq = ++detailSeqRef.current
    const detail = await invokeOrg<OrgRunDetail>({ type: 'getRun', runId })
    if (!mountedRef.current || seq !== detailSeqRef.current) return
    // Fetch certificate verification before committing runDetail so verified runs never flash UNVERIFIED
    const cert = detail.state.certificate
      ? await invokeOrg<OrgCertificateVerification>({ type: 'getCertificate', runId }).catch(() => undefined)
      : undefined
    if (!mountedRef.current || seq !== detailSeqRef.current) return
    setRunDetail(detail)
    setCertCheck(cert)
  }, [desktop, invokeOrg])

  const refresh = useCallback(async (preferredRunId?: string) => {
    if (!desktop?.orgs) return
    const seq = ++snapshotSeqRef.current
    try {
      const snap = await invokeOrg<OrgSnapshot>({ type: 'snapshot' })
      if (!mountedRef.current || seq !== snapshotSeqRef.current) return
      snapshotRef.current = snap
      setSnapshot(snap)
      setSelectedOrgId(cur => (cur && snap.orgs.some(o => o.id === cur)) ? cur : snap.orgs[0]?.id)
      const currentRun = selectedRunIdRef.current
      const activeId = preferredRunId
        ?? (currentRun && snap.runs.some(r => r.runId === currentRun) ? currentRun : snap.runs[0]?.runId)
      if (activeId) {
        selectedRunIdRef.current = activeId
        setSelectedRunId(activeId)
        await loadRunDetails(activeId)
      } else {
        detailSeqRef.current += 1
        selectedRunIdRef.current = undefined
        setSelectedRunId(undefined)
        setRunDetail(undefined)
        setCertCheck(undefined)
      }
      if (mountedRef.current && seq === snapshotSeqRef.current) {
        setError(undefined)
      }
    } catch (err) {
      if (mountedRef.current && seq === snapshotSeqRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load institutional state.')
      }
    }
  }, [desktop, invokeOrg, loadRunDetails])

  useEffect(() => {
    void refresh()
    if (!desktop?.watchState) return
    return desktop.watchState(() => { void refresh() })
  }, [desktop, refresh])

  const withBusy = async <T,>(
    fn: () => Promise<T>,
    getPreferredRunId?: (result: T) => string | undefined,
  ): Promise<{ ok: true; value: T } | { ok: false }> => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const value = await fn()
      const preferredRunId = getPreferredRunId?.(value)
      await refresh(preferredRunId)
      return { ok: true, value }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Institutional operation failed.')
      }
      return { ok: false }
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const handleCreateOrg = async (req: CreateOrgRequest): Promise<boolean> => {
    const res = await withBusy(async () => {
      const created = await invokeOrg<OrgRecord>({ type: 'createOrg', payload: req })
      setSelectedOrgId(created.id)
      return created
    })
    return res.ok
  }

  const handleUpdateBudget = async (org: OrgRecord, maxUsd: number, enableShadow: boolean): Promise<void> => {
    await withBusy(async () => {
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
  }

  const handleStartRun = async (orgId: string, req: StartOrgRunRequest): Promise<void> => {
    await withBusy(
      async () => {
        const summary = await invokeOrg<OrgRunSummary>({ type: 'startRun', orgId, payload: req })
        selectedRunIdRef.current = summary.runId
        setSelectedRunId(summary.runId)
        setSection('observatory')
        return summary
      },
      summary => summary.runId,
    )
  }

  const handleResolveDocket = async (runId: string, docketId: string, req: ResolveDocketRequest): Promise<void> => {
    const runMeta = snapshotRef.current.runs.find(r => r.runId === runId)
    const payload: ResolveDocketRequest = {
      ...req,
      awaitSettled: req.awaitSettled ?? (runMeta ? runMeta.executionMode === 'simulated_demo' : false),
    }
    await withBusy(
      async () => {
        await invokeOrg({ type: 'resolveDocket', runId, docketId, payload })
      },
      () => runId,
    )
  }

  const handleCancelRun = async (runId: string): Promise<void> => {
    await withBusy(
      async () => {
        await invokeOrg({ type: 'cancelRun', runId, payload: { reason: 'Canceled from Observatory UI' } })
      },
      () => runId,
    )
  }

  const handleInjectChaos = async (runId: string, req: InjectChaosRequest): Promise<void> => {
    await withBusy(
      async () => {
        await invokeOrg({ type: 'injectChaos', runId, payload: req })
      },
      () => runId,
    )
  }

  const handleForkRun = async (runId: string, req: ForkOrgRunRequest): Promise<void> => {
    await withBusy(
      async () => {
        const forked = await invokeOrg<OrgRunSummary>({ type: 'forkRun', runId, payload: req })
        selectedRunIdRef.current = forked.runId
        setSelectedRunId(forked.runId)
        setSection('observatory')
        return forked
      },
      forked => forked.runId,
    )
  }

  const handleInvalidateCrystals = async (
    orgIds: string[],
    req: InvalidateCrystalsRequest,
  ): Promise<{ affectedIds: string[] } | undefined> => {
    const res = await withBusy(async () => {
      const affectedIds: string[] = []
      for (const orgId of orgIds) {
        const out = await invokeOrg<{ affectedIds: string[] }>({ type: 'invalidateCrystals', orgId, payload: req })
        affectedIds.push(...out.affectedIds)
      }
      return { affectedIds }
    })
    return res.ok ? res.value : undefined
  }

  const handleExportTrace = async (runId: string): Promise<void> => {
    const res = await withBusy(async () => {
      const trace = await invokeOrg<OtlpTraceExport>({ type: 'getTrace', runId })
      download(`${runId}.otlp.json`, JSON.stringify(trace, null, 2), 'application/json')
      return trace
    })
    if (res.ok && mountedRef.current) {
      const spanCount = res.value?.resourceSpans?.[0]?.scopeSpans?.[0]?.spans?.length ?? 0
      setNotice(`Exported zero-prose OTLP/JSON trace for ${runId} (${spanCount} spans).`)
    }
  }

  const handleBackupStore = async (): Promise<void> => {
    const res = await withBusy(async () =>
      invokeOrg<{ backupDir: string; manifestSha256: string }>({ type: 'backupStore', payload: {} }),
    )
    if (res.ok && mountedRef.current) {
      const shaShort = res.value?.manifestSha256?.slice(0, 16) ?? 'verified'
      setNotice(`Verified hot SQLite backup saved to ${res.value?.backupDir ?? 'org-backups'} (manifest SHA-256: ${shaShort}…).`)
    }
  }

  const selectRun = (id: string) => {
    selectedRunIdRef.current = id
    setSelectedRunId(id)
    void loadRunDetails(id).catch(err => {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load run details.')
      }
    })
  }

  return (
    <div className="cie-workbench">
      {/* Sleek Single-Row Command Bar */}
      <header className="cie-topbar">
        <div className="cie-topbar-left">
          <h2 className="cie-topbar-title">Collective Intelligence Suite</h2>
          <nav className="cie-subnav cie-segmented" aria-label="Collective Intelligence sections">
            <button
              type="button"
              className={'cie-tab' + (section === 'observatory' ? ' active' : '')}
              aria-current={section === 'observatory' ? 'page' : undefined}
              onClick={() => setSection('observatory')}
            >
              <Eye size={14} /> Observatory
            </button>
            <button
              type="button"
              className={'cie-tab' + (section === 'charters' ? ' active' : '')}
              aria-current={section === 'charters' ? 'page' : undefined}
              onClick={() => setSection('charters')}
            >
              <Building2 size={14} /> Charters
              <span className="cie-seg-count">{snapshot.orgs.length}</span>
            </button>
            <button
              type="button"
              className={'cie-tab' + (section === 'crystals' ? ' active' : '')}
              aria-current={section === 'crystals' ? 'page' : undefined}
              onClick={() => setSection('crystals')}
            >
              <Database size={14} /> Crystal Vault
              <span className="cie-seg-count">{snapshot.crystals.length}</span>
            </button>
            <button
              type="button"
              className={'cie-tab' + (section === 'governance' ? ' active' : '')}
              aria-current={section === 'governance' ? 'page' : undefined}
              onClick={() => setSection('governance')}
            >
              <Gavel size={14} /> Governance
              {snapshot.openDockets.length > 0 && (
                <span className="cie-seg-count amber">{snapshot.openDockets.length}</span>
              )}
            </button>
          </nav>
        </div>

        <div className="cie-topbar-right">
          <button type="button" className="cie-btn-ghost" disabled={busy || !desktop?.orgs} onClick={() => void handleBackupStore()}>
            <HardDriveDownload size={14} /> Hot Backup
          </button>
          <button type="button" className="cie-btn-ghost" disabled={busy || !desktop?.orgs} onClick={() => void refresh()}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </header>

      {!desktop?.orgs && (
        <p className="callout" role="status">
          Running in static browser preview without desktop daemon IPC. Launch Omnicog Desktop to execute live or simulated institutional runs.
        </p>
      )}
      {notice && (
        <div className="cie-notice-bar" role="status">
          <span>{notice}</span>
          <button type="button" className="cie-btn-ghost" onClick={() => setNotice(undefined)}>Dismiss</button>
        </div>
      )}
      {error && <p className="callout warning" role="alert">{error}</p>}

      {section === 'observatory' && (
        snapshot.runs.length > 0 ? (
          <div className="cie-obs-layout">
            <aside className="cie-run-rail" aria-label="Institutional runs">
              <div className="cie-run-rail-head">
                <span>Runs</span>
                <span className="cie-mono-tight muted">{snapshot.runs.length}</span>
              </div>
              <div className="cie-run-rail-list">
                {snapshot.runs.map(r => {
                  const active = r.runId === selectedRunId
                  return (
                    <button
                      key={r.runId}
                      type="button"
                      className={'cie-run-item' + (active ? ' active' : '')}
                      aria-current={active ? 'true' : undefined}
                      onClick={() => selectRun(r.runId)}
                    >
                      <div className="cie-run-item-top">
                        <span className={'cie-status-dot ' + runDotTone(r.status)} />
                        <strong className="cie-run-item-org">{r.orgName}</strong>
                      </div>
                      <p className="cie-run-item-obj">{r.objective}</p>
                      <div className="cie-run-item-foot">
                        <span>{r.status.replace(/_/g, ' ')}</span>
                        <span>${r.costUsd.toFixed(4)}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </aside>

            <div className="cie-obs-main">
              {runDetail ? (
                <InstitutionObservatory
                  key={runDetail.state.runId}
                  detail={runDetail}
                  certificateCheck={certCheck}
                  snapshot={snapshot}
                  onResolveDocket={handleResolveDocket}
                  onCancelRun={handleCancelRun}
                  onInjectChaos={handleInjectChaos}
                  onForkRun={handleForkRun}
                  onExportTrace={handleExportTrace}
                  busy={busy}
                />
              ) : (
                <section className="cie-card">
                  <p className="muted">Loading run telemetry…</p>
                </section>
              )}
            </div>
          </div>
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
          key={runDetail?.state.runId ?? 'no-run'}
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
