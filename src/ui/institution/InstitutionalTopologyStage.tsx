import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  Gavel,
  Lock,
  LockOpen,
  Pause,
  Play,
  ShieldAlert,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react'
import type { OrgCertificateVerification, OrgRunDetail } from '../../shared/org-protocol.js'
import { buildTopologySnapshot, MODEL_FAMILY_PALETTE } from './topology-model.js'
import type { TopologyAgentNode, TopologyReceiptNode } from './topology-model.js'

type Selection =
  | { kind: 'agent'; id: string }
  | { kind: 'receipt'; id: string }
  | { kind: 'certificate' }
  | null

function statusBadgeMeta(status: TopologyAgentNode['status']): { label: string; tone: string } {
  switch (status) {
    case 'running': return { label: 'Live', tone: 'cobalt' }
    case 'submitted': return { label: 'Submitted', tone: 'emerald' }
    case 'refuted': return { label: 'Refuted', tone: 'crimson' }
    case 'failed': return { label: 'Fault', tone: 'amber' }
    case 'skipped': return { label: 'Skipped', tone: 'slate' }
    default: return { label: 'Standby', tone: 'slate' }
  }
}

function visibilityCaption(visibility: string, quarantineActive: boolean, status: string): string {
  if (status === 'skipped') return 'Skipped via bounded reorg'
  if (quarantineActive) return 'Blind quarantine · self_only'
  switch (visibility) {
    case 'self_only': return 'Blind · self_only'
    case 'anonymized_claims_and_receipts': return 'Anonymized claims & receipts'
    case 'checked_evidence_packets': return 'Zero-prose checked evidence'
    case 'full_transcript': return 'Full transcript'
    default: return visibility.replace(/_/g, ' ')
  }
}

export function InstitutionalTopologyStage({
  detail,
  certificateCheck,
  certificateLoading = false,
}: {
  detail: OrgRunDetail
  certificateCheck?: OrgCertificateVerification
  certificateLoading?: boolean
}) {
  const [replaySeq, setReplaySeq] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [selection, setSelection] = useState<Selection>(null)

  const snap = useMemo(() => buildTopologySnapshot(detail, replaySeq), [detail, replaySeq])
  const maxSeqRef = useRef(snap.maxSeq)
  maxSeqRef.current = snap.maxSeq

  // Reset replay/selection cleanly if runId switches without remounting
  useEffect(() => {
    setReplaySeq(null)
    setPlaying(false)
    setSelection(null)
  }, [detail.state.runId])

  // Pure playback interval (never calls setPlaying inside setReplaySeq updater)
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      setReplaySeq(cur => {
        const cap = maxSeqRef.current
        if (cap <= 1) return null
        const next = (cur ?? 0) + 1
        return next >= cap ? null : next
      })
    }, 650)
    return () => clearInterval(timer)
  }, [playing])

  // Stop playback cleanly once cursor reaches live head
  useEffect(() => {
    if (playing && (replaySeq === null || replaySeq >= snap.maxSeq || snap.maxSeq <= 1)) {
      setPlaying(false)
    }
  }, [playing, replaySeq, snap.maxSeq])

  const selectedAgent: TopologyAgentNode | undefined = useMemo(() => {
    if (selection?.kind !== 'agent') return undefined
    for (const ch of snap.chambers) {
      const found = ch.agents.find(a => a.id === selection.id)
      if (found) return found
    }
    return undefined
  }, [selection, snap.chambers])

  const selectedReceipt: TopologyReceiptNode | undefined = useMemo(() => {
    if (selection?.kind !== 'receipt') return undefined
    return snap.receipts.find(r => r.receipt.id === selection.id)
  }, [selection, snap.receipts])

  // Strict integrity evaluation: NEVER render green on tampered ledger or unverified signature!
  const chainOk = detail.ledgerValid && (certificateCheck?.ledgerValid ?? true)
  const sigVerified = certificateCheck ? certificateCheck.signatureValid : null
  const integrityFailed = !chainOk || sigVerified === false
  const fullyVerified = chainOk && sigVerified === true
  const certAlgLabel = snap.certificate?.signatureAlgorithm === 'hmac-sha256' ? 'HMAC-SHA256' : 'Ed25519'
  const quarantineChamber = snap.chambers.find(c => c.quarantineActive)
  const activeTick = snap.ticks.find(t => t.seq === snap.activeSeq)
  const progressPct = snap.maxSeq > 0 ? Math.min(100, Math.max(0, (snap.activeSeq / snap.maxSeq) * 100)) : 0

  return (
    <section className="cie-blueprint" aria-label="Retina Vector Cognitive Observatory">
      {/* Compact Blueprint Top Bar */}
      <div className="cie-blueprint-bar">
        <div className="cie-blueprint-status">
          {quarantineChamber ? (
            <>
              <span className="cie-isolation-pill active">
                <Lock size={12} /> Round-1 Quarantine Active · 0 Peer Leak
              </span>
            </>
          ) : (
            <span className="cie-isolation-pill settled">
              <LockOpen size={12} />
              {snap.projectedStatus === 'queued'
                ? 'Awaiting Run Start'
                : snap.projectedStatus === 'awaiting_docket'
                  ? 'Paused at Executive Docket'
                  : 'All Phase Barriers Settled'}
            </span>
          )}
          {detail.parentRunId && (
            <span className="cie-fork-chip">Forked @ #{detail.forkedFromSeq}</span>
          )}
        </div>

        <div className="cie-legend-row" aria-label="Model lineage legend">
          {(['anthropic', 'openai', 'google', 'open-weight'] as const).map(fam => {
            const p = MODEL_FAMILY_PALETTE[fam]
            return (
              <span key={fam} className="cie-legend-item">
                <i style={{ background: p.accent }} />
                {p.label}
              </span>
            )
          })}
        </div>
      </div>

      {/* Main Blueprint Stage + Optional Slide-In Forensic Inspector */}
      <div className={'cie-blueprint-workspace' + (selection ? ' has-inspector' : '')}>
        <div className="cie-blueprint-canvas" role="group" aria-label={`Institutional topology graph with ${snap.chambers.length} phase chambers and ${snap.receipts.length} evidence receipts`}>
          {/* Architectural Pipeline Row */}
          <div className="cie-pipeline">
            {snap.chambers.map((ch, idx) => {
              const isSkipped = ch.status === 'skipped'
              return (
                <div key={ch.phaseId} className="cie-pipeline-segment">
                  {idx > 0 && (
                    <div className="cie-phase-connector" aria-hidden="true">
                      <svg className="cie-stage-svg cie-connector-svg" viewBox="0 0 28 24" width="28" height="24">
                        <line
                          x1="2"
                          y1="12"
                          x2="22"
                          y2="12"
                          stroke={isSkipped ? '#c98223' : '#b7c4ba'}
                          strokeWidth="1.6"
                          strokeDasharray={isSkipped ? '3 3' : undefined}
                        />
                        <polyline
                          points="17,7 23,12 17,17"
                          fill="none"
                          stroke={isSkipped ? '#c98223' : '#8ea094'}
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </div>
                  )}

                  <div
                    className={
                      'cie-phase-col' +
                      (ch.quarantineActive ? ' is-quarantined' : '') +
                      (isSkipped ? ' is-skipped' : '') +
                      (ch.status === 'active' ? ' is-active' : '')
                    }
                  >
                    <div className="cie-phase-head">
                      <div className="cie-phase-kicker-row">
                        <span className="cie-phase-num">0{ch.phaseIndex + 1}</span>
                        <span className={'cie-phase-state-dot ' + ch.status} />
                      </div>
                      <h3 className="cie-phase-title">{ch.title}</h3>
                      <span className="cie-phase-vis">
                        {visibilityCaption(ch.visibility, ch.quarantineActive, ch.status)}
                      </span>
                    </div>

                    {isSkipped && (
                      <div className="cie-reorg-skip-pill">
                        <Sparkles size={12} /> Reorg skip · unanimous clean
                      </div>
                    )}

                    <div className="cie-agent-stack">
                      {ch.agents.map((ag, agIdx) => {
                        const pal = MODEL_FAMILY_PALETTE[ag.family]
                        const meta = statusBadgeMeta(ag.status)
                        const isSelected = selection?.kind === 'agent' && selection.id === ag.id
                        return (
                          <div key={ag.id} className="cie-agent-slot">
                            <button
                              type="button"
                              className={'cie-agent-card' + (isSelected ? ' is-selected' : '') + (ag.status === 'skipped' ? ' is-muted' : '')}
                              aria-pressed={isSelected}
                              onClick={() => setSelection(isSelected ? null : { kind: 'agent', id: ag.id })}
                              style={{ borderLeftColor: pal.accent }}
                            >
                              <div className="cie-agent-top">
                                <span
                                  className="cie-family-code"
                                  style={{ background: pal.bg, color: pal.inkLight, borderColor: pal.border }}
                                >
                                  {pal.badge}
                                </span>
                                <span className={'cie-status-tag ' + meta.tone}>{meta.label}</span>
                              </div>

                              <div className="cie-agent-identity">
                                <strong className="cie-agent-name">{ag.name}</strong>
                                <span className="cie-agent-model">{ag.kind} · {ag.model}</span>
                              </div>

                              <div className="cie-agent-foot">
                                <span className={'cie-stance-word ' + (ag.stance ?? 'none')}>
                                  {ag.stance ? ag.stance.toUpperCase() : '—'}
                                </span>
                                <span className="cie-agent-metrics">
                                  ${ag.costUsd.toFixed(4)} · {ag.receiptIds.length} rcpt · {ag.totalTokens}t
                                </span>
                              </div>
                            </button>

                            {ch.quarantineActive && agIdx < ch.agents.length - 1 && (
                              <div className="cie-quarantine-divider" aria-label="Round 1 blind quarantine barrier">
                                <span>Quarantine · 0 peer leak</span>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>

                    <div className="cie-phase-foot">
                      <span>{ch.agents.length} role{ch.agents.length === 1 ? '' : 's'}</span>
                      <span>
                        {ch.agents.filter(a => a.status === 'submitted' || a.status === 'refuted').length}/{ch.agents.length} submitted
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}

            {/* Final Arrow to Attestation Column */}
            <div className="cie-phase-connector" aria-hidden="true">
              <svg className="cie-connector-svg" viewBox="0 0 28 24" width="28" height="24">
                <line
                  x1="2"
                  y1="12"
                  x2="22"
                  y2="12"
                  stroke={snap.certificate ? '#1d7a59' : '#b7c4ba'}
                  strokeWidth="1.6"
                  strokeDasharray={snap.certificate ? undefined : '3 3'}
                />
                <polyline
                  points="17,7 23,12 17,17"
                  fill="none"
                  stroke={snap.certificate ? '#1d7a59' : '#8ea094'}
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>

            {/* Outcome Column: Executive Docket (if any) + Cryptographic Seal */}
            <div className="cie-outcome-col">
              {snap.docketNode && (
                <div className={'cie-docket-tile' + (snap.docketNode.openCount > 0 ? ' is-open' : ' is-resolved')}>
                  <div className="cie-docket-top">
                    <Gavel size={13} />
                    <span>
                      {snap.docketNode.openCount > 0 ? 'EXECUTIVE DOCKET OPEN' : 'DOCKET RESOLVED'}
                    </span>
                  </div>
                  <strong className="cie-docket-value">
                    {snap.docketNode.openCount > 0
                      ? `${snap.docketNode.openCount} Pending Ruling`
                      : snap.docketNode.summary || 'Resolved'}
                  </strong>
                  <span className="cie-docket-sub">
                    {snap.docketNode.openCount > 0
                      ? 'Human adjudication required to resume'
                      : 'Precedent recorded on ledger'}
                  </span>
                </div>
              )}

              <button
                type="button"
                className={
                  'cie-seal-tile' +
                  (selection?.kind === 'certificate' ? ' is-selected' : '') +
                  (integrityFailed ? ' is-tampered' : fullyVerified ? ' is-verified' : ' is-pending')
                }
                aria-pressed={selection?.kind === 'certificate'}
                onClick={() => setSelection(selection?.kind === 'certificate' ? null : { kind: 'certificate' })}
              >
                <div className="cie-seal-top">
                  {integrityFailed ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}
                  <span>{certAlgLabel.toUpperCase()} SEAL</span>
                </div>

                <strong className="cie-seal-verdict">
                  {snap.certificate
                    ? snap.certificate.verdict.toUpperCase()
                    : snap.projectedStatus.replace(/_/g, ' ').toUpperCase()}
                </strong>

                <div className="cie-seal-meta">
                  {snap.certificate && (
                    <span>n_eff = {snap.certificate.effectiveIndependentVotes.toFixed(2)}</span>
                  )}
                  <span className="cie-mono-tight">
                    {snap.certificate
                      ? snap.certificate.signingKeyId.slice(0, 22)
                      : 'Awaiting settlement'}
                  </span>
                </div>

                <div className={'cie-seal-status-pill' + (integrityFailed ? ' crimson' : fullyVerified ? ' emerald' : ' slate')}>
                  {!chainOk
                    ? 'CHAIN TAMPERED'
                    : sigVerified === false
                      ? 'INVALID SIGNATURE'
                      : fullyVerified
                        ? 'SIGNATURE + CHAIN OK'
                        : certificateLoading
                          ? 'VERIFYING…'
                          : snap.certificate
                            ? 'SIGNED'
                            : 'PENDING SEAL'}
                </div>
              </button>
            </div>
          </div>

          {/* Minority-Truth Lifeline Strip (only when dissent bypass fired) */}
          {snap.lifelines.length > 0 && (
            <div className="cie-lifeline-rail">
              <AlertOctagon size={14} />
              <div className="cie-lifeline-rail-body">
                <strong>Minority-Truth Lifeline</strong>
                <span>{snap.lifelines[0].summary}</span>
              </div>
              <ArrowRight size={13} className="cie-lifeline-arrow" />
              <span className="cie-status-tag crimson">
                {snap.lifelines[0].status.replace(/_/g, ' ')}
              </span>
            </div>
          )}

          {/* Verifiable Evidence Receipt Rail */}
          <div className="cie-receipt-dock">
            <div className="cie-receipt-dock-head">
              <span className="cie-receipt-dock-title">
                <FileCheck2 size={13} /> VERIFIABLE EVIDENCE RECEIPT RAIL ({snap.receipts.length})
              </span>
              <span className="cie-receipt-dock-hint">Click any node or receipt to open forensic details</span>
            </div>

            {snap.receipts.length === 0 ? (
              <div className="cie-receipt-empty">
                No sandboxed evidence receipts recorded at event #{snap.activeSeq}.
              </div>
            ) : (
              <div className="cie-receipt-grid">
                {snap.receipts.map(rn => {
                  const isSelected = selection?.kind === 'receipt' && selection.id === rn.receipt.id
                  const isTamper = Boolean(rn.receipt.oracleIntegrityFlag)
                  const tone = isTamper || !rn.receipt.passed ? 'crimson' : 'emerald'
                  return (
                    <button
                      key={rn.receipt.id}
                      type="button"
                      className={'cie-receipt-tile ' + tone + (isSelected ? ' is-selected' : '')}
                      aria-pressed={isSelected}
                      onClick={() => setSelection(isSelected ? null : { kind: 'receipt', id: rn.receipt.id })}
                    >
                      <div className="cie-receipt-top">
                        <span className="cie-receipt-id" title={rn.receipt.id}>{rn.receipt.id}</span>
                        <span className={'cie-status-tag ' + tone}>
                          {isTamper ? 'TAMPER' : rn.receipt.passed ? 'PASS' : 'FAIL'}
                        </span>
                      </div>
                      <div className="cie-receipt-sub">
                        <span>{rn.receipt.kind}</span>
                        <span>exit {rn.receipt.exitCode ?? '—'}</span>
                        <span>sha {rn.receipt.rawOutputHash.slice(0, 10)}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* Clean Light-Surface Forensic Inspector Drawer */}
        {selection && (
          <aside className="cie-inspector-panel" aria-label="Forensic Inspector">
            <div className="cie-inspector-head">
              <strong>
                {selection.kind === 'agent' && 'Agent Forensic View'}
                {selection.kind === 'receipt' && 'Evidence Receipt'}
                {selection.kind === 'certificate' && 'Cryptographic Attestation'}
              </strong>
              <button
                type="button"
                className="cie-icon-close"
                aria-label="Close inspector"
                onClick={() => setSelection(null)}
              >
                <X size={14} />
              </button>
            </div>

            {selection.kind === 'agent' && selectedAgent && (
              <div className="cie-inspector-body">
                <div className="cie-inspector-title-row">
                  <strong>{selectedAgent.name}</strong>
                  <span className={'cie-status-tag ' + statusBadgeMeta(selectedAgent.status).tone}>
                    {statusBadgeMeta(selectedAgent.status).label}
                  </span>
                </div>
                <small className="cie-mono muted">
                  {selectedAgent.family} · {selectedAgent.model} · ${selectedAgent.costUsd.toFixed(4)} · {selectedAgent.totalTokens} tok
                </small>

                {selectedAgent.error && (
                  <div className="cie-inspector-card crimson">
                    <span className="cie-inspector-label"><AlertOctagon size={12} /> Runtime Fault</span>
                    <p>{selectedAgent.error}</p>
                  </div>
                )}

                {selectedAgent.claim ? (
                  <>
                    <div className="cie-inspector-card">
                      <span className="cie-inspector-label">Raw Internal Claim ({selectedAgent.claim.stance.toUpperCase()})</span>
                      <p>{selectedAgent.claim.neutralPremise}</p>
                      <small className="cie-mono muted">
                        id {selectedAgent.claim.claimId} · rawHash {selectedAgent.claim.rawTextHash.slice(0, 12)}
                      </small>
                    </div>
                    <div className="cie-inspector-card">
                      <span className="cie-inspector-label">Scrubbed Peer View (What Peers Saw)</span>
                      <p>
                        {selectedAgent.disclosed
                          ? selectedAgent.disclosed.neutralPremise
                          : 'Quarantined — withheld from peers in this phase.'}
                      </p>
                      {selectedAgent.disclosed && (
                        <small className="cie-mono muted">
                          slot {selectedAgent.disclosed.anonymizedSlotId} · {selectedAgent.disclosed.evidenceReceiptIds.length} receipt(s)
                        </small>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="cie-inspector-empty">No claim submitted at sequence #{snap.activeSeq}.</p>
                )}
              </div>
            )}

            {selection.kind === 'receipt' && selectedReceipt && (
              <div className="cie-inspector-body">
                <div className="cie-inspector-title-row">
                  <strong className="cie-mono">{selectedReceipt.receipt.id}</strong>
                  <span className={'cie-status-tag ' + (selectedReceipt.receipt.passed ? 'emerald' : 'crimson')}>
                    {selectedReceipt.receipt.passed ? 'PASS' : 'FAIL'}
                  </span>
                </div>
                <div className="cie-inspector-card">
                  <span className="cie-inspector-label">Command / Source</span>
                  <p className="cie-mono">{selectedReceipt.receipt.commandOrUri}</p>
                  <small className="cie-mono muted">
                    kind={selectedReceipt.receipt.kind} · exit={selectedReceipt.receipt.exitCode ?? 'n/a'} · sandbox={String(selectedReceipt.receipt.executedInSandbox)}
                  </small>
                </div>
                <div className="cie-inspector-card">
                  <span className="cie-inspector-label">Artifact Pin & Output Hash</span>
                  <small className="cie-mono">artifact: {selectedReceipt.receipt.artifactRef}</small>
                  <small className="cie-mono">pin: {selectedReceipt.receipt.versionPin}</small>
                  <small className="cie-mono">sha256: {selectedReceipt.receipt.rawOutputHash}</small>
                </div>
              </div>
            )}

            {selection.kind === 'certificate' && (
              <div className="cie-inspector-body">
                {snap.certificate ? (
                  <>
                    <div className="cie-inspector-title-row">
                      <strong>{snap.certificate.verdict.toUpperCase()}</strong>
                      <span className={'cie-status-tag ' + (integrityFailed ? 'crimson' : fullyVerified ? 'emerald' : 'slate')}>
                        {!chainOk
                          ? 'Chain Tampered'
                          : sigVerified === false
                            ? 'Invalid Signature'
                            : fullyVerified
                              ? `${certAlgLabel} Verified`
                              : 'Signed'}
                      </span>
                    </div>
                    <div className="cie-inspector-card">
                      <span className="cie-inspector-label">Cryptographic Metadata</span>
                      <small className="cie-mono">algorithm: {snap.certificate.signatureAlgorithm ?? 'hmac-sha256'}</small>
                      <small className="cie-mono">keyId: {snap.certificate.signingKeyId}</small>
                      <small className="cie-mono">sig: {snap.certificate.signature.slice(0, 32)}…</small>
                      <small className="cie-mono">ledger: {detail.ledgerValid ? `valid (${detail.entries.length} entries)` : 'TAMPERED'}</small>
                    </div>
                    <div className="cie-inspector-card">
                      <span className="cie-inspector-label">Verdict Summary</span>
                      <p>{snap.certificate.summary}</p>
                    </div>
                  </>
                ) : (
                  <p className="cie-inspector-empty">
                    <CheckCircle2 size={13} /> Certificate has not been sealed at sequence #{snap.activeSeq}.
                  </p>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Sleek Time-Travel Scrubber Footer (No raw scrollbar pill wall!) */}
      {snap.maxSeq > 0 && (
        <div className="cie-scrubber-bar">
          <div className="cie-scrubber-controls">
            <button
              type="button"
              className="cie-scrubber-btn"
              aria-label="Step back"
              disabled={snap.activeSeq <= 1}
              onClick={() => {
                setPlaying(false)
                setReplaySeq(Math.max(1, snap.activeSeq - 1))
              }}
            >
              <SkipBack size={13} />
            </button>
            <button
              type="button"
              className="cie-scrubber-btn"
              aria-label={playing ? 'Pause replay' : 'Play replay'}
              disabled={snap.maxSeq <= 1}
              onClick={() => {
                if (!playing && (replaySeq === null || replaySeq >= snap.maxSeq)) {
                  setReplaySeq(1)
                }
                setPlaying(p => !p)
              }}
            >
              {playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <button
              type="button"
              className="cie-scrubber-btn"
              aria-label="Step forward"
              disabled={replaySeq === null || snap.activeSeq >= snap.maxSeq}
              onClick={() => {
                setPlaying(false)
                const next = snap.activeSeq + 1
                setReplaySeq(next >= snap.maxSeq ? null : next)
              }}
            >
              <SkipForward size={13} />
            </button>
          </div>

          <div className="cie-track-wrap">
            <div className="cie-track-rail" aria-hidden="true">
              <div className="cie-track-fill" style={{ width: `${progressPct}%` }} />
              {snap.ticks.map(t => {
                const leftPct = snap.maxSeq > 1 ? ((t.seq - 1) / (snap.maxSeq - 1)) * 100 : 100
                return (
                  <span
                    key={t.seq}
                    className={'cie-track-notch tone-' + t.tone + (t.seq === snap.activeSeq ? ' is-current' : '')}
                    style={{ left: `${leftPct}%` }}
                  />
                )
              })}
            </div>
            <input
              type="range"
              className="cie-scrubber-range"
              aria-label="Replay ledger sequence"
              min={1}
              max={snap.maxSeq}
              value={snap.activeSeq}
              onChange={e => {
                setPlaying(false)
                const val = Number(e.target.value)
                setReplaySeq(val >= snap.maxSeq ? null : val)
              }}
            />
          </div>

          <div className="cie-scrubber-readout">
            <span className="cie-mono-tight">
              #{snap.activeSeq} / {snap.maxSeq}
            </span>
            {activeTick && (
              <span className="cie-scrubber-event-label" title={activeTick.shortLabel}>
                {activeTick.shortLabel}
              </span>
            )}
            {snap.isReplaying ? (
              <button
                type="button"
                className="cie-scrubber-live-btn"
                onClick={() => {
                  setPlaying(false)
                  setReplaySeq(null)
                }}
              >
                Live
              </button>
            ) : (
              <span className="cie-live-dot-label"><i /> Live</span>
            )}
          </div>
        </div>
      )}

      {snap.reorgNotes.length > 0 && (
        <div className="cie-blueprint-note">
          <Sparkles size={13} />
          <span>
            <strong>Bounded Reorganization:</strong>{' '}
            {snap.reorgNotes.map(r => `${r.action} ${r.targetPhaseId} (${r.reason})`).join(' · ')}
          </span>
        </div>
      )}
    </section>
  )
}
