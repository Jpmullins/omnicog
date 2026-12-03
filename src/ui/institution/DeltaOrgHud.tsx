import { Activity, DollarSign, GitCompare, ShieldCheck } from 'lucide-react'
import type { OrgState } from '../../kernel/index.js'
import { MODEL_FAMILY_PALETTE } from './topology-model.js'
import { deriveDecorrelationSummary, isTerminalRunStatus } from './view-models.js'

function verdictTone(status: OrgState['status']): string {
  if (status === 'verified') return 'emerald'
  if (status === 'rejected' || status === 'aborted_toctou' || status === 'budget_exhausted') return 'crimson'
  if (status === 'canceled') return 'slate'
  return 'amber'
}

export function DeltaOrgHud({ state }: { state: OrgState }) {
  const dec = deriveDecorrelationSummary(state)
  const shadow = state.shadowComparison
  const terminal = isTerminalRunStatus(state.status)

  // Clean miniature SVG ring for Decorrelation Prism (n_eff / claimCount)
  const gaugeRadius = 17
  const circumference = 2 * Math.PI * gaugeRadius
  const ratio = dec.claimCount > 0 ? Math.min(1, dec.effectiveIndependentVotes / dec.claimCount) : 0
  const dashOffset = circumference * (1 - ratio)
  const ringStroke = dec.distinctFamilies.length >= 3
    ? '#1d7a59'
    : dec.distinctFamilies.length === 2
      ? '#2f60b5'
      : '#b86d14'
  const skippedCount = state.reorganizationHistory.filter(r => r.action === 'skipped').length
  const openDocketCount = state.dockets.filter(d => d.status === 'open').length
  const receiptCount = Object.keys(state.evidenceReceipts).length

  return (
    <section className="cie-kpi-strip" aria-label="Decorrelation Prism and Shadow Race HUD">
      <div className="cie-kpi-cell cie-kpi-gauge-cell">
        <svg className="cie-radial-gauge" viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
          <circle cx="22" cy="22" r={gaugeRadius} fill="none" stroke="#e4eae1" strokeWidth="4" />
          <circle
            cx="22"
            cy="22"
            r={gaugeRadius}
            fill="none"
            stroke={ringStroke}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={circumference.toFixed(1)}
            strokeDashoffset={dashOffset.toFixed(1)}
            transform="rotate(-90 22 22)"
          />
          <text x="22" y="25.5" textAnchor="middle" fill="#1b2a22" fontSize="10.5" fontWeight="700" fontFamily="var(--mono)">
            {dec.effectiveIndependentVotes.toFixed(1)}
          </text>
        </svg>
        <div className="cie-kpi-body">
          <span className="cie-kpi-label"><Activity size={12} /> Decorrelation Prism (n_eff)</span>
          <div className="cie-kpi-headline">
            <span className="cie-kpi-value">{dec.effectiveIndependentVotes.toFixed(2)}</span>
            <span className="cie-kpi-sub">{dec.claimCount} claim{dec.claimCount === 1 ? '' : 's'}</span>
          </div>
          <div className="cie-lineage-dots">
            {dec.distinctFamilies.length > 0 ? dec.distinctFamilies.map(fam => (
              <span key={fam} className="cie-lineage-dot">
                <i style={{ background: MODEL_FAMILY_PALETTE[fam].accent }} />
                {fam}
              </span>
            )) : <span className="cie-kpi-muted">Awaiting claims</span>}
          </div>
        </div>
      </div>

      <div className="cie-kpi-cell">
        <span className="cie-kpi-label"><DollarSign size={12} /> Matched Compute</span>
        <div className="cie-kpi-headline">
          <span className="cie-kpi-value">${dec.budgetUsedUsd.toFixed(4)}</span>
          <span className="cie-kpi-sub">of ${dec.budgetMaxUsd.toFixed(2)}</span>
        </div>
        <div
          className="cie-progress"
          role="progressbar"
          aria-label="Compute budget usage"
          aria-valuenow={Math.round(dec.budgetPct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="cie-progress-fill" style={{ width: `${Math.max(2, dec.budgetPct).toFixed(1)}%` }} />
        </div>
        <span className="cie-kpi-muted">
          {state.usage.inputTokens.toLocaleString()} in · {state.usage.outputTokens.toLocaleString()} out
          {state.usage.reasoningTokens > 0 ? ` · ${state.usage.reasoningTokens.toLocaleString()} rsn` : ''} · {state.usage.rounds} rd
        </span>
      </div>

      <div className="cie-kpi-cell">
        <span className="cie-kpi-label"><GitCompare size={12} /> Live Δ_org(B) Shadow Race</span>
        {shadow ? (
          <>
            <div className="cie-kpi-headline">
              <span className="cie-kpi-value">
                ΔDefects {shadow.deltaDefects >= 0 ? '+' : ''}{shadow.deltaDefects}
              </span>
              <span className="cie-kpi-sub">
                Δ${shadow.deltaCostUsd >= 0 ? '+' : ''}{shadow.deltaCostUsd.toFixed(4)}
              </span>
            </div>
            <div className="cie-kpi-compare">
              <span>Shadow ({shadow.strategy.replace(/_/g, ' ')}): <strong>{shadow.verdict}</strong></span>
              <span className={'cie-dot-tag ' + verdictTone(state.status)}>
                Collective: {state.status.replace(/_/g, ' ')}
              </span>
            </div>
            <span className="cie-kpi-muted cie-clamp-1" title={shadow.outputSummary}>{shadow.outputSummary}</span>
          </>
        ) : (
          <>
            <div className="cie-kpi-headline">
              <span className="cie-kpi-value">
                {state.spec.shadowBaseline?.enabled ? (terminal ? 'Not completed' : 'Racing…') : 'Disabled'}
              </span>
            </div>
            <span className="cie-kpi-muted">
              {state.spec.shadowBaseline?.enabled
                ? `Matched-USD ${state.spec.shadowBaseline.strategy} (${state.spec.shadowBaseline.model})`
                : 'Enable shadowBaseline in Charter to race single-model baseline live.'}
            </span>
          </>
        )}
      </div>

      <div className="cie-kpi-cell">
        <span className="cie-kpi-label"><ShieldCheck size={12} /> Institutional Verdict</span>
        <div className="cie-kpi-headline">
          <span className={'cie-kpi-value cie-verdict-word ' + verdictTone(state.status)}>
            {state.status.replace(/_/g, ' ')}
          </span>
          <span className="cie-kpi-sub">
            Phase {Math.min(state.currentPhaseIndex + 1, state.spec.phases.length)}/{state.spec.phases.length}
          </span>
        </div>
        <div className="cie-kpi-compare">
          <span>{receiptCount} receipt{receiptCount === 1 ? '' : 's'}</span>
          <span>·</span>
          <span className={openDocketCount > 0 ? 'cie-text-crimson' : ''}>
            {openDocketCount} open docket{openDocketCount === 1 ? '' : 's'}
          </span>
          {skippedCount > 0 && (
            <>
              <span>·</span>
              <span className="cie-text-amber">{skippedCount} skipped</span>
            </>
          )}
        </div>
        <span className="cie-kpi-muted">
          {state.certificate?.signatureAlgorithm
            ? `${state.certificate.signatureAlgorithm.toUpperCase()} attestation sealed`
            : 'Attestation pending settlement'}
        </span>
      </div>
    </section>
  )
}
