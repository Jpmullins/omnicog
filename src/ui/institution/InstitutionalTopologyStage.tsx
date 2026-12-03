import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AlertOctagon,
  CheckCircle2,
  FileCode2,
  Lock,
  LockOpen,
  Pause,
  Play,
  Radio,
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

function statusBadgeMeta(status: TopologyAgentNode['status']): { label: string; color: string; bg: string } {
  switch (status) {
    case 'running': return { label: 'LIVE', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.16)' }
    case 'submitted': return { label: 'SUBMITTED', color: '#34d399', bg: 'rgba(52, 211, 153, 0.16)' }
    case 'refuted': return { label: 'REFUTED', color: '#fb7185', bg: 'rgba(251, 113, 133, 0.18)' }
    case 'failed': return { label: 'FAULT', color: '#f97316', bg: 'rgba(249, 115, 22, 0.18)' }
    case 'skipped': return { label: 'SKIPPED', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.14)' }
    default: return { label: 'STANDBY', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.14)' }
  }
}

export function InstitutionalTopologyStage({
  detail,
  certificateCheck,
}: {
  detail: OrgRunDetail
  certificateCheck?: OrgCertificateVerification
}) {
  const uid = useId().replace(/:/g, '')
  const gridId = `cie-dot-grid-${uid}`
  const hatchId = `cie-quarantine-hatch-${uid}`
  const lifelineGradId = `cie-lifeline-grad-${uid}`
  const sealGradId = `cie-seal-grad-${uid}`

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

  // Pure playback interval (never calls setPlaying inside setReplaySeq updater; never restarts on live growth!)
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
  const certAlgLabel = snap.certificate?.signatureAlgorithm === 'hmac-sha256' ? 'HMAC' : 'Ed25519'

  return (
    <section className="cie-stage-shell" aria-label="Retina Vector Cognitive Observatory">
      <div className="cie-stage-topbar">
        <div className="cie-stage-title-group">
          <span className="cie-stage-kicker">
            <Radio size={13} /> COGNITIVE OBSERVATORY
          </span>
          <strong className="cie-stage-heading">
            {detail.state.spec.name} · Institutional Execution Graph
          </strong>
          <span className="cie-stage-pill">
            {detail.parentRunId ? `Fork @ #${detail.forkedFromSeq}` : detail.state.runId}
          </span>
        </div>

        <div className="cie-stage-legend" aria-label="Model lineage legend">
          {(['anthropic', 'openai', 'google', 'open-weight'] as const).map(fam => {
            const p = MODEL_FAMILY_PALETTE[fam]
            return (
              <span key={fam} className="cie-legend-chip">
                <i style={{ background: p.accent }} />
                {p.label}
              </span>
            )
          })}
        </div>
      </div>

      <div className="cie-stage-body">
        <div className="cie-stage-canvas-wrap">
          <svg
            className="cie-stage-svg"
            viewBox={`0 0 ${snap.width} ${snap.height}`}
            role="group"
            aria-label={`Institutional topology graph with ${snap.chambers.length} phase chambers and ${snap.receipts.length} evidence receipts`}
          >
            <defs>
              <pattern id={gridId} width="20" height="20" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="1" fill="rgba(148, 163, 184, 0.16)" />
              </pattern>
              <pattern id={hatchId} width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                <line x1="0" y1="0" x2="0" y2="10" stroke="rgba(16, 185, 129, 0.22)" strokeWidth="2.5" />
              </pattern>
              <linearGradient id={lifelineGradId} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#fb7185" />
                <stop offset="100%" stopColor="#f43f5e" />
              </linearGradient>
              <linearGradient id={sealGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="rgba(16, 185, 129, 0.22)" />
                <stop offset="100%" stopColor="rgba(56, 189, 248, 0.08)" />
              </linearGradient>
            </defs>

            {/* Technical dot-matrix backdrop */}
            <rect x="0" y="0" width={snap.width} height={snap.height} fill="#090f15" />
            <rect x="0" y="0" width={snap.width} height={snap.height} fill={`url(#${gridId})`} />

            {/* Phase Chamber Swimlanes */}
            {snap.chambers.map(ch => {
              const borderStroke = ch.quarantineActive
                ? '#10b981'
                : ch.status === 'skipped'
                  ? 'rgba(148, 163, 184, 0.28)'
                  : ch.status === 'active'
                    ? '#38bdf8'
                    : ch.status === 'settled'
                      ? 'rgba(52, 211, 153, 0.48)'
                      : 'rgba(148, 163, 184, 0.18)'
              return (
                <g key={ch.phaseId} className="cie-svg-chamber">
                  <rect
                    x={ch.x}
                    y={ch.y}
                    width={ch.w}
                    height={ch.h}
                    rx="12"
                    fill={ch.status === 'skipped' ? 'rgba(15, 23, 42, 0.45)' : 'rgba(15, 23, 34, 0.86)'}
                    stroke={borderStroke}
                    strokeWidth={ch.quarantineActive || ch.status === 'active' ? 1.6 : 1}
                    strokeDasharray={ch.quarantineActive || ch.status === 'skipped' ? '6 4' : undefined}
                  />
                  {ch.quarantineActive && (
                    <rect
                      x={ch.x + 1}
                      y={ch.y + 1}
                      width={ch.w - 2}
                      height={ch.h - 2}
                      rx="11"
                      fill={`url(#${hatchId})`}
                      opacity="0.65"
                    />
                  )}
                  <text x={ch.x + 14} y={ch.y + 22} fill="#e2e8f0" fontSize="12" fontWeight="700">
                    {ch.phaseIndex + 1}. {ch.title.slice(0, 26)}
                  </text>
                  <text x={ch.x + 14} y={ch.y + 39} fill="#94a3b8" fontSize="10" fontFamily="var(--mono)">
                    {ch.status === 'skipped'
                      ? 'SKIPPED (REORG SAVED)'
                      : ch.quarantineActive
                        ? 'QUARANTINE · self_only'
                        : ch.visibility.replace(/_/g, ' ')}
                  </text>

                  {/* Isolation curtains between Round-1 blind agents */}
                  {ch.quarantineActive && ch.agents.length > 1 && ch.agents.slice(0, -1).map((ag, idx) => {
                    const lineY = ag.y + ag.h + 9
                    return (
                      <g key={`curtain-${ag.id}-${idx}`}>
                        <line
                          x1={ch.x + 14}
                          y1={lineY}
                          x2={ch.x + ch.w - 14}
                          y2={lineY}
                          stroke="#10b981"
                          strokeWidth="1.2"
                          strokeDasharray="4 4"
                        />
                        <rect x={ch.x + ch.w / 2 - 42} y={lineY - 7} width="84" height="14" rx="7" fill="#06281e" stroke="#10b981" strokeWidth="0.8" />
                        <text x={ch.x + ch.w / 2} y={lineY + 3} textAnchor="middle" fill="#6ee7b7" fontSize="8.5" fontFamily="var(--mono)" fontWeight="700">
                          0 PEER LEAK
                        </text>
                      </g>
                    )
                  })}
                </g>
              )
            })}

            {/* Provenance, Barrier, Lifeline & Seal Conduits */}
            {snap.conduits.map(c => {
              const stroke = c.kind === 'minority_lifeline'
                ? `url(#${lifelineGradId})`
                : c.kind === 'evidence_tamper'
                  ? '#ef4444'
                  : c.kind === 'evidence_fail'
                    ? '#fb7185'
                    : c.kind === 'evidence_pass'
                      ? 'rgba(52, 211, 153, 0.6)'
                      : c.kind === 'certificate_seal'
                        ? (integrityFailed ? '#fb7185' : '#34d399')
                        : c.kind === 'barrier_open'
                          ? '#38bdf8'
                          : 'rgba(148, 163, 184, 0.25)'
              const width = c.kind === 'minority_lifeline' ? 2.6 : c.kind === 'evidence_tamper' ? 2.2 : 1.5
              return (
                <path
                  key={c.id}
                  d={c.d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={width}
                  strokeDasharray={c.kind === 'barrier_locked' ? '5 5' : c.animated ? '8 5' : undefined}
                  className={c.animated ? 'cie-conduit-flow' : undefined}
                />
              )
            })}

            {/* Crisp Vector Agent Instrument Tiles */}
            {snap.chambers.flatMap(ch => ch.agents).map(agent => {
              const pal = MODEL_FAMILY_PALETTE[agent.family]
              const st = statusBadgeMeta(agent.status)
              const isSelected = selection?.kind === 'agent' && selection.id === agent.id
              return (
                <g
                  key={agent.id}
                  className="cie-svg-interactive"
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  aria-label={`Inspect agent ${agent.name} (${agent.status})`}
                  onClick={() => setSelection({ kind: 'agent', id: agent.id })}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setSelection({ kind: 'agent', id: agent.id })
                    }
                  }}
                >
                  <rect
                    x={agent.x}
                    y={agent.y}
                    width={agent.w}
                    height={agent.h}
                    rx="10"
                    fill="#111b26"
                    stroke={isSelected ? '#f8fafc' : agent.status === 'refuted' ? '#fb7185' : pal.accent}
                    strokeWidth={isSelected ? 2.2 : 1.2}
                    opacity={agent.status === 'skipped' ? 0.45 : 1}
                  />
                  <rect x={agent.x} y={agent.y} width="5" height={agent.h} rx="2" fill={pal.accent} />

                  <rect x={agent.x + 13} y={agent.y + 11} width="36" height="17" rx="4" fill={pal.bg} stroke={pal.accent} strokeWidth="0.7" />
                  <text x={agent.x + 31} y={agent.y + 23} textAnchor="middle" fill={pal.accent} fontSize="9" fontWeight="700" fontFamily="var(--mono)">
                    {pal.badge}
                  </text>

                  <rect x={agent.x + agent.w - 72} y={agent.y + 11} width="62" height="17" rx="8" fill={st.bg} />
                  <text x={agent.x + agent.w - 41} y={agent.y + 23} textAnchor="middle" fill={st.color} fontSize="8.5" fontWeight="700" fontFamily="var(--mono)">
                    {st.label}
                  </text>

                  <text x={agent.x + 14} y={agent.y + 44} fill="#f1f5f9" fontSize="11.5" fontWeight="700">
                    {agent.name.slice(0, 24)}
                  </text>
                  <text x={agent.x + 14} y={agent.y + 59} fill="#94a3b8" fontSize="9.5" fontFamily="var(--mono)">
                    {agent.kind.toUpperCase()} · {agent.model.slice(0, 18)}
                  </text>

                  <line x1={agent.x + 12} y1={agent.y + 68} x2={agent.x + agent.w - 10} y2={agent.y + 68} stroke="rgba(148, 163, 184, 0.16)" />
                  <text x={agent.x + 14} y={agent.y + 82} fill="#cbd5e1" fontSize="9.5" fontFamily="var(--mono)">
                    {agent.stance ? agent.stance.toUpperCase() : '—'} · ${agent.costUsd.toFixed(4)}
                  </text>
                  <text x={agent.x + agent.w - 12} y={agent.y + 82} textAnchor="end" fill="#94a3b8" fontSize="9" fontFamily="var(--mono)">
                    {agent.receiptIds.length} rcpt · {agent.totalTokens.toLocaleString()}t
                  </text>
                </g>
              )
            })}

            {/* Executive Adjudication Docket Node */}
            {snap.docketNode && (
              <g className="cie-svg-docket">
                <rect
                  x={snap.docketNode.x}
                  y={snap.docketNode.y}
                  width={snap.docketNode.w}
                  height={snap.docketNode.h}
                  rx="10"
                  fill="rgba(136, 19, 55, 0.34)"
                  stroke="#fb7185"
                  strokeWidth="1.6"
                />
                <text x={snap.docketNode.x + 12} y={snap.docketNode.y + 21} fill="#fda4af" fontSize="10" fontWeight="700" fontFamily="var(--mono)">
                  {snap.docketNode.openCount > 0 ? 'EXECUTIVE DOCKET OPEN' : 'MINORITY VETO LOGGED'}
                </text>
                <text x={snap.docketNode.x + 12} y={snap.docketNode.y + 39} fill="#ffe4e6" fontSize="10">
                  {snap.docketNode.summary.slice(0, 26)}…
                </text>
                <text x={snap.docketNode.x + 12} y={snap.docketNode.y + 53} fill="#fda4af" fontSize="9" fontFamily="var(--mono)">
                  {snap.lifelines.length} lifeline(s) · {snap.docketNode.openCount} awaiting
                </text>
              </g>
            )}

            {/* Ed25519 Cryptographic Certificate Seal Node */}
            <g
              className="cie-svg-interactive"
              role="button"
              tabIndex={0}
              aria-pressed={selection?.kind === 'certificate'}
              aria-label="Inspect Organization Certificate Seal"
              onClick={() => setSelection({ kind: 'certificate' })}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setSelection({ kind: 'certificate' })
                }
              }}
            >
              <rect
                x={snap.sealNode.x}
                y={snap.sealNode.y}
                width={snap.sealNode.w}
                height={snap.sealNode.h}
                rx="12"
                fill={snap.certificate && !integrityFailed ? `url(#${sealGradId})` : 'rgba(15, 23, 34, 0.78)'}
                stroke={
                  integrityFailed
                    ? '#fb7185'
                    : !snap.certificate
                      ? 'rgba(148, 163, 184, 0.25)'
                      : snap.certificate.verdict === 'rejected'
                        ? '#fb7185'
                        : '#10b981'
                }
                strokeWidth={selection?.kind === 'certificate' ? 2.2 : 1.5}
              />
              <text x={snap.sealNode.x + 14} y={snap.sealNode.y + 24} fill="#94a3b8" fontSize="9.5" fontWeight="700" fontFamily="var(--mono)">
                {snap.certificate ? `${certAlgLabel.toUpperCase()} SEAL` : 'CERT SEAL'}
              </text>
              <text
                x={snap.sealNode.x + 14}
                y={snap.sealNode.y + 49}
                fill={
                  integrityFailed
                    ? '#fda4af'
                    : snap.certificate
                      ? (snap.certificate.verdict === 'verified' ? '#6ee7b7' : '#fda4af')
                      : '#cbd5e1'
                }
                fontSize="15"
                fontWeight="800"
                fontFamily="var(--mono)"
              >
                {snap.projectedStatus.replace(/_/g, ' ').toUpperCase()}
              </text>
              <text x={snap.sealNode.x + 14} y={snap.sealNode.y + 72} fill="#cbd5e1" fontSize="10" fontFamily="var(--mono)">
                {snap.certificate
                  ? `n_eff = ${snap.certificate.effectiveIndependentVotes.toFixed(2)}`
                  : `seq #${snap.activeSeq} / #${snap.maxSeq}`}
              </text>
              <text x={snap.sealNode.x + 14} y={snap.sealNode.y + 92} fill="#94a3b8" fontSize="9" fontFamily="var(--mono)">
                {snap.certificate
                  ? `key ${snap.certificate.signingKeyId.slice(0, 18)}`
                  : 'Awaiting settlement'}
              </text>
              <text
                x={snap.sealNode.x + 14}
                y={snap.sealNode.y + 112}
                fill={integrityFailed ? '#fb7185' : fullyVerified ? '#34d399' : '#94a3b8'}
                fontSize="9"
                fontWeight="700"
                fontFamily="var(--mono)"
              >
                {snap.certificate
                  ? (integrityFailed ? 'INTEGRITY WARNING' : fullyVerified ? 'SIGNATURE + CHAIN OK' : 'SIGNED (UNVERIFIED)')
                  : (chainOk ? 'CHAIN VALID' : 'CHAIN TAMPERED')}
              </text>
            </g>

            {/* Bottom Evidence Receipt Vault Rail */}
            {snap.receipts.length > 0 && (
              <text x="28" y={snap.receipts[0].y - 12} fill="#94a3b8" fontSize="10" fontWeight="700" fontFamily="var(--mono)">
                VERIFIABLE EVIDENCE RECEIPT RAIL ({snap.receipts.length})
              </text>
            )}
            {snap.receipts.map(rn => {
              const r = rn.receipt
              const isSelected = selection?.kind === 'receipt' && selection.id === r.id
              const accent = r.oracleIntegrityFlag ? '#ef4444' : r.passed ? '#10b981' : '#fb7185'
              return (
                <g
                  key={r.id}
                  className="cie-svg-interactive"
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  aria-label={`Inspect evidence receipt ${r.id}`}
                  onClick={() => setSelection({ kind: 'receipt', id: r.id })}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setSelection({ kind: 'receipt', id: r.id })
                    }
                  }}
                >
                  <rect
                    x={rn.x}
                    y={rn.y}
                    width={rn.w}
                    height={rn.h}
                    rx="8"
                    fill="#111b26"
                    stroke={isSelected ? '#f8fafc' : accent}
                    strokeWidth={isSelected ? 2 : 1.2}
                  />
                  <rect x={rn.x} y={rn.y} width="4" height={rn.h} rx="2" fill={accent} />
                  <text x={rn.x + 12} y={rn.y + 19} fill="#f1f5f9" fontSize="10.5" fontWeight="700" fontFamily="var(--mono)">
                    {r.id.slice(0, 16)} · {r.kind}
                  </text>
                  <text x={rn.x + rn.w - 10} y={rn.y + 19} textAnchor="end" fill={accent} fontSize="9" fontWeight="700" fontFamily="var(--mono)">
                    {r.oracleIntegrityFlag ? 'TAMPER' : r.passed ? 'PASS' : 'FAIL'}
                  </text>
                  <text x={rn.x + 12} y={rn.y + 36} fill="#94a3b8" fontSize="9" fontFamily="var(--mono)">
                    pin={r.versionPin.slice(0, 14)} · exit={r.exitCode ?? 'n/a'}
                  </text>
                  <text x={rn.x + 12} y={rn.y + 50} fill="#94a3b8" fontSize="8.5" fontFamily="var(--mono)">
                    sha={r.rawOutputHash.slice(0, 16)}…
                  </text>
                </g>
              )
            })}
          </svg>
        </div>

        {/* Inline Forensic Inspector Drawer */}
        {(selectedAgent || selectedReceipt || selection?.kind === 'certificate') && (
          <aside className="cie-inspector-drawer" aria-label="Forensic node inspector">
            <div className="cie-inspector-head">
              <strong>
                {selectedAgent
                  ? `Agent · ${selectedAgent.name}`
                  : selectedReceipt
                    ? `Receipt · ${selectedReceipt.receipt.id}`
                    : `${certAlgLabel} Certificate Seal`}
              </strong>
              <button type="button" className="cie-icon-close" aria-label="Close inspector" onClick={() => setSelection(null)}>
                <X size={14} />
              </button>
            </div>

            {selectedAgent && (
              <div className="cie-inspector-content">
                <div className="cie-actions">
                  <span className="cie-badge slate">{selectedAgent.family}</span>
                  <span className="cie-badge emerald">{selectedAgent.kind}</span>
                  <span className="cie-badge slate">{selectedAgent.status.toUpperCase()}</span>
                </div>
                <small className="cie-mono muted">
                  model={selectedAgent.model} · cost=${selectedAgent.costUsd.toFixed(5)} · {selectedAgent.totalTokens.toLocaleString()} tok · {selectedAgent.latencyMs}ms
                </small>
                {selectedAgent.claim ? (
                  <>
                    <div className="cie-inspector-block">
                      <span className="cie-metric-label">Raw Internal Premise ({selectedAgent.claim.stance})</span>
                      <p>{selectedAgent.claim.neutralPremise}</p>
                    </div>
                    <div className="cie-inspector-block">
                      <span className="cie-metric-label">
                        {selectedAgent.disclosed ? <><LockOpen size={11} /> Scrubbed Peer View ({selectedAgent.disclosed.anonymizedSlotId})</> : <><Lock size={11} /> Hidden Behind Barrier</>}
                      </span>
                      <p>{selectedAgent.disclosed?.neutralPremise ?? 'Not disclosed to peers at this replay cursor.'}</p>
                    </div>
                  </>
                ) : (
                  <p className="muted">{selectedAgent.error ? `Fault: ${selectedAgent.error}` : 'No claim submitted at this ledger sequence.'}</p>
                )}
              </div>
            )}

            {selectedReceipt && (
              <div className="cie-inspector-content">
                <div className="cie-actions">
                  <span className={'cie-badge ' + (selectedReceipt.receipt.oracleIntegrityFlag ? 'crimson' : selectedReceipt.receipt.passed ? 'emerald' : 'amber')}>
                    {selectedReceipt.receipt.oracleIntegrityFlag ? 'ORACLE TAMPER' : selectedReceipt.receipt.passed ? 'PASS' : 'FAIL (COUNTEREXAMPLE)'}
                  </span>
                  <span className="cie-badge slate">sandbox={String(selectedReceipt.receipt.executedInSandbox)}</span>
                </div>
                <div className="cie-inspector-block">
                  <span className="cie-metric-label"><FileCode2 size={11} /> Command / URI</span>
                  <small className="cie-mono">{selectedReceipt.receipt.commandOrUri}</small>
                </div>
                <small className="cie-mono muted">
                  artifact={selectedReceipt.receipt.artifactRef} · pin={selectedReceipt.receipt.versionPin} · exit={selectedReceipt.receipt.exitCode ?? 'n/a'}
                </small>
                <small className="cie-mono muted">rawOutputHash={selectedReceipt.receipt.rawOutputHash}</small>
                {selectedReceipt.receipt.oracleIntegrityFlag && (
                  <div className="cie-badge crimson"><ShieldAlert size={12} /> {selectedReceipt.receipt.oracleIntegrityFlag}</div>
                )}
              </div>
            )}

            {selection?.kind === 'certificate' && (
              <div className="cie-inspector-content">
                {snap.certificate ? (
                  <>
                    <div className="cie-actions">
                      <span className={'cie-badge ' + (snap.certificate.verdict === 'verified' ? 'emerald' : 'crimson')}>
                        {snap.certificate.verdict.toUpperCase()}
                      </span>
                      <span className={'cie-badge ' + (integrityFailed ? 'crimson' : fullyVerified ? 'emerald' : 'slate')}>
                        {integrityFailed
                          ? <><AlertOctagon size={12} /> Integrity Warning</>
                          : fullyVerified
                            ? <><CheckCircle2 size={12} /> {certAlgLabel} + Chain Verified</>
                            : `${certAlgLabel} Signed (Unverified)`}
                      </span>
                    </div>
                    <p>{snap.certificate.summary}</p>
                    <small className="cie-mono muted">
                      alg={snap.certificate.signatureAlgorithm ?? 'ed25519'} · key={snap.certificate.signingKeyId}
                    </small>
                    <small className="cie-mono muted">
                      sig={snap.certificate.signature.slice(0, 36)}…
                    </small>
                  </>
                ) : (
                  <p className="muted">Certificate has not been issued at sequence #{snap.activeSeq}.</p>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Built-in Vector Sequence Time-Travel Scrubber */}
      {snap.maxSeq > 0 && (
        <div className="cie-scrubber-bar" aria-label="Ledger sequence time-travel scrubber">
          <div className="cie-scrubber-controls">
            <button
              type="button"
              className="cie-scrubber-btn"
              aria-label="Step back one event"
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
                if (snap.maxSeq <= 1) return
                if (!playing && !snap.isReplaying) setReplaySeq(1)
                setPlaying(p => !p)
              }}
            >
              {playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <button
              type="button"
              className="cie-scrubber-btn"
              aria-label="Step forward one event"
              disabled={!snap.isReplaying}
              onClick={() => {
                setPlaying(false)
                const next = snap.activeSeq + 1
                setReplaySeq(next >= snap.maxSeq ? null : next)
              }}
            >
              <SkipForward size={13} />
            </button>
            {snap.isReplaying && (
              <button
                type="button"
                className="cie-scrubber-live-btn"
                onClick={() => {
                  setPlaying(false)
                  setReplaySeq(null)
                }}
              >
                <Sparkles size={12} /> Live Head
              </button>
            )}
          </div>

          <input
            type="range"
            className="cie-scrubber-range"
            aria-label="Replay ledger sequence"
            min={1}
            max={snap.maxSeq}
            value={Math.max(1, snap.activeSeq)}
            onChange={e => {
              setPlaying(false)
              const val = Number(e.target.value)
              setReplaySeq(val >= snap.maxSeq ? null : val)
            }}
          />

          <div className="cie-scrubber-meta">
            <span className="cie-mono">
              #{snap.activeSeq} / #{snap.maxSeq}
            </span>
            <span className="cie-scrubber-caption">
              {snap.ticks.find(t => t.seq === snap.activeSeq)?.shortLabel ?? 'Head'}
            </span>
          </div>
        </div>
      )}

      {/* Event tick markers */}
      {snap.ticks.length > 0 && (
        <div className="cie-tick-strip" role="group" aria-label="Ledger event markers">
          {snap.ticks.map(t => (
            <button
              key={t.seq}
              type="button"
              aria-pressed={t.seq === snap.activeSeq}
              className={`cie-tick-pill tone-${t.tone}` + (t.seq === snap.activeSeq ? ' active' : '')}
              title={`seq #${t.seq}: ${t.shortLabel}`}
              onClick={() => {
                setPlaying(false)
                setReplaySeq(t.seq >= snap.maxSeq ? null : t.seq)
              }}
            >
              #{t.seq} {t.shortLabel}
            </button>
          ))}
        </div>
      )}

      {snap.reorgNotes.length > 0 && (
        <div className="cie-stage-footer">
          <ShieldCheck size={14} />{' '}
          <strong>Bounded Reorganization:</strong>{' '}
          {snap.reorgNotes.map(n => `${n.action.toUpperCase()} ${n.targetPhaseId} (${n.reason})`).join(' · ')}
        </div>
      )}
    </section>
  )
}
