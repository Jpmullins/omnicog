import { z } from 'zod'
import { binomialUpper } from '../bench/statistics.js'
import { hashJson } from '../kernel/canonical.js'
import { digest, identifier, orgSpecSchema, usageKeys, usageSchema } from '../kernel/spec.js'

const risk = z.number().min(0).max(1)
const total = z.number().int().min(1).max(100_000)
const cohort = z.strictObject({ count: total, errors: z.number().int().nonnegative() })
  .refine(samples => samples.errors <= samples.count)
export const orgCompilationSchema = z.strictObject({
  version: z.literal(1),
  workload: identifier,
  evidenceProfile: digest,
  availableRoutes: z.array(identifier).min(1).max(1024),
  budget: usageSchema,
  maxP95LatencyMs: z.number().int().positive(),
  maxFalseApproval: risk,
  maxFalseRejection: risk,
  candidates: z.array(z.strictObject({
    spec: orgSpecSchema,
    calibration: z.strictObject({
      specHash: digest,
      workload: identifier,
      evidenceProfile: digest,
      datasetHash: digest,
      clean: cohort,
      flawed: cohort,
      p95LatencyMs: z.number().int().nonnegative(),
      meanCostMicros: z.number().nonnegative().max(100_000_000_000),
    }).optional(),
  })).min(1).max(256),
})
type Compilation = z.infer<typeof orgCompilationSchema>

export function compileOrganization(plan: Compilation) {
  const routes = new Set(plan.availableRoutes)
  const ranked = plan.candidates.map(({ spec, calibration }) => {
    const specHash = hashJson(spec)
    const reasons: string[] = []
    if (usageKeys.some(key => spec.budget[key] > plan.budget[key])) reasons.push('budget')
    if (spec.roles.some(role => !routes.has(role.route))) reasons.push('unavailable-route')
    if (!calibration || calibration.specHash !== specHash || calibration.workload !== plan.workload
      || calibration.evidenceProfile !== plan.evidenceProfile) {
      return { id: spec.id, specHash, reasons: [...reasons, 'calibration'] }
    }
    const falseApprovalUpper95 = binomialUpper(calibration.flawed.errors, calibration.flawed.count)
    const falseRejectionUpper95 = binomialUpper(calibration.clean.errors, calibration.clean.count)
    if (falseApprovalUpper95 > plan.maxFalseApproval) reasons.push('false-approval')
    if (falseRejectionUpper95 > plan.maxFalseRejection) reasons.push('false-rejection')
    if (calibration.p95LatencyMs > plan.maxP95LatencyMs) reasons.push('latency')
    return { id: spec.id, specHash, reasons, datasetHash: calibration.datasetHash,
      falseApprovalUpper95, falseRejectionUpper95, meanCostMicros: calibration.meanCostMicros, p95LatencyMs: calibration.p95LatencyMs }
  })
  const candidates = ranked.flatMap((candidate, index) => candidate.reasons.length ? []
    : [{ candidate, spec: plan.candidates[index].spec }])
  candidates.sort((a, b) => a.candidate.meanCostMicros! - b.candidate.meanCostMicros!
    || a.candidate.p95LatencyMs! - b.candidate.p95LatencyMs!
    || a.candidate.falseApprovalUpper95! - b.candidate.falseApprovalUpper95!
    || (a.candidate.specHash < b.candidate.specHash ? -1 : a.candidate.specHash > b.candidate.specHash ? 1 : 0))
  const selection = candidates[0]
  return { version: 1 as const, planHash: hashJson(plan), assessed: ranked,
    result: selection ? 'selected' as const : 'no-qualified-candidate' as const,
    selection: selection && { spec: selection.spec, specHash: selection.candidate.specHash } }
}
