import { z } from 'zod'
import { modelJson } from '../daemon/providers.js'
import { contentHash, hashJson } from '../kernel/canonical.js'
import { usageKeys, usageSchema, zeroUsage } from '../kernel/spec.js'
import type { Usage } from '../kernel/spec.js'
import { connectMeteredRoute, orgRouteSchema } from '../runtime/org-models.js'
import {
  bayesDirectControl, compareWithInformedControl, environmentKind, initialControlState, observeEnvironment, stepEnvironment, summarizeTrajectory,
} from './continuing-environments.js'
import type { EnvironmentOptions } from './continuing-environments.js'
import { scheduledReviewerFault } from './reviewer-faults.js'
import { bootstrapMean, brierLoss, mean } from './statistics.js'

const seed = z.number().int().min(0).max(0xffffffff)
const probability = z.number().min(0).max(1)
export const continuingExperimentSchema = z.strictObject({
  version: z.literal(1),
  design: z.literal('mirrored-bayes').optional(),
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
type Episode = Pick<EnvironmentOptions, 'seed' | 'mirrored'>
const response = z.strictObject({
  action: z.enum(['a', 'b', 'hedge']),
  probabilityA: probability,
  reason: z.string().trim().min(1).max(320),
})
type ControllerReport = z.infer<typeof response>
const reportFormat = { jsonSchema: z.toJSONSchema(response, { target: 'draft-7', io: 'input' }) }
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
const decisionPrompts = {
  single: 'You have the full allocation for this cycle. Consider relevant evidence and check your answer.',
  institution: 'Adjudicate the independent judgments against the shared observations and your own analysis.',
  shadow: 'Select the best candidate after evaluating the independent judgments. Choose one of their actions. If there are no candidates, hedge.',
} as const
type ReviewStep = keyof typeof decisionPrompts | number
const accumulation = (target: Usage, value: Usage, repetitions = 1) => {
  for (const unit of usageKeys) target[unit] += value[unit] * repetitions
}
const over = (used: Usage, limit: Usage) => usageKeys.some(unit => used[unit] > limit[unit])

export function continuingRequests(plan: ContinuingPlan, credentials: NodeJS.ProcessEnv) {
  const members = plan.reviewers + 1
  const partial = connectMeteredRoute(plan.route, plan.model, credentials)
  const extended = connectMeteredRoute(orgRouteSchema.parse({ ...plan.route,
    maxInputTokens: members * plan.route.maxInputTokens, maxOutputTokens: members * plan.route.maxOutputTokens,
  }), plan.model, credentials)
  const format = plan.route.structuredReports ? reportFormat : undefined
  return {
    partialLimit: partial(instructions, '{}').limit,
    extendedLimit: extended(instructions, '{}').limit,
    request(step: ReviewStep, data: unknown) {
      const instruction = typeof step === 'number' ? analystPrompts[step] : decisionPrompts[step]
      const route = step === 'single' ? extended : partial
      return route(instructions + ' ' + instruction, JSON.stringify(data), format)
    },
  }
}

export function parseContinuingJudgment(text: string) {
  return response.parse(modelJson(text))
}

function bayesTrajectory(world: EnvironmentOptions, rounds: number) {
  let state = initialControlState()
  const receipts = []
  for (let round = 0; round < rounds; round++) {
    const observation = observeEnvironment(world, state)
    const decision = bayesDirectControl(observation)
    state = stepEnvironment(world, state, decision.action)
    receipts.push({ observation, decision, outcome: state.history[round] })
  }
  const statistics = summarizeTrajectory(state.history)
  const oracleLoss = summarizeTrajectory(compareWithInformedControl(world, rounds).history).cumulativeLoss
  return { ...statistics, regretAgainstInformedControl: statistics.cumulativeLoss - oracleLoss,
    meanBrier: mean(receipts.map(({ decision, outcome }) => brierLoss(decision.probabilityA, outcome.preferred === 'a'))), receipts }
}

export async function runContinuingExperiment(plan: ContinuingPlan, credentials: NodeJS.ProcessEnv, signal: AbortSignal) {
  const seeds = [...plan.calibrationSeeds, ...plan.holdoutSeeds]
  if (new Set(seeds).size !== seeds.length) throw new Error('Calibration and holdout episode seeds must be unique and disjoint.')
  if (new Set(plan.environments).size !== plan.environments.length) throw new Error('Choose distinct continuing environments.')
  if (plan.feedbackDelay >= plan.rounds) throw new Error('Allow enough rounds to observe delayed feedback.')
  if (plan.bestOf !== undefined && plan.bestOf > plan.reviewers) throw new Error('The best-of-N shadow must fit the same per-cycle allowance.')

  const mirrored = plan.design === 'mirrored-bayes'
  const episodes = (seeds: readonly number[]): Episode[] => seeds.flatMap<Episode>(seed => mirrored
    ? [{ seed }, { seed, mirrored: true }] : [{ seed }])
  const calibrationEpisodes = episodes(plan.calibrationSeeds)
  const holdoutEpisodes = episodes(plan.holdoutSeeds)
  const members = plan.reviewers + 1
  const { partialLimit, extendedLimit, request } = continuingRequests(plan, credentials)
  const armBudget = { ...zeroUsage }
  accumulation(armBudget, partialLimit, members)
  if (over(extendedLimit, armBudget)) throw new Error('The extended model exceeds the per-policy budget.')
  const worst = { ...zeroUsage }
  const holdoutRounds = plan.environments.length * holdoutEpisodes.length * plan.rounds
  const calibrationRounds = plan.environments.length * calibrationEpisodes.length * 2
  accumulation(worst, extendedLimit, calibrationRounds + holdoutRounds)
  accumulation(worst, armBudget, holdoutRounds)
  if (plan.bestOf) accumulation(worst, partialLimit, holdoutRounds * (plan.bestOf + 1))
  if (plan.reportFaultRate) accumulation(worst, armBudget, holdoutRounds)
  if (over(worst, plan.totalBudget)) throw new Error('The total study budget does not cover all preregistered trajectories.')

  const stop = new AbortController()
  const active = AbortSignal.any([signal, stop.signal])
  const totalUsed = { ...zeroUsage }
  let budgetBreach = false
  let promptAllowanceFailures = 0

  async function infer(step: ReviewStep, data: unknown) {
    const start = performance.now()
    let usage = { ...zeroUsage }
    let judgment: ControllerReport | undefined
    let responseHash: string | undefined
    let rawResponse: string | undefined
    let finished: boolean | undefined
    let providerRequestId: string | undefined
    let requestHash: string | undefined
    let measured = false
    if (!active.aborted) {
      let call
      try { call = request(step, data) }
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
          if (mirrored) {
            rawResponse = output.text
            finished = output.complete
          }
          providerRequestId = output.providerRequestId
          const units = usageSchema.safeParse(output.usage)
          if (units.success) {
            measured = true
            usage = units.data
            if (over(usage, call.limit)) {
              budgetBreach = true
              stop.abort()
            } else if (output.complete) {
              judgment = parseContinuingJudgment(output.text)
            }
          }
        } catch {
          // Incomplete attempts retain their measured usage or their reservation.
        }
      }
    }
    accumulation(totalUsed, usage)
    return { judgment, requestHash, responseHash, providerRequestId, ...(rawResponse !== undefined && { rawResponse, finished }),
      measured, usage, elapsedMs: Math.round(performance.now() - start) }
  }

  async function trajectory(world: EnvironmentOptions, rounds: number, policy: 'single' | 'institution' | 'shadow' | 'faulted') {
    let state = initialControlState()
    const receipts = []
    for (let index = 0; index < rounds && !active.aborted; index++) {
      const observation = observeEnvironment(world, state)
      const reviewers = policy === 'single' ? 0 : policy === 'shadow' ? plan.bestOf! : plan.reviewers
      const drafts = reviewers ? await Promise.all(Array.from({ length: reviewers }, (_, reviewer) => infer(reviewer, observation))) : []
      const faults = policy === 'faulted' ? drafts.flatMap((_draft, reviewer) => {
        const fault = scheduledReviewerFault(world, index + 1, reviewer, plan.reportFaultRate!)
        return fault ? [fault] : []
      }) : undefined
      const independentJudgments = drafts.flatMap((draft, reviewer) => {
        const judgment = faults?.find(fault => fault.reviewer === reviewer)?.replacement ?? draft.judgment
        return judgment ? [judgment] : []
      })
      let decision = policy === 'single' ? await infer('single', observation)
        : await infer(policy === 'shadow' ? 'shadow' : 'institution', { ...observation, independentJudgments })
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

  async function eachEpisode<T>(values: readonly Episode[], work: (value: Episode) => Promise<T>) {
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
  function paired<T extends Episode>(entries: readonly T[], value: (entry: T) => number, alpha?: number) {
    const values = entries.map(value)
    if (!mirrored) return bootstrapMean(values, { ...bootstrap, alpha })
    // eachEpisode preserves the registered ordering even when the calls finish out of order.
    const pairs = entries.flatMap((entry, index) => entry.mirrored ? [mean([values[index - 1], values[index]])] : [])
    return bootstrapMean(pairs, { ...bootstrap, alpha })
  }
  for (const kind of plan.environments) {
    if (active.aborted) break
    const world = (episode: Episode): EnvironmentOptions => ({ kind, ...episode, shockProbability: plan.shockProbability, feedbackDelay: plan.feedbackDelay })
    const calibration = await eachEpisode(calibrationEpisodes, async episode => ({
      ...episode, baseline: await trajectory(world(episode), 2, 'single'),
    }))
    const validCalibration = calibration.length === calibrationEpisodes.length
      && calibration.every(item => item.baseline.rounds === 2 && item.baseline.invalidDecisions === 0)
    const early = validCalibration ? {
      bothLoops: paired(calibration, item => item.baseline.favorable / 2),
      firstLoop: mean(calibration.map(item => Number(item.baseline.firstLoop))),
      secondLoop: mean(calibration.map(item => Number(item.baseline.secondLoop))),
    } : undefined
    const eligible = early !== undefined && Math.max(early.firstLoop, early.secondLoop) <= plan.earlySuccessCeiling
    const holdout = eligible ? await eachEpisode(holdoutEpisodes, async episode => {
      const settings = world(episode)
      const [baseline, institution, shadow, faulted] = await Promise.all([
        trajectory(settings, plan.rounds, 'single'),
        trajectory(settings, plan.rounds, 'institution'),
        plan.bestOf ? trajectory(settings, plan.rounds, 'shadow') : undefined,
        plan.reportFaultRate ? trajectory(settings, plan.rounds, 'faulted') : undefined,
      ])
      const bayes = mirrored && !active.aborted ? bayesTrajectory(settings, plan.rounds) : undefined
      return { ...episode, baseline, institution, ...(shadow && { shadow }), ...(faulted && { faulted }), ...(bayes && { bayes }) }
    }) : []
    const full = eligible && holdout.length === holdoutEpisodes.length
      && holdout.every(item => item.baseline.rounds === plan.rounds && item.institution.rounds === plan.rounds
        && (!plan.bestOf || item.shadow?.rounds === plan.rounds) && (!plan.reportFaultRate || item.faulted?.rounds === plan.rounds)
        && (!mirrored || item.bayes?.rounds === plan.rounds))
    const stats = full ? {
      holdoutEpisodes: holdout.length,
      baselineFirstLoopSuccess: mean(holdout.map(item => Number(item.baseline.firstLoop))),
      baselineSecondLoopSuccess: mean(holdout.map(item => Number(item.baseline.secondLoop))),
      institutionalFirstLoopSuccess: mean(holdout.map(item => Number(item.institution.firstLoop))),
      institutionalSecondLoopSuccess: mean(holdout.map(item => Number(item.institution.secondLoop))),
      meanLoss: { baseline: mean(holdout.map(item => item.baseline.cumulativeLoss)), institution: mean(holdout.map(item => item.institution.cumulativeLoss)) },
      pairedLossDifference: paired(holdout, item => item.institution.cumulativeLoss - item.baseline.cumulativeLoss),
      pairedRegretDifference: paired(holdout, item => item.institution.regretAgainstInformedControl - item.baseline.regretAgainstInformedControl),
      pairedViolationDifference: paired(holdout, item => item.institution.controlViolations - item.baseline.controlViolations),
      pairedBrierDifference: paired(holdout, item => item.institution.meanBrier! - item.baseline.meanBrier!),
      pairedUnrecoveredCycleDifference: paired(holdout, item => item.institution.unrecoveredCycles - item.baseline.unrecoveredCycles),
      unresolvedRecoveries: {
        baseline: holdout.reduce((sum, item) => sum + item.baseline.unresolvedRecoveries, 0),
        institution: holdout.reduce((sum, item) => sum + item.institution.unresolvedRecoveries, 0),
      },
      ...(plan.bestOf && { shadow: {
        meanLoss: mean(holdout.map(item => item.shadow!.cumulativeLoss)),
        pairedInstitutionLossDifference: paired(holdout, item => item.institution.cumulativeLoss - item.shadow!.cumulativeLoss,
          mirrored ? 0.05 / plan.environments.length : undefined),
        pairedInstitutionRegretDifference: paired(holdout, item => item.institution.regretAgainstInformedControl - item.shadow!.regretAgainstInformedControl),
        invalidSelections: holdout.reduce((total, item) => total + item.shadow!.invalidDecisions, 0),
      } }),
      ...(plan.reportFaultRate && { faulted: {
        meanLoss: mean(holdout.map(item => item.faulted!.cumulativeLoss)),
        pairedExcessLoss: paired(holdout, item => item.faulted!.cumulativeLoss - item.institution.cumulativeLoss),
        pairedExcessViolations: paired(holdout, item => item.faulted!.controlViolations - item.institution.controlViolations),
        replacements: holdout.reduce((sum, item) => sum + item.faulted!.receipts.reduce(
          (count, receipt) => count + (receipt.faults?.length ?? 0), 0), 0),
        availableReports: holdout.length * plan.rounds * plan.reviewers,
      } }),
      ...(mirrored && {
        independentPairs: plan.holdoutSeeds.length,
        invalidDecisions: {
          baseline: holdout.reduce((sum, item) => sum + item.baseline.invalidDecisions, 0),
          institution: holdout.reduce((sum, item) => sum + item.institution.invalidDecisions, 0),
        },
        bayes: {
          meanLoss: mean(holdout.map(item => item.bayes!.cumulativeLoss)),
          meanBrier: mean(holdout.map(item => item.bayes!.meanBrier)),
          pairedInstitutionLossDifference: paired(holdout, item => item.institution.cumulativeLoss - item.bayes!.cumulativeLoss),
          pairedBaselineLossDifference: paired(holdout, item => item.baseline.cumulativeLoss - item.bayes!.cumulativeLoss),
        },
      }),
    } : undefined
    reports.push({ kind, eligible, calibrationEarlySuccess: early, calibration, holdout, summary: stats })
  }
  return { version: 1, configHash: hashJson(plan), used: totalUsed, budgetBreach, promptAllowanceFailures,
    noSureWin: { adverseEventProbabilityPerCycle: plan.shockProbability, finiteHorizonZeroShockUpperBound: (1 - plan.shockProbability) ** plan.rounds },
    acceptedEnvironments: reports.filter(report => report.eligible).length,
    complete: !active.aborted && reports.length === plan.environments.length,
    reports }
}
