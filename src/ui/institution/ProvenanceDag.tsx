import { useState } from 'react'
import { Eye, EyeOff, FileCheck2, ShieldAlert, ShieldCheck } from 'lucide-react'
import type { OrgState } from '../../kernel/index.js'
import type { OrgCertificateVerification } from '../../shared/org-protocol.js'
import { pairClaimsWithDisclosedViews } from './view-models.js'

export function ProvenanceDag({
  state,
  certificateCheck,
}: {
  state: OrgState
  certificateCheck?: OrgCertificateVerification
}) {
  const [xrayMode, setXrayMode] = useState<'side_by_side' | 'peer_only' | 'raw_only'>('side_by_side')
  const pairs = pairClaimsWithDisclosedViews(state)
  const receipts = Object.values(state.evidenceReceipts)

  const certIntegrityOk = !certificateCheck || (certificateCheck.signatureValid && certificateCheck.ledgerValid)

  return (
    <div className="cie-grid-2">
      <section className="cie-card">
        <div className="cie-card-title">
          <span><Eye size={16} /> Raw ↔ Peer X-Ray ({pairs.length} claims)</span>
          <div className="cie-actions" role="group" aria-label="X-Ray view mode">
            <button type="button" className={'cie-btn' + (xrayMode === 'side_by_side' ? ' cie-btn-primary' : '')} aria-pressed={xrayMode === 'side_by_side'} onClick={() => setXrayMode('side_by_side')}>Split</button>
            <button type="button" className={'cie-btn' + (xrayMode === 'peer_only' ? ' cie-btn-primary' : '')} aria-pressed={xrayMode === 'peer_only'} onClick={() => setXrayMode('peer_only')}>
              <EyeOff size={13} /> Peer View
            </button>
            <button type="button" className={'cie-btn' + (xrayMode === 'raw_only' ? ' cie-btn-primary' : '')} aria-pressed={xrayMode === 'raw_only'} onClick={() => setXrayMode('raw_only')}>Raw Internal</button>
          </div>
        </div>

        <div className="cie-list">
          {pairs.length === 0 && <p className="muted">No claims submitted yet for this run.</p>}
          {pairs.map(({ claim, disclosed }) => (
            <div key={claim.claimId} className="cie-xray-row">
              {(xrayMode === 'side_by_side' || xrayMode === 'raw_only') && (
                <div>
                  <div className="cie-actions" style={{ marginBottom: 4 }}>
                    <span className="cie-badge slate">RAW: {claim.authorAgentId}</span>
                    <span className="cie-badge emerald">{claim.modelFamily}</span>
                    <span className={'cie-badge ' + (claim.stance === 'refute' ? 'crimson' : 'emerald')}>{claim.stance.toUpperCase()}</span>
                  </div>
                  <p style={{ marginBottom: 4 }}>{claim.neutralPremise}</p>
                  <small className="cie-mono muted">phase={claim.phaseId} · scope={claim.scopeRef} · receipts=[{claim.evidenceReceiptIds.join(', ') || 'none'}]</small>
                </div>
              )}

              {(xrayMode === 'side_by_side' || xrayMode === 'peer_only') && (
                <div>
                  <div className="cie-actions" style={{ marginBottom: 4 }}>
                    <span className="cie-badge amber">DISCLOSED: {disclosed?.anonymizedSlotId ?? 'Hidden (Quarantined)'}</span>
                    {disclosed && <span className="cie-badge slate">Identity Scrubbed</span>}
                  </div>
                  <p style={{ marginBottom: 4 }}>
                    {disclosed ? disclosed.neutralPremise : 'Not disclosed to peers (still behind Quarantine Curtain or final phase).'}
                  </p>
                  {disclosed && (
                    <small className="cie-mono muted">
                      fields={JSON.stringify(disclosed.structuredFields)}
                    </small>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="cie-card">
        <div className="cie-card-title">
          <span><FileCheck2 size={16} /> Evidence Receipts ({receipts.length}) & Certificate</span>
        </div>

        {state.certificate && (
          <div className="cie-crystal-card" style={{ borderColor: state.certificate.verdict === 'verified' ? 'var(--green)' : '#d96b75' }}>
            <div className="cie-card-title">
              <span><ShieldCheck size={15} /> Organization Certificate · {state.certificate.verdict.toUpperCase()}</span>
              <span className={'cie-badge ' + (certIntegrityOk ? 'emerald' : 'crimson')}>
                {certificateCheck
                  ? (certIntegrityOk
                      ? (state.certificate.signatureAlgorithm === 'hmac-sha256' ? 'HMAC + Chain Verified' : 'Ed25519 + Chain Verified')
                      : 'Integrity Warning')
                  : (state.certificate.signatureAlgorithm === 'ed25519' ? 'Ed25519 Signed' : 'Signed')}
              </span>
            </div>
            <p>{state.certificate.summary}</p>
            <small className="cie-mono muted">
              n_eff={state.certificate.effectiveIndependentVotes} · key={state.certificate.signingKeyId} · families=[{state.certificate.distinctModelFamilies.join(', ')}] · sig={state.certificate.signature.slice(0, 20)}…
            </small>
          </div>
        )}

        <div className="cie-list">
          {receipts.length === 0 && <p className="muted">No external evidence receipts recorded yet.</p>}
          {receipts.map(r => (
            <div key={r.id} className={'cie-crystal-card ' + (r.oracleIntegrityFlag ? 'amber_cracked' : '')}>
              <div className="cie-card-title">
                <span className="cie-mono">{r.id} · {r.kind}</span>
                <span className={'cie-badge ' + (r.oracleIntegrityFlag ? 'crimson' : r.passed ? 'emerald' : 'amber')}>
                  {r.oracleIntegrityFlag ? 'ORACLE TAMPER' : r.passed ? 'PASS' : 'FAIL (Counterexample)'}
                </span>
              </div>
              <small className="cie-mono muted">{r.commandOrUri} (exit={r.exitCode ?? 'n/a'}, sandbox={String(r.executedInSandbox)})</small>
              {r.oracleIntegrityFlag && (
                <div className="cie-actions" style={{ color: '#9c1f29', fontWeight: 600 }}>
                  <ShieldAlert size={14} /> Flag: {r.oracleIntegrityFlag}
                </div>
              )}
              <small className="cie-mono muted">pin={r.versionPin} · hash={r.rawOutputHash.slice(0, 14)}…</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
