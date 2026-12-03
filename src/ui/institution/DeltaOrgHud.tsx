import { Activity, DollarSign, GitCompare, ShieldCheck } from 'lucide-react'
import type { OrgState } from '../../kernel/index.js'
import { MODEL_FAMILY_PALETTE } from './topology-model.js'
import { deriveDecorrelationSummary, isTerminalRunStatus } from './view-models.js'

function collectiveStatusTone(status: OrgState['status']): string {
  if (status === 'verified') return 'emerald'
  if (status === 'rejected' || status === 'aborted_toctou' || status === 'budget_exhausted') return 'crimson'
  if (status === 'canceled') return 'slate'
  return 'amber'
}

export function DeltaOrgHud({ state }: { state: OrgState }) {
  const dec = deriveDecorrelationSummary(state)
  const shadow = state.shadowComparison
  const terminal = isTerminalRunStatus(state.status)

  // Radial SVG gauge geometry for Decorrelation Prism (n_eff / max(1, claimCount))
  const gaugeRadius = 22
  const circumference = 2 * Math.PI * gaugeRadius
  const ratio = dec.claimCount > 0 ? Math.min(1, dec.effectiveIndependentVotes / dec.claimCount) : 0
  const dashOffset = circumference * (1 - ratio)
  const skippedCount = state.reorganizationHistory.filter(r => r.action === 'skipped').length

  return (
    <section className="cie-hud-grid" aria-label="Decorrelation Prism and Shadow Race HUD">
      <div className="cie-metric-box cie-metric-gauge-row">
        <svg className="cie-radial-gauge" viewBox="0 0 56 56" width="56" height="56" aria-hidden="true">
          <circle cx="28" cy="28" r={gaugeRadius} fill="none" stroke="rgba(148,163,184,0.22)" strokeWidth="5" />
          <circle
            cx="28"
            cy="28"
            r={gaugeRadius}
            fill="none"
            stroke={dec.distinctFamilies.length >= 3 ? '#10b981' : dec.distinctFamilies.length === 2 ? '#38bdf8' : '#f59e0b'}
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={circumference.toFixed(1)}
            strokeDashoffset={dashOffset.toFixed(1)}
            transform="rotate(-90 28 28)"
          />
          <text x="28" y="32" textAnchor="middle" fill="currentColor" fontSize="11.5" fontWeight="800" fontFamily="var(--mono)">
            {dec.effectiveIndependentVotes.toFixed(1)}
          </text>
        </svg>
        <div className="cie-metric-body">
          <span className="cie-metric-label"><Activity size={13} /> Decorrelation Prism (n_eff)</span>
          <span className="cie-metric-value">{dec.effectiveIndependentVotes.toFixed(2)}</span>
          <div className="cie-actions">
            {dec.distinctFamilies.length > 0 ? dec.distinctFamilies.map(fam => (
              <span
                key={fam}
                className="cie-badge"
                style={{
                  background: MODEL_FAMILY_PALETTE[fam].bg,
                  color: MODEL_FAMILY_PALETTE[fam].inkLight,
                  border: `1px solid ${MODEL_FAMILY_PALETTE[fam].accent}`,
                }}
              >
                {fam}
              </span>
            )) : <span className="cie-badge slate">Awaiting claims</span>}
          </div>
          <small className="muted">{dec.claimCount} claim(s) · {dec.distinctFamilies.length} distinct lineage(s)</small>
        </div>
      </div>

      <div className="cie-metric-box">
        <span className="cie-metric-label"><DollarSign size={13} /> Matched Compute Spend</span>
        <span className="cie-metric-value">${dec.budgetUsedUsd.toFixed(4)} <small className="muted">/ ${dec.budgetMaxUsd.toFixed(2)}</small></span>
        <div
          className="cie-progress"
          role="progressbar"
          aria-label="Compute budget usage"
          aria-valuenow={Math.round(dec.budgetPct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="cie-progress-fill" style={{ width: `${dec.budgetPct.toFixed(1)}%` }} />
        </div>
        <small className="muted">
          in {state.usage.inputTokens.toLocaleString()} · out {state.usage.outputTokens.toLocaleString()}
          {state.usage.reasoningTokens > 0 ? ` · rsn ${state.usage.reasoningTokens.toLocaleString()}` : ''} · {state.usage.rounds} rd
        </small>
      </div>

      <div className="cie-metric-box">
        <span className="cie-metric-label"><GitCompare size={13} /> Live Δ_org(B) Shadow Race</span>
        {shadow ? (
          <>
            <span className="cie-metric-value">
              ΔDefects {shadow.deltaDefects >= 0 ? '+' : ''}{shadow.deltaDefects}
              <small className="muted"> · Δ$ {shadow.deltaCostUsd >= 0 ? '+' : ''}{shadow.deltaCostUsd.toFixed(4)}</small>
            </span>
            <div className="cie-actions">
              <span className={'cie-badge ' + (shadow.verdict === 'error' ? 'crimson' : 'slate')}>
                Shadow ({shadow.strategy}): {shadow.verdict}
              </span>
              <span className={'cie-badge ' + collectiveStatusTone(state.status)}>Collective: {state.status.replace(/_/g, ' ')}</span>
            </div>
            <small className="muted">{shadow.outputSummary.slice(0, 110)}</small>
          </>
        ) : (
          <>
            <span className="cie-metric-value">
              {state.spec.shadowBaseline?.enabled ? (terminal ? 'Not completed' : 'Racing…') : 'Disabled'}
            </span>
            <small className="muted">
              {state.spec.shadowBaseline?.enabled
                ? `Matched-USD ${state.spec.shadowBaseline.strategy} (${state.spec.shadowBaseline.model})`
                : 'Enable shadowBaseline in Charter to race single-model baseline live.'}
            </small>
          </>
        )}
      </div>

      <div className="cie-metric-box">
        <span className="cie-metric-label"><ShieldCheck size={13} /> Institutional Verdict</span>
        <span className="cie-metric-value">{state.status.replace(/_/g, ' ')}</span>
        <div className="cie-actions">
          <span className="cie-badge slate">{Object.keys(state.evidenceReceipts).length} receipt(s)</span>
          <span className={'cie-badge ' + (state.dockets.some(d => d.status === 'open') ? 'crimson' : 'emerald')}>
            {state.dockets.filter(d => d.status === 'open').length} open docket(s)
          </span>
          {skippedCount > 0 && <span className="cie-badge amber">{skippedCount} phase skipped</span>}
        </div>
        <small className="muted">
          Phase {Math.min(state.currentPhaseIndex + 1, state.spec.phases.length)} / {state.spec.phases.length}
          {state.certificate?.signatureAlgorithm ? ` · ${state.certificate.signatureAlgorithm.toUpperCase()}` : ''}
        </small>
      </div>
    </section>
  )
}
