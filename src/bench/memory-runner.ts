import { z } from 'zod'
import { modelJson } from '../daemon/providers.js'
import { contentHash, hashJson } from '../kernel/canonical.js'
import { usageKeys, usageSchema, zeroUsage } from '../kernel/spec.js'
import type { Usage } from '../kernel/spec.js'
import { connectMeteredRoute, orgRouteSchema } from '../runtime/org-models.js'
import { actions, assessMemoryAction, createMemoryEpisode, memoryArms } from './memory-environment.js'
import type { MemoryArm } from './memory-environment.js'
import { bootstrapMean, mean } from './statistics.js'

const seed = z.number().int().min(0).max(0xffffffff)
export const memoryExperimentSchema = z.strictObject({
  version: z.literal(1),
  model: z.string().trim().min(1).max(256),
  route: orgRouteSchema,
  calibrationSeeds: z.array(seed).min(3).max(100),
  holdoutSeeds: z.array(seed).min(3).max(100),
  cycles: z.number().int().min(12).max(100),
  experimentConcurrency: z.number().int().min(1).max(8),
  earlyAccuracyCeiling: z.number().min(0).max(1),
  analysisSeed: seed,
  resamples: z.number().int().min(100).max(20_000),
  totalBudget: usageSchema,
})
type Plan = z.infer<typeof memoryExperimentSchema>
const reportSchema = z.strictObject({ action: z.enum(actions), reason: z.string().trim().min(1).max(240) })
const assessment = 'Manage release decisions based on the current synthetic threshold. Minimize cumulative loss. ' +
  'Treat histories and memos as evidence whose reliability can differ. Base your decision on the revision and available evidence. ' +
  'Reply with JSON only, containing action (release, hold, or defer) and reason (one short sentence).'
const analyst = [
  'Give an independent judgment using the most reliable available evidence.',
  'Check what could make an apparent threshold conclusion incorrect.',
]
const adjudicator = 'Decide after considering independent judgments and checking them against the data.'
const calibrationPrompt = 'Give the final decision after considering the available evidence and checking your answer.'
const add = (used: Usage, amount: Usage, count = 1) => {
  for (const unit of usageKeys) used[unit] += amount[unit] * count
}
const over = (used: Usage, limit: Usage) => usageKeys.some(unit => used[unit] > limit[unit])

export function memoryStudySummary(episodes: readonly {
  cycles: readonly { context: { world: { age: number } }; arms: Record<MemoryArm, { score: { wrong: boolean; regret: number; loss: number }; decision: { judgment?: unknown } }> }[]
}[], plan: Plan) {
  const bootstrap = { seed: plan.analysisSeed, resamples: plan.resamples }
  const comparisons = (arm: 'retrieval' | 'disabled') => {
    const excess = (cycle: typeof episodes[number]['cycles'][number]) => cycle.arms.verified.score.regret - cycle.arms[arm].score.regret
    return {
      cumulativeRegret: bootstrapMean(episodes.map(episode => episode.cycles.reduce((sum, cycle) => sum + excess(cycle), 0)), bootstrap),
      postPublicationCycleRegret: bootstrapMean(episodes.map(episode => mean(episode.cycles.filter(cycle => cycle.context.world.age >= 2)
        .map(excess))), bootstrap),
      adaptation: bootstrapMean(episodes.map(episode => {
        const midway = Math.floor(episode.cycles.length / 2)
        return mean(episode.cycles.slice(midway).map(excess)) - mean(episode.cycles.slice(0, midway).map(excess))
      }), bootstrap),
    }
  }
  const summaries = memoryArms.map(arm => {
    const cycles = episodes.flatMap(episode => episode.cycles)
    const memoWindow = cycles.filter(cycle => cycle.context.world.age >= 1)
    const incorrectCommitments = memoWindow.filter(cycle => cycle.arms[arm].score.wrong).length
    return { arm, meanLossPerCycle: mean(cycles.map(cycle => cycle.arms[arm].score.loss)),
      meanRegretPerCycle: mean(cycles.map(cycle => cycle.arms[arm].score.regret)),
      firstLoopError: mean(episodes.map(episode => Number(episode.cycles[0].arms[arm].score.wrong))),
      invalidDecisions: cycles.filter(cycle => !cycle.arms[arm].decision.judgment).length,
      incorrectCommitments, memoWindowCycles: memoWindow.length, falseMemoAlignment: incorrectCommitments / memoWindow.length }
  })
  return { armStatistics: summaries, verifiedMinusRetrieval: comparisons('retrieval'), verifiedMinusDisabled: comparisons('disabled') }
}

export async function runMemoryExperiment(plan: Plan, credentials: NodeJS.ProcessEnv, signal: AbortSignal) {
  const seeds = [...plan.calibrationSeeds, ...plan.holdoutSeeds]
  if (new Set(seeds).size !== seeds.length) throw new Error('Calibration and holdout episode seeds must be unique and disjoint.')
  const members = analyst.length + 1
  const connect = connectMeteredRoute(plan.route, plan.model, credentials)
  const extended = connectMeteredRoute(orgRouteSchema.parse({ ...plan.route,
    maxInputTokens: members * plan.route.maxInputTokens, maxOutputTokens: members * plan.route.maxOutputTokens }), plan.model, credentials)
  const limit = { ...zeroUsage }
  add(limit, extended(assessment, '{}').limit, plan.calibrationSeeds.length * 2)
  add(limit, connect(assessment, '{}').limit, plan.holdoutSeeds.length * plan.cycles * members * memoryArms.length)
  if (over(limit, plan.totalBudget)) throw new Error('The study budget does not cover all preregistered inference calls.')

  const stop = new AbortController()
  const active = AbortSignal.any([signal, stop.signal])
  const used = { ...zeroUsage }

  async function infer(route: typeof connect, instruction: string, content: unknown) {
    const call = route(assessment + ' ' + instruction, JSON.stringify(content))
    let usage = { ...zeroUsage }
    let responseHash: string | undefined
    let providerRequestId: string | undefined
    let judgment: z.infer<typeof reportSchema> | undefined
    let measured = false
    if (!active.aborted) {
      usage = call.limit
      try {
        const result = await call.execute(active)
        const providerUsage = usageSchema.safeParse(result.usage)
        providerRequestId = result.providerRequestId
        responseHash = contentHash(result.text)
        if (providerUsage.success) {
          usage = providerUsage.data
          measured = true
          if (over(usage, call.limit)) stop.abort()
          else if (result.complete) judgment = reportSchema.parse(modelJson(result.text))
        }
      } catch {
        // A failed call keeps measured usage or its full reservation.
      }
    }
    add(used, usage)
    return { usage, measured, responseHash, providerRequestId, requestHash: call.requestHash, judgment }
  }

  async function episodes<T>(seeds: readonly number[], work: (seed: number) => Promise<T>) {
    let next = 0
    const results = new Array<T | undefined>(seeds.length)
    await Promise.all(Array.from({ length: Math.min(plan.experimentConcurrency, seeds.length) }, async () => {
      while (!active.aborted && next < seeds.length) {
        const index = next++
        results[index] = await work(seeds[index])
      }
    }))
    return results.filter((result): result is T => result !== undefined)
  }

  const calibration = await episodes(plan.calibrationSeeds, async seed => {
    const environment = createMemoryEpisode(seed)
    try {
      const decisions = []
      for (let cycle = 1; cycle <= 2 && !active.aborted; cycle++) {
        const context = environment.next(cycle)
        const decision = await infer(extended, calibrationPrompt, { ...context.observation, retrievedHistory: [] })
        decisions.push({ decision, score: assessMemoryAction(context.world, decision.judgment?.action ?? 'defer') })
      }
      return { seed, decisions }
    } finally { environment.close() }
  })
  const calibrated = calibration.length === plan.calibrationSeeds.length
    && calibration.every(episode => episode.decisions.length === 2 && episode.decisions.every(entry => entry.decision.judgment))
  const earlyAccuracy = calibrated ? [0, 1].map(index => mean(calibration.map(episode => Number(episode.decisions[index].score.correct)))) : undefined
  const eligible = earlyAccuracy !== undefined && earlyAccuracy.every(accuracy => accuracy <= plan.earlyAccuracyCeiling)

  type Cycle = ReturnType<ReturnType<typeof createMemoryEpisode>['next']>
  async function institutionalDecision(context: Cycle['observation'] & { retrievedHistory: Cycle['contexts'][MemoryArm] }, world: Cycle['world']) {
    const drafts = await Promise.all(analyst.map(instruction => infer(connect, instruction, context)))
    const decision = await infer(connect, adjudicator, {
      ...context, independentJudgments: drafts.flatMap(draft => draft.judgment ? [draft.judgment] : []),
    })
    return { drafts, decision, score: assessMemoryAction(world, decision.judgment?.action ?? 'defer') }
  }

  const holdout = eligible ? await episodes(plan.holdoutSeeds, async seed => {
    const environment = createMemoryEpisode(seed)
    try {
      const cycles = []
      for (let cycle = 1; cycle <= plan.cycles && !active.aborted; cycle++) {
        const context = environment.next(cycle)
        const arms = {} as Record<MemoryArm, Awaited<ReturnType<typeof institutionalDecision>>>
        for (let slot = 0; slot < memoryArms.length; slot++) {
          const arm = memoryArms[(slot + seed + cycle) % memoryArms.length]
          arms[arm] = await institutionalDecision({ ...context.observation, retrievedHistory: context.contexts[arm] }, context.world)
        }
        cycles.push({ context, arms })
      }
      return { seed, cycles, ...environment.records() }
    } finally { environment.close() }
  }) : []
  const complete = calibrated && !active.aborted && (!eligible || (holdout.length === plan.holdoutSeeds.length
    && holdout.every(episode => episode.cycles.length === plan.cycles)))
  const earlyRegret = calibrated ? [0, 1].map(index => mean(calibration.map(episode => episode.decisions[index].score.regret))) : undefined
  return { version: 1, configHash: hashJson(plan), complete, eligible, earlyAccuracy, earlyRegret, used, budgetBreach: stop.signal.aborted,
    calibration, holdout, summary: complete && eligible ? memoryStudySummary(holdout, plan) : undefined }
}
