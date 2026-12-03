import type { BudgetLimits, BudgetReservation, BudgetUsage, OrgState, ViabilityPolicy } from './types.js'

export function emptyBudgetUsage(): BudgetUsage {
  return {
    usd: 0,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    activeFlops: 0,
    wallClockMs: 0,
    toolCalls: 0,
    rounds: 0,
  }
}

export function totalTokensUsed(usage: BudgetUsage): number {
  return usage.inputTokens + usage.outputTokens + usage.reasoningTokens
}

export function pendingReservedTotals(reservations: Record<string, BudgetReservation>) {
  let usd = 0
  let tokens = 0
  let toolCalls = 0
  for (const res of Object.values(reservations)) {
    usd += res.reservedUsd
    tokens += res.reservedTokens
    toolCalls += res.reservedToolCalls
  }
  return { usd, tokens, toolCalls }
}

export type ReservationOutcome =
  | { ok: true; reservation: BudgetReservation; reservations: Record<string, BudgetReservation> }
  | { ok: false; reason: string }

function assertFiniteNonNegative(value: number, label: string): string | undefined {
  if (!Number.isFinite(value) || value < 0) return 'Invalid ' + label + ' estimate: must be finite and non-negative.'
  return undefined
}

export function reserveBudget(params: {
  limits: BudgetLimits
  usage: BudgetUsage
  reservations: Record<string, BudgetReservation>
  id: string
  roleId: string
  phaseId: string
  estimateUsd: number
  estimateTokens: number
  estimateToolCalls?: number
  at: number
  elapsedWallClockMs: number
}): ReservationOutcome {
  const { limits, usage, reservations, id, roleId, phaseId, estimateUsd, estimateTokens, at, elapsedWallClockMs } = params
  const estimateToolCalls = params.estimateToolCalls ?? 0

  const bad =
    assertFiniteNonNegative(estimateUsd, 'USD') ??
    assertFiniteNonNegative(estimateTokens, 'tokens') ??
    assertFiniteNonNegative(estimateToolCalls, 'toolCalls') ??
    assertFiniteNonNegative(elapsedWallClockMs, 'elapsedWallClockMs')
  if (bad) return { ok: false, reason: bad }

  if (usage.rounds > limits.maxRounds) {
    return { ok: false, reason: 'Round budget exceeded (' + usage.rounds + ' > ' + limits.maxRounds + ').' }
  }
  if (elapsedWallClockMs > limits.maxWallClockMs) {
    return { ok: false, reason: 'Wall-clock budget exceeded (' + elapsedWallClockMs + 'ms > ' + limits.maxWallClockMs + 'ms).' }
  }
  if (limits.maxActiveFlops !== undefined && usage.activeFlops > limits.maxActiveFlops) {
    return { ok: false, reason: 'Active FLOPs budget exceeded.' }
  }
  const pending = pendingReservedTotals(reservations)
  if (usage.usd + pending.usd + estimateUsd > limits.maxUsd + 1e-9) {
    return { ok: false, reason: 'USD budget cap reached ($' + (usage.usd + pending.usd).toFixed(4) + ' / $' + limits.maxUsd.toFixed(4) + ').' }
  }
  const usedTokens = totalTokensUsed(usage)
  if (usedTokens + pending.tokens + estimateTokens > limits.maxTokens) {
    return { ok: false, reason: 'Token budget cap reached (' + (usedTokens + pending.tokens) + ' / ' + limits.maxTokens + ').' }
  }
  if (usage.toolCalls + pending.toolCalls + estimateToolCalls > limits.maxToolCalls) {
    return { ok: false, reason: 'Tool-call budget cap reached (' + (usage.toolCalls + pending.toolCalls) + ' / ' + limits.maxToolCalls + ').' }
  }
  const reservation: BudgetReservation = {
    id,
    roleId,
    phaseId,
    reservedUsd: estimateUsd,
    reservedTokens: Math.trunc(estimateTokens),
    reservedToolCalls: Math.trunc(estimateToolCalls),
    createdAt: at,
  }
  return {
    ok: true,
    reservation,
    reservations: { ...reservations, [id]: reservation },
  }
}

export function settleBudget(params: {
  usage: BudgetUsage
  reservations: Record<string, BudgetReservation>
  reservationId?: string
  actualUsd: number
  inputTokens: number
  outputTokens: number
  reasoningTokens?: number
  cachedTokens?: number
  activeFlops?: number
  toolCalls?: number
  wallClockMs: number
}): { usage: BudgetUsage; reservations: Record<string, BudgetReservation> } {
  const nextReservations = { ...params.reservations }
  if (params.reservationId) delete nextReservations[params.reservationId]
  const safe = (n: number | undefined) => (n !== undefined && Number.isFinite(n) && n > 0 ? n : 0)
  const nextUsage: BudgetUsage = {
    usd: Number((params.usage.usd + safe(params.actualUsd)).toFixed(8)),
    inputTokens: params.usage.inputTokens + Math.trunc(safe(params.inputTokens)),
    outputTokens: params.usage.outputTokens + Math.trunc(safe(params.outputTokens)),
    reasoningTokens: params.usage.reasoningTokens + Math.trunc(safe(params.reasoningTokens)),
    cachedTokens: params.usage.cachedTokens + Math.trunc(safe(params.cachedTokens)),
    activeFlops: params.usage.activeFlops + safe(params.activeFlops),
    wallClockMs: Math.max(params.usage.wallClockMs, Math.trunc(safe(params.wallClockMs))),
    toolCalls: params.usage.toolCalls + Math.trunc(safe(params.toolCalls)),
    rounds: params.usage.rounds,
  }
  return { usage: nextUsage, reservations: nextReservations }
}

export type ViabilityStatus = {
  hardViable: boolean
  breaches: string[]
  burnRateUsdPerHour: number
}

export function evaluateHardViability(policy: ViabilityPolicy, state: OrgState, now: number): ViabilityStatus {
  const breaches: string[] = []
  const elapsedHours = Math.max(1 / 60, (now - state.startedAt) / 3_600_000)
  const burnRateUsdPerHour = state.usage.usd / elapsedHours
  // Enforce hourly burn cap once meaningful spend has accumulated (>= min($0.25, 25% of run maxUsd))
  if (state.usage.usd >= Math.min(0.25, state.spec.budget.maxUsd * 0.25) && burnRateUsdPerHour > policy.maxBurnUsdPerHour) {
    breaches.push('Burn rate $' + burnRateUsdPerHour.toFixed(2) + '/hr exceeds hard cap $' + policy.maxBurnUsdPerHour.toFixed(2) + '/hr.')
  }
  if (state.consecutiveFaults >= policy.maxConsecutiveFaults) {
    breaches.push('Consecutive role faults (' + state.consecutiveFaults + ') reached hard cap (' + policy.maxConsecutiveFaults + ').')
  }
  const openDissent = state.dissentDossiers.filter(d => d.status === 'open').length
  if (openDissent > policy.maxUnresolvedDissent) {
    breaches.push('Unresolved dissent dossiers (' + openDissent + ') exceed cap (' + policy.maxUnresolvedDissent + ').')
  }
  return { hardViable: breaches.length === 0, breaches, burnRateUsdPerHour }
}
