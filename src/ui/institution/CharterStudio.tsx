import { useState } from 'react'
import { Building2, Play, Plus, Shield, SlidersHorizontal } from 'lucide-react'
import type { CreateOrgRequest, OrgRecord, StartOrgRunRequest } from '../../shared/org-protocol.js'

export function CharterStudio({
  orgs,
  selectedOrgId,
  onSelectOrg,
  onCreateOrg,
  onUpdateBudget,
  onStartRun,
  busy,
}: {
  orgs: OrgRecord[]
  selectedOrgId?: string
  onSelectOrg: (orgId: string) => void
  onCreateOrg: (req: CreateOrgRequest) => Promise<void>
  onUpdateBudget: (org: OrgRecord, maxUsd: number, enableShadow: boolean) => Promise<void>
  onStartRun: (orgId: string, req: StartOrgRunRequest) => Promise<void>
  busy: boolean
}) {
  const selected = orgs.find(o => o.id === selectedOrgId) ?? orgs[0]

  // Launch run state
  const [objective, setObjective] = useState('Audit evaluation split for train/test leakage and verify reproducibility claims')
  const [artifactRef, setArtifactRef] = useState('repo://research-eval/pipeline.py')
  const [versionPin, setVersionPin] = useState('sha256-v1')
  const [simulateDemo, setSimulateDemo] = useState(true)
  const [demoScenario, setDemoScenario] = useState<NonNullable<StartOrgRunRequest['demoScenario']>>('minority_veto')

  // New charter blueprint state
  const [blueprint, setBlueprint] = useState<'living_research_institute' | 'living_codebase_guild' | 'persistent_war_room'>('living_research_institute')
  const [newOrgId, setNewOrgId] = useState('')
  const [newOrgName, setNewOrgName] = useState('')

  // Budget override editor
  const [editMaxUsd, setEditMaxUsd] = useState<string>(selected ? String(selected.spec.budget.maxUsd) : '2.5')
  const [editShadow, setEditShadow] = useState<boolean>(Boolean(selected?.spec.shadowBaseline?.enabled))

  return (
    <div className="cie-grid-2">
      <section className="cie-card">
        <div className="cie-card-title">
          <span><Building2 size={16} /> Chartered Organizations ({orgs.length})</span>
        </div>
        <div className="cie-list">
          {orgs.map(org => (
            <button
              key={org.id}
              type="button"
              className="cie-crystal-card"
              style={{ textAlign: 'left', borderColor: org.id === selected?.id ? 'var(--green)' : undefined }}
              onClick={() => {
                onSelectOrg(org.id)
                setEditMaxUsd(String(org.spec.budget.maxUsd))
                setEditShadow(Boolean(org.spec.shadowBaseline?.enabled))
              }}
            >
              <div className="cie-card-title">
                <span>{org.spec.name}</span>
                <span className="cie-badge emerald">{org.spec.archetype.replace(/_/g, ' ')}</span>
              </div>
              <small className="cie-mono muted">{org.id} · hash {org.orgSpecHash.slice(0, 12)}</small>
              <small className="muted">{org.spec.roles.length} roles · {org.spec.phases.length} phases · cap ${org.spec.budget.maxUsd.toFixed(2)}</small>
            </button>
          ))}
        </div>

        <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '4px 0' }} />
        <div className="cie-card-title"><span><Plus size={15} /> Instantiate Charter Blueprint</span></div>
        <div className="cie-form-grid">
          <label>
            Archetype Blueprint
            <select value={blueprint} onChange={e => setBlueprint(e.target.value as typeof blueprint)}>
              <option value="living_research_institute">Living Research Institute</option>
              <option value="living_codebase_guild">Living Codebase Guild</option>
              <option value="persistent_war_room">Persistent Incident War Room</option>
            </select>
          </label>
          <label>
            Charter ID (slug)
            <input value={newOrgId} onChange={e => setNewOrgId(e.target.value)} placeholder="org.my-research-lab" />
          </label>
          <label>
            Display Name
            <input value={newOrgName} onChange={e => setNewOrgName(e.target.value)} placeholder="My Research Lab" />
          </label>
          <button
            type="button"
            className="cie-btn primary"
            disabled={busy || !newOrgId.trim()}
            onClick={() => {
              void onCreateOrg({
                blueprint,
                id: newOrgId.trim(),
                name: newOrgName.trim() || undefined,
                enableShadow: true,
              }).then(() => {
                setNewOrgId('')
                setNewOrgName('')
              })
            }}
          >
            <Plus size={15} /> Create Organization
          </button>
        </div>
      </section>

      {selected && (
        <section className="cie-card">
          <div className="cie-card-title">
            <span><Shield size={16} /> Charter Inspection · {selected.spec.name}</span>
            <span className="cie-badge slate">v{selected.spec.version}</span>
          </div>
          <p className="muted">{selected.spec.mandate}</p>

          <div>
            <div className="cie-metric-label" style={{ marginBottom: 6 }}>Institutional Roster & Model Lineages</div>
            <div className="cie-actions">
              {selected.spec.roles.map(r => (
                <span key={r.id} className="cie-badge emerald">{r.name} · {r.family} ({r.kind})</span>
              ))}
            </div>
          </div>

          <div>
            <div className="cie-metric-label" style={{ marginBottom: 6 }}>Phase Isolation & Visibility Masks</div>
            <div className="cie-list">
              {selected.spec.phases.map((p, idx) => (
                <div key={p.id} className="cie-metric-box">
                  <strong>{idx + 1}. {p.title}</strong>
                  <small className="cie-mono muted">
                    mode={p.mode} · mask={p.visibility} · SoD={String(p.separationOfDuties)} · crossFamily={String(p.distinctFamilyFromAuthor)}
                  </small>
                </div>
              ))}
            </div>
          </div>

          <div className="cie-card-title"><span><SlidersHorizontal size={15} /> Charter Budget & Shadow Policy</span></div>
          <div className="cie-actions">
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              Max USD:
              <input
                type="number"
                step="0.25"
                min="0.1"
                value={editMaxUsd}
                onChange={e => setEditMaxUsd(e.target.value)}
                style={{ width: 90, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border)' }}
              />
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={editShadow} onChange={e => setEditShadow(e.target.checked)} />
              Live Shadow Race
            </label>
            <button
              type="button"
              className="cie-btn"
              disabled={busy}
              onClick={() => {
                const parsedUsd = Number.parseFloat(editMaxUsd)
                if (Number.isFinite(parsedUsd) && parsedUsd > 0) {
                  void onUpdateBudget(selected, parsedUsd, editShadow)
                }
              }}
            >
              Save Charter
            </button>
          </div>

          <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '4px 0' }} />
          <div className="cie-card-title"><span><Play size={15} /> Launch Chartered Run</span></div>
          <div className="cie-form-grid">
            <label>
              Objective
              <textarea rows={2} value={objective} onChange={e => setObjective(e.target.value)} />
            </label>
            <div className="cie-grid-2">
              <label>
                Artifact Ref
                <input value={artifactRef} onChange={e => setArtifactRef(e.target.value)} />
              </label>
              <label>
                Version Pin (SHA)
                <input value={versionPin} onChange={e => setVersionPin(e.target.value)} />
              </label>
            </div>
            <div className="cie-actions">
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={simulateDemo} onChange={e => setSimulateDemo(e.target.checked)} />
                Offline Simulated Demo Mode
              </label>
              {simulateDemo && (
                <select value={demoScenario} onChange={e => setDemoScenario(e.target.value as typeof demoScenario)}>
                  <option value="minority_veto">Minority-Truth Veto & Shadow Miss</option>
                  <option value="clean_verify">Clean Cross-Family Verification + Crystal Mint</option>
                  <option value="oracle_tamper">Oracle-Integrity Guard Tamper Alert</option>
                  <option value="degraded_quorum">Degraded Quorum (Single-Family Outage)</option>
                </select>
              )}
            </div>
            <button
              type="button"
              className="cie-btn primary"
              disabled={busy || !objective.trim() || !artifactRef.trim()}
              onClick={() => {
                void onStartRun(selected.id, {
                  objective: objective.trim(),
                  artifactRef: artifactRef.trim(),
                  versionPins: { [artifactRef.trim()]: versionPin.trim() || 'sha-head' },
                  simulateDemo,
                  demoScenario: simulateDemo ? demoScenario : undefined,
                  awaitSettled: true,
                })
              }}
            >
              <Play size={15} /> Launch Institutional Run
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
