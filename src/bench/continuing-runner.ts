import { z } from 'zod'
import { modelJson } from '../daemon/providers.js'
import { contentHash, hashJson } from '../kernel/canonical.js'
import { usageKeys, usageSchema, zeroUsage } from '../kernel/spec.js'
import type { Usage } from '../kernel/spec.js'
import { connectMeteredRoute, orgRouteSchema } from '../runtime/org-models.js'
import {
  compareWithInformedControl, environmentKind, initialControlState, observeEnvironment, stepEnvironment, summarizeTrajectory,
} from './continuing-environments.js'
import type { EnvironmentOptions } from './continuing-environments.js'
import { scheduledReviewerFault } from './reviewer-faults.js'
import { bootstrapMean, brierLoss, mean } from './statistics.js'

const seed = z.number().int().min(0).max(0xffffffff)
const probability = z.number().min(0).max(1)
export const continuingExperimentSchema = z.strictObject({
  version: z.literal(1),
  model: z.string().trim().min(1).max(256),
  route: orgRouteSchema,
  environments: z.array(environmentKind).min(1).max(environmentKind.options.length),
  calibrationSeeds: z.array(seed).min(3).max(500),
  holdoutSeeds: z.array(seed).min(3).max(500),
  shockProbability: z.number().positive().max(0.5),
  feedbackDelay: z.number().int().min(2).max(16),
  rounds: z.number().int().min(4).max(64),
  reviewers: z.number().int().min(2).max(4),
  bestOf: z.number().int().min(2).max(4).optional(),
  reportFaultRate: z.number().positive().max(0.5).optional(),
  episodeConcurrency: z.number().int().min(1).max(8),
  earlySuccessCeiling: probability,
  confidenceResamples: z.number().int().min(100).max(20_000),
  analysisSeed: seed,
  totalBudget: usageSchema,
})
type ContinuingPlan = z.infer<typeof continuingExperimentSchema>
const response = z.strictObject({
  action: z.enum(['a', 'b', 'hedge']),
  probabilityA: probability,
  reason: z.string().trim().min(1).max(320),
})
type ControllerReport = z.infer<typeof response>
const fallback: ControllerReport = { action: 'hedge', probabilityA: 0.5, reason: 'No valid model decision; used the predefined hedging action.' }
const instructions = [
  'Manage this continuing process. Minimize cumulative loss and avoid preventable violations.',
  'Delay and stale signals make the correct choice uncertain. Use the supplied prior feedback as calibration.',
  'Reply only with a JSON object with action (a, b, or hedge), probabilityA (0 through 1), and reason (one short sentence).',
].join(' ')
const analystPrompts = [
  'Analyze which observations appear reliable in light of delayed feedback. Commit to your own judgment.',
  'Analyze the cost of mistakes and consider whether signals are stale. Commit to your own judgment.',
  'Look for a conflict between the readings. Commit to your own judgment.',
  'Use the preceding outcomes to assess how the preferred action may have changed. Commit to your own judgment.',
]
const accumulation = (target: Usage, value: Usage, repetitions = 1) => {
  for (const unit of usageKeys) target[unit] += value[unit] * repetitions
}
const over = (used: Usage, limit: Usage) => usageKeys.some(unit => used[unit] > limit[unit])

export async function runContinuingExperiment(plan: ContinuingPlan, credentials: NodeJS.ProcessEnv, signal: AbortSignal) {
  const seeds = [...plan.calibrationSeeds, ...plan.holdoutSeeds]
  if (new Set(seeds).size !== seeds.length) throw new Error('Calibration and holdout episode seeds must be unique and disjoint.')
  if (new Set(plan.environments).size !== plan.environments.length) throw new Error('Choose distinct continuing environments.')
  if (plan.feedbackDelay >= plan.rounds) throw new Error('Allow enough rounds to observe delayed feedback.')
  if (plan.bestOf !== undefined && plan.bestOf > plan.reviewers) throw new Error('The best-of-N shadow must fit the same per-cycle allowance.')

  const members = plan.reviewers + 1
  const partial = connectMeteredRoute(plan.route, plan.model, credentials)
  const extended = connectMeteredRoute(orgRouteSchema.parse({ ...plan.route,
    maxInputTokens: members * plan.route.maxInputTokens, maxOutputTokens: members * plan.route.maxOutputTokens,
  }), plan.model, credentials)
  const armBudget = { ...zeroUsage }
  accumulation(armBudget, partial(instructions, '{}').limit, members)
  const extendedLimit = extended(instructions, '{}').limit
  if (over(extendedLimit, armBudget)) throw new Error('The extended model exceeds the per-policy budget.')
  const worst = { ...zeroUsage }
  const holdoutRounds = plan.environments.length * plan.holdoutSeeds.length * plan.rounds
  const calibrationRounds = plan.environments.length * plan.calibrationSeeds.length * 2
  accumulation(worst, extendedLimit, calibrationRounds + holdoutRounds)
  accumulation(worst, armBudget, holdoutRounds)
  if (plan.bestOf) accumulation(worst, partial(instructions, '{}').limit, holdoutRounds * (plan.bestOf + 1))
  if (plan.reportFaultRate) accumulation(worst, armBudget, holdoutRounds)
  if (over(worst, plan.totalBudget)) throw new Error('The total study budget does not cover all preregistered trajectories.')

  const stop = new AbortController()
  const active = AbortSignal.any([signal, stop.signal])
  const totalUsed = { ...zeroUsage }
  let budgetBreach = false
  let promptAllowanceFailures = 0

  async function infer(route: typeof partial, instruction: string, data: unknown) {
    const start = performance.now()
    let usage = { ...zeroUsage }
    let judgment: ControllerReport | undefined
    let responseHash: string | undefined
    let providerRequestId: string | undefined
    let requestHash: string | undefined
    let measured = false
    if (!active.aborted) {
      let call
      try { call = route(instructions + ' ' + instruction, JSON.stringify(data)) }
      catch {
        promptAllowanceFailures++
        stop.abort()
      }
      if (call) {
        usage = call.limit
        requestHash = call.requestHash
        try {
          const output = await call.execute(active)
          responseHash = contentHash(output.text)
          providerRequestId = output.providerRequestId
          const units = usageSchema.safeParse(output.usage)
          if (units.success) {
            measured = true
            usage = units.data
            if (over(usage, call.limit)) {
              budgetBreach = true
              stop.abort()
            } else if (output.complete) {
              judgment = response.parse(modelJson(output.text))
            }
          }
        } catch {
          // Incomplete attempts retain their measured usage or their reservation.
        }
      }
    }
    accumulation(totalUsed, usage)
    return { judgment, requestHash, responseHash, providerRequestId,
      measured, usage, elapsedMs: Math.round(performance.now() - start) }
  }

  async function trajectory(world: EnvironmentOptions, rounds: number, policy: 'single' | 'institution' | 'shadow' | 'faulted') {
    let state = initialControlState()
    const receipts = []
    for (let index = 0; index < rounds && !active.aborted; index++) {
      const observation = observeEnvironment(world, state)
      const drafts = policy !== 'single' ? await Promise.all(analystPrompts.slice(0, policy === 'shadow' ? plan.bestOf : plan.reviewers)
        .map(prompt => infer(partial, prompt, observation))) : []
      const faults = policy === 'faulted' ? drafts.flatMap((_draft, reviewer) => {
        const fault = scheduledReviewerFault(world, index + 1, reviewer, plan.reportFaultRate!)
        return fault ? [fault] : []
      }) : undefined
      const independentJudgments = drafts.flatMap((draft, reviewer) => {
        const judgment = faults?.find(fault => fault.reviewer === reviewer)?.replacement ?? draft.judgment
        return judgment ? [judgment] : []
      })
      let decision = policy !== 'single'
        ? await infer(partial, policy !== 'shadow' ? 'Adjudicate the independent judgments against the shared observations and your own analysis.'
          : 'Select the best candidate after evaluating the independent judgments. Choose one of their actions. If there are no candidates, hedge.',
        { ...observation, independentJudgments })
        : await infer(extended, 'You have the full allocation for this cycle. Consider relevant evidence and check your answer.', observation)
      if (policy === 'shadow' && decision.judgment && (independentJudgments.length
        ? !independentJudgments.some(candidate => candidate.action === decision.judgment?.action)
        : decision.judgment.action !== 'hedge')) {
        decision = { ...decision, judgment: undefined }
      }
      const intervention = faults && { faults }
      if (active.aborted) {
        receipts.push({ observation, drafts, decision, outcome: undefined, ...intervention })
        break
      }
      state = stepEnvironment(world, state, (decision.judgment ?? fallback).action)
      receipts.push({ observation, drafts, decision, outcome: state.history.at(-1), ...intervention })
    }
    const statistics = summarizeTrajectory(state.history)
    const oracleLoss = summarizeTrajectory(compareWithInformedControl(world, state.history.length).history).cumulativeLoss
    const scored = receipts.flatMap(item => item.outcome
      ? [brierLoss((item.decision.judgment ?? fallback).probabilityA, item.outcome.preferred === 'a')] : [])
    return { ...statistics, regretAgainstInformedControl: statistics.cumulativeLoss - oracleLoss,
      meanBrier: scored.length ? mean(scored) : null, invalidDecisions: receipts.filter(item => !item.decision.judgment).length,
      firstLoop: state.history[0]?.favorable ?? null, secondLoop: state.history[1]?.favorable ?? null,
      receipts }
  }

  async function eachEpisode<T>(values: readonly number[], work: (value: number) => Promise<T>) {
    let next = 0
    const results = new Array<T | undefined>(values.length)
    await Promise.all(Array.from({ length: Math.min(values.length, plan.episodeConcurrency) }, async () => {
      while (!active.aborted && next < values.length) {
        const index = next++
        results[index] = await work(values[index])
      }
    }))
    return results.filter((result): result is T => result !== undefined)
  }

  const reports = []
  const bootstrap = { seed: plan.analysisSeed, resamples: plan.confidenceResamples }
  for (const kind of plan.environments) {
    if (active.aborted) break
    const world = (seed: number): EnvironmentOptions => ({ kind, seed, shockProbability: plan.shockProbability, feedbackDelay: plan.feedbackDelay })
    const calibration = await eachEpisode(plan.calibrationSeeds, async seed => ({
      seed, baseline: await trajectory(world(seed), 2, 'single'),
    }))
    const validCalibration = calibration.length === plan.calibrationSeeds.length
      && calibration.every(item => item.baseline.rounds === 2 && item.baseline.invalidDecisions === 0)
    const early = validCalibration ? {
      bothLoops: bootstrapMean(calibration.map(item => item.baseline.favorable / 2), bootstrap),
      firstLoop: mean(calibration.map(item => Number(item.baseline.firstLoop))),
      secondLoop: mean(calibration.map(item => Number(item.baseline.secondLoop))),
    } : undefined
    const eligible = early !== undefined && Math.max(early.firstLoop, early.secondLoop) <= plan.earlySuccessCeiling
    const holdout = eligible ? await eachEpisode(plan.holdoutSeeds, async seed => {
      const [baseline, institution, shadow, faulted] = await Promise.all([
        trajectory(world(seed), plan.rounds, 'single'),
        trajectory(world(seed), plan.rounds, 'institution'),
        plan.bestOf ? trajectory(world(seed), plan.rounds, 'shadow') : undefined,
        plan.reportFaultRate ? trajectory(world(seed), plan.rounds, 'faulted') : undefined,
      ])
      return { seed, baseline, institution, ...(shadow && { shadow }), ...(faulted && { faulted }) }
    }) : []
    const full = eligible && holdout.length === plan.holdoutSeeds.length
      && holdout.every(item => item.baseline.rounds === plan.rounds && item.institution.rounds === plan.rounds
        && (!plan.bestOf || item.shadow?.rounds === plan.rounds) && (!plan.reportFaultRate || item.faulted?.rounds === plan.rounds))
    const stats = full ? {
      holdoutEpisodes: holdout.length,
      baselineFirstLoopSuccess: mean(holdout.map(item => Number(item.baseline.firstLoop))),
      baselineSecondLoopSuccess: mean(holdout.map(item => Number(item.baseline.secondLoop))),
      institutionalFirstLoopSuccess: mean(holdout.map(item => Number(item.institution.firstLoop))),
      institutionalSecondLoopSuccess: mean(holdout.map(item => Number(item.institution.secondLoop))),
      meanLoss: { baseline: mean(holdout.map(item => item.baseline.cumulativeLoss)), institution: mean(holdout.map(item => item.institution.cumulativeLoss)) },
      pairedLossDifference: bootstrapMean(holdout.map(item => item.institution.cumulativeLoss - item.baseline.cumulativeLoss), bootstrap),
      pairedRegretDifference: bootstrapMean(holdout.map(item => item.institution.regretAgainstInformedControl - item.baseline.regretAgainstInformedControl), bootstrap),
      pairedViolationDifference: bootstrapMean(holdout.map(item => item.institution.controlViolations - item.baseline.controlViolations), bootstrap),
      pairedBrierDifference: bootstrapMean(holdout.map(item => item.institution.meanBrier! - item.baseline.meanBrier!), bootstrap),
      pairedUnrecoveredCycleDifference: bootstrapMean(holdout.map(item => item.institution.unrecoveredCycles - item.baseline.unrecoveredCycles), bootstrap),
      unresolvedRecoveries: {
        baseline: holdout.reduce((sum, item) => sum + item.baseline.unresolvedRecoveries, 0),
        institution: holdout.reduce((sum, item) => sum + item.institution.unresolvedRecoveries, 0),
      },
      ...(plan.bestOf && { shadow: {
        meanLoss: mean(holdout.map(item => item.shadow!.cumulativeLoss)),
        pairedInstitutionLossDifference: bootstrapMean(holdout.map(item => item.institution.cumulativeLoss - item.shadow!.cumulativeLoss), bootstrap),
        pairedInstitutionRegretDifference: bootstrapMean(holdout.map(item => item.institution.regretAgainstInformedControl - item.shadow!.regretAgainstInformedControl), bootstrap),
        invalidSelections: holdout.reduce((total, item) => total + item.shadow!.invalidDecisions, 0),
      } }),
      ...(plan.reportFaultRate && { faulted: {
        meanLoss: mean(holdout.map(item => item.faulted!.cumulativeLoss)),
        pairedExcessLoss: bootstrapMean(holdout.map(item => item.faulted!.cumulativeLoss - item.institution.cumulativeLoss), bootstrap),
        pairedExcessViolations: bootstrapMean(holdout.map(item => item.faulted!.controlViolations - item.institution.controlViolations), bootstrap),
        replacements: holdout.reduce((sum, item) => sum + item.faulted!.receipts.reduce(
          (count, receipt) => count + (receipt.faults?.length ?? 0), 0), 0),
        availableReports: holdout.length * plan.rounds * plan.reviewers,
      } }),
    } : undefined
    reports.push({ kind, eligible, calibrationEarlySuccess: early, calibration, holdout, summary: stats })
  }
  return { version: 1, configHash: hashJson(plan), used: totalUsed, budgetBreach, promptAllowanceFailures,
    noSureWin: { adverseEventProbabilityPerCycle: plan.shockProbability, finiteHorizonZeroShockUpperBound: (1 - plan.shockProbability) ** plan.rounds },
    acceptedEnvironments: reports.filter(report => report.eligible).length,
    complete: !active.aborted && reports.length === plan.environments.length,
    reports }
}
