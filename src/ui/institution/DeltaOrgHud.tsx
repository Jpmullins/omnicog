import { Activity, DollarSign, GitCompare, ShieldCheck } from 'lucide-react'
import type { OrgState } from '../../kernel/index.js'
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

  return (
    <section className="cie-hud-grid" aria-label="Decorrelation Prism and Shadow Race HUD">
      <div className="cie-metric-box">
        <span className="cie-metric-label"><Activity size={13} /> Decorrelation Prism (n_eff)</span>
        <span className="cie-metric-value">{dec.effectiveIndependentVotes.toFixed(2)}</span>
        <div className="cie-actions">
          {dec.distinctFamilies.length > 0 ? dec.distinctFamilies.map(fam => (
            <span key={fam} className="cie-badge emerald">{fam}</span>
          )) : <span className="cie-badge slate">Awaiting claims</span>}
        </div>
        <small className="muted">{dec.claimCount} claim(s) across {dec.distinctFamilies.length} distinct lineage(s)</small>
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
          {(state.usage.inputTokens + state.usage.outputTokens + state.usage.reasoningTokens).toLocaleString()} tokens · {state.usage.rounds} round(s)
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
        </div>
        <small className="muted">Phase {Math.min(state.currentPhaseIndex + 1, state.spec.phases.length)} / {state.spec.phases.length}</small>
      </div>
    </section>
  )
}
