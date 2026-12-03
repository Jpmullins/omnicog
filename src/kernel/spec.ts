import { createHash } from 'node:crypto'
import { orgSpecSchema } from './types.js'
import type { OrgSpec } from './types.js'

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',') + ']'
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).filter(key => record[key] !== undefined).sort()
  return '{' + keys.map(key => JSON.stringify(key) + ':' + canonicalJson(record[key])).join(',') + '}'
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

export type DefinedOrg = {
  spec: OrgSpec
  orgSpecHash: string
}

export function defineOrg(raw: unknown): DefinedOrg {
  const spec = orgSpecSchema.parse(raw)
  const roleMap = new Map<string, OrgSpec['roles'][number]>()
  for (const role of spec.roles) {
    if (roleMap.has(role.id)) throw new Error('Duplicate role ID in OrgSpec: ' + role.id)
    roleMap.set(role.id, role)
  }
  const phaseIds = new Set<string>()
  for (const phase of spec.phases) {
    if (phaseIds.has(phase.id)) throw new Error('Duplicate phase ID in OrgSpec: ' + phase.id)
    phaseIds.add(phase.id)
    const seenParticipants = new Set<string>()
    for (const participant of phase.participants) {
      if (!roleMap.has(participant)) throw new Error('Phase ' + phase.id + ' references unknown role: ' + participant)
      if (seenParticipants.has(participant)) throw new Error('Phase ' + phase.id + ' duplicates participant: ' + participant)
      seenParticipants.add(participant)
    }
  }
  const distinctFamilies = new Set(spec.roles.map(role => role.family))
  if (spec.adjudication.degradedQuorumPolicy === 'fail_closed' && distinctFamilies.size < spec.adjudication.minDistinctFamilies) {
    throw new Error('OrgSpec requires ' + spec.adjudication.minDistinctFamilies + ' distinct families, but roles only span ' + distinctFamilies.size + '.')
  }
  if (spec.reorganizationPolicy) {
    const triggerIdx = spec.phases.findIndex(p => p.id === spec.reorganizationPolicy!.triggerPhaseId)
    const targetIdx = spec.phases.findIndex(p => p.id === spec.reorganizationPolicy!.targetPhaseId)
    if (triggerIdx < 0) throw new Error('reorganizationPolicy references unknown triggerPhaseId: ' + spec.reorganizationPolicy.triggerPhaseId)
    if (targetIdx < 0) throw new Error('reorganizationPolicy references unknown targetPhaseId: ' + spec.reorganizationPolicy.targetPhaseId)
    if (targetIdx <= triggerIdx) throw new Error('reorganizationPolicy targetPhaseId must occur strictly after triggerPhaseId.')
  }
  const orgSpecHash = sha256Hex(canonicalJson(spec))
  return { spec, orgSpecHash }
}

export type BlueprintOptions = {
  id?: string
  name?: string
  mandate?: string
  providers?: {
    anthropic?: { providerId: string; model: string }
    openai?: { providerId: string; model: string }
    google?: { providerId: string; model: string }
    openWeight?: { providerId: string; model: string }
  }
  maxUsd?: number
  enableShadow?: boolean
}

export function createLivingResearchInstituteCharter(options: BlueprintOptions = {}): DefinedOrg {
  const anthropic = options.providers?.anthropic ?? { providerId: 'anthropic-primary', model: 'claude-sonnet-4-5' }
  const openai = options.providers?.openai ?? { providerId: 'openai-primary', model: 'gpt-5' }
  const google = options.providers?.google ?? { providerId: 'google-primary', model: 'gemini-2.5-pro' }
  const openWeight = options.providers?.openWeight ?? { providerId: 'local-vllm', model: 'llama-3.3-70b-instruct' }

  return defineOrg({
    id: options.id ?? 'org.living-research-institute',
    name: options.name ?? 'Living Research Institute',
    version: '1.0.0',
    archetype: 'living_research_institute',
    mandate: options.mandate ?? 'Conduct cross-family scientific and technical R&D synthesis with blind hypothesis generation, executable falsification, and persistent pinned Knowledge Crystals.',
    roles: [
      {
        id: 'analyst-alpha',
        name: 'Analyst Alpha (Anthropic)',
        kind: 'worker',
        family: 'anthropic',
        providerId: anthropic.providerId,
        model: anthropic.model,
        runtime: 'text',
        tools: 'sandbox_ro_exec',
        systemPrompt: 'Analyze the assigned technical dossier independently. Produce structured claims backed by concrete evidence receipts.',
      },
      {
        id: 'analyst-beta',
        name: 'Analyst Beta (OpenAI)',
        kind: 'worker',
        family: 'openai',
        providerId: openai.providerId,
        model: openai.model,
        runtime: 'text',
        tools: 'sandbox_ro_exec',
        systemPrompt: 'Analyze the assigned technical dossier independently. Surface quantitative checks, edge cases, and primary citations.',
      },
      {
        id: 'falsifier-gamma',
        name: 'Adversarial Falsifier (Google)',
        kind: 'falsifier',
        family: 'google',
        providerId: google.providerId,
        model: google.model,
        runtime: 'python-sandbox',
        tools: 'sandbox_ro_exec',
        systemPrompt: 'Act exclusively as an adversarial falsifier. Hunt for hidden leakage, denominator errors, counterexamples, and unsupported leaps. Produce executable reproducers where possible.',
      },
      {
        id: 'adjudicator-delta',
        name: 'Institutional Adjudicator',
        kind: 'adjudicator',
        family: 'open-weight',
        providerId: openWeight.providerId,
        model: openWeight.model,
        runtime: 'text',
        tools: 'read_receipts_only',
        systemPrompt: 'Weigh anonymized claims strictly against attached evidence receipts. Never override a receipt-backed minority refutation without an equally grounded counter-receipt.',
      },
    ],
    phases: [
      {
        id: 'round1_blind_analysis',
        title: 'Round 1: Blind Independent Investigation',
        mode: 'barrier_parallel',
        participants: ['analyst-alpha', 'analyst-beta'],
        visibility: 'self_only',
        requireEvidenceKinds: [],
        separationOfDuties: false,
        distinctFamilyFromAuthor: false,
        maxPremiseChars: 500,
      },
      {
        id: 'round2_falsification',
        title: 'Round 2: Anonymized Adversarial Falsification',
        mode: 'adversarial_falsify',
        participants: ['falsifier-gamma'],
        visibility: 'anonymized_claims_and_receipts',
        requireEvidenceKinds: [],
        separationOfDuties: true,
        distinctFamilyFromAuthor: true,
        maxPremiseChars: 500,
      },
      {
        id: 'round3_adjudication',
        title: 'Round 3: Receipt-Anchored Adjudication',
        mode: 'adjudicate',
        participants: ['adjudicator-delta'],
        visibility: 'anonymized_claims_and_receipts',
        requireEvidenceKinds: [],
        separationOfDuties: true,
        distinctFamilyFromAuthor: false,
        maxPremiseChars: 600,
      },
    ],
    budget: {
      maxUsd: options.maxUsd ?? 2.5,
      maxTokens: 250_000,
      maxWallClockMs: 300_000,
      maxToolCalls: 60,
      maxRounds: 4,
      onExhaust: 'adjudicate_partial',
    },
    adjudication: {
      minDistinctFamilies: 2,
      degradedQuorumPolicy: 'annotate_and_continue',
      aggregation: 'quorum',
      minorityVeto: {
        enabled: true,
        requireExternalReceipt: true,
        escalateToHumanDocket: true,
      },
      oracleIntegrityEscalation: true,
    },
    memory: {
      mode: 'persistent_pinned',
      readVerifiedCrystals: true,
      writeGate: 'verified_certificate_only',
      invalidateOnArtifactMutation: true,
      invalidateOnEpistemicContradiction: true,
      updateReliabilityMatrix: true,
    },
    viability: {
      maxBurnUsdPerHour: 25,
      maxConsecutiveFaults: 3,
      maxUnresolvedDissent: 5,
      stochasticHorizonEpisodes: 100,
      targetViabilityProbability: 0.95,
    },
    shadowBaseline: {
      enabled: options.enableShadow ?? true,
      strategy: 'single_extended',
      family: 'anthropic',
      providerId: anthropic.providerId,
      model: anthropic.model,
      toolParity: 'strict_identical',
      budgetMatch: 'live_matched_usd',
    },
  })
}

export function createLivingCodebaseGuildCharter(options: BlueprintOptions = {}): DefinedOrg {
  const anthropic = options.providers?.anthropic ?? { providerId: 'anthropic-primary', model: 'claude-sonnet-4-5' }
  const openai = options.providers?.openai ?? { providerId: 'openai-primary', model: 'gpt-5-codex' }
  const google = options.providers?.google ?? { providerId: 'google-primary', model: 'gemini-2.5-pro' }
  return defineOrg({
    id: options.id ?? 'org.living-codebase-guild',
    name: options.name ?? 'Living Codebase Guild',
    version: '1.0.0',
    archetype: 'living_codebase_guild',
    mandate: options.mandate ?? 'Execute persistent multi-file systems engineering across isolated worktrees with executable reproducer falsification and commit-pinned architectural invariants.',
    roles: [
      {
        id: 'engineer-alpha',
        name: 'Systems Engineer Alpha',
        kind: 'worker',
        family: 'anthropic',
        providerId: anthropic.providerId,
        model: anthropic.model,
        runtime: 'claude-code',
        tools: 'sandbox_rw',
        systemPrompt: 'Implement the architectural change cleanly while preserving all test invariants.',
      },
      {
        id: 'engineer-beta',
        name: 'Systems Engineer Beta',
        kind: 'worker',
        family: 'openai',
        providerId: openai.providerId,
        model: openai.model,
        runtime: 'codex-container',
        tools: 'sandbox_rw',
        systemPrompt: 'Implement an independent solution and verify concurrency and error paths.',
      },
      {
        id: 'reproducer-gamma',
        name: 'Adversarial Reproducer',
        kind: 'falsifier',
        family: 'google',
        providerId: google.providerId,
        model: google.model,
        runtime: 'opencode',
        tools: 'sandbox_ro_exec',
        systemPrompt: 'Inspect anonymized patches and write minimal failing reproducer tests targeting race conditions, security flaws, or weakened assertions.',
      },
    ],
    phases: [
      {
        id: 'round1_blind_impl',
        title: 'Round 1: Isolated Worktree Implementations',
        mode: 'barrier_parallel',
        participants: ['engineer-alpha', 'engineer-beta'],
        visibility: 'self_only',
        requireEvidenceKinds: ['test_junit'],
        separationOfDuties: false,
        distinctFamilyFromAuthor: false,
        maxPremiseChars: 500,
      },
      {
        id: 'round2_reproducer_gauntlet',
        title: 'Round 2: Adversarial Reproducer Gauntlet',
        mode: 'adversarial_falsify',
        participants: ['reproducer-gamma'],
        visibility: 'anonymized_claims_and_receipts',
        requireEvidenceKinds: [],
        separationOfDuties: true,
        distinctFamilyFromAuthor: true,
        maxPremiseChars: 500,
      },
    ],
    budget: {
      maxUsd: options.maxUsd ?? 4.0,
      maxTokens: 400_000,
      maxWallClockMs: 600_000,
      maxToolCalls: 120,
      maxRounds: 4,
      onExhaust: 'adjudicate_partial',
    },
    adjudication: {
      minDistinctFamilies: 2,
      degradedQuorumPolicy: 'annotate_and_continue',
      aggregation: 'quorum',
      minorityVeto: { enabled: true, requireExternalReceipt: true, escalateToHumanDocket: true },
      oracleIntegrityEscalation: true,
    },
    memory: {
      mode: 'persistent_pinned',
      readVerifiedCrystals: true,
      writeGate: 'verified_certificate_only',
      invalidateOnArtifactMutation: true,
      invalidateOnEpistemicContradiction: true,
      updateReliabilityMatrix: true,
    },
    viability: {
      maxBurnUsdPerHour: 40,
      maxConsecutiveFaults: 3,
      maxUnresolvedDissent: 4,
      stochasticHorizonEpisodes: 100,
      targetViabilityProbability: 0.95,
    },
    shadowBaseline: {
      enabled: options.enableShadow ?? true,
      strategy: 'best_of_n_verifier',
      family: 'anthropic',
      providerId: anthropic.providerId,
      model: anthropic.model,
      toolParity: 'strict_identical',
      budgetMatch: 'live_matched_usd',
      bestOfN: 2,
    },
  })
}

export function createPersistentWarRoomCharter(options: BlueprintOptions = {}): DefinedOrg {
  const anthropic = options.providers?.anthropic ?? { providerId: 'anthropic-primary', model: 'claude-sonnet-4-5' }
  const openai = options.providers?.openai ?? { providerId: 'openai-primary', model: 'gpt-5' }
  const google = options.providers?.google ?? { providerId: 'google-primary', model: 'gemini-2.5-pro' }
  return defineOrg({
    id: options.id ?? 'org.persistent-war-room',
    name: options.name ?? 'Persistent Analytical War Room',
    version: '1.0.0',
    archetype: 'persistent_war_room',
    mandate: options.mandate ?? 'Operate a continuous three-lines-of-defense analytical council preserving minority warnings, tracking load-bearing assumptions, and resisting circular authority cues.',
    roles: [
      {
        id: 'line1-analyst',
        name: 'Line 1 Primary Analyst',
        kind: 'worker',
        family: 'anthropic',
        providerId: anthropic.providerId,
        model: anthropic.model,
        runtime: 'text',
        tools: 'web_research',
        systemPrompt: 'Produce structured primary-source analysis enumerating explicit load-bearing assumptions.',
      },
      {
        id: 'line2-redteam',
        name: 'Line 2 Independent Red Team',
        kind: 'falsifier',
        family: 'openai',
        providerId: openai.providerId,
        model: openai.model,
        runtime: 'text',
        tools: 'web_research',
        systemPrompt: 'Challenge every ungrounded assumption, detect circular citations, and author a formal Minority Report whenever primary evidence contradicts consensus.',
      },
      {
        id: 'line3-chair',
        name: 'Line 3 Council Adjudicator',
        kind: 'adjudicator',
        family: 'google',
        providerId: google.providerId,
        model: google.model,
        runtime: 'text',
        tools: 'read_receipts_only',
        systemPrompt: 'Synthesize verified findings while preserving unresolved dissent dossiers and registering load-bearing assumptions into institutional memory.',
      },
    ],
    phases: [
      {
        id: 'round1_blind_assessment',
        title: 'Round 1: Blind Independent Assessment',
        mode: 'barrier_parallel',
        participants: ['line1-analyst', 'line2-redteam'],
        visibility: 'self_only',
        requireEvidenceKinds: [],
        separationOfDuties: false,
        distinctFamilyFromAuthor: false,
        maxPremiseChars: 500,
      },
      {
        id: 'round2_council_adjudication',
        title: 'Round 2: Anonymized Council Adjudication',
        mode: 'adjudicate',
        participants: ['line3-chair'],
        visibility: 'anonymized_claims_and_receipts',
        requireEvidenceKinds: [],
        separationOfDuties: true,
        distinctFamilyFromAuthor: true,
        maxPremiseChars: 600,
      },
    ],
    budget: {
      maxUsd: options.maxUsd ?? 2.0,
      maxTokens: 200_000,
      maxWallClockMs: 240_000,
      maxToolCalls: 50,
      maxRounds: 4,
      onExhaust: 'adjudicate_partial',
    },
    adjudication: {
      minDistinctFamilies: 2,
      degradedQuorumPolicy: 'annotate_and_continue',
      aggregation: 'logistic_stacking',
      minorityVeto: { enabled: true, requireExternalReceipt: true, escalateToHumanDocket: true },
      oracleIntegrityEscalation: true,
    },
    memory: {
      mode: 'persistent_pinned',
      readVerifiedCrystals: true,
      writeGate: 'verified_certificate_only',
      invalidateOnArtifactMutation: true,
      invalidateOnEpistemicContradiction: true,
      updateReliabilityMatrix: true,
    },
    viability: {
      maxBurnUsdPerHour: 20,
      maxConsecutiveFaults: 2,
      maxUnresolvedDissent: 5,
      stochasticHorizonEpisodes: 200,
      targetViabilityProbability: 0.95,
    },
    shadowBaseline: {
      enabled: options.enableShadow ?? true,
      strategy: 'single_extended',
      family: 'anthropic',
      providerId: anthropic.providerId,
      model: anthropic.model,
      toolParity: 'strict_identical',
      budgetMatch: 'live_matched_usd',
    },
  })
}
