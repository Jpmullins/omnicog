import { z } from 'zod'
import { contentHash, hashJson } from '../kernel/canonical.js'
import type { EvidenceReceipt } from '../kernel/events.js'
import { identifier } from '../kernel/spec.js'
import type { ArtifactPin } from '../kernel/spec.js'

export const wptBrowsers = ['chrome', 'firefox', 'safari'] as const
export const wptPath = z.string().max(450).regex(/^\/css\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+\.(?:html?|xhtml|svg)$/)
const count = z.number().int().nonnegative().max(1_000_000)
export const wptResult = z.strictObject({ s: z.enum(['O', 'P', 'F', 'S', 'E', 'N', 'C', 'T', 'PF']), c: z.tuple([count, count]) })
  .refine(row => row.c[0] <= row.c[1], 'Passed subtests cannot exceed total subtests.')
export const wptCase = z.strictObject({ path: wptPath, browsers: z.partialRecord(z.enum(wptBrowsers), wptResult) })
export const wptCheck = z.strictObject({ id: identifier, kind: z.literal('wpt-cross-browser'), path: wptPath })

export function wptNonpassing(result: z.infer<typeof wptResult> | undefined) {
  if (!result) return undefined
  if (result.s === 'O' || result.s === 'P') return result.c[1] - result.c[0]
  if (result.s === 'F' || result.s === 'E' || result.s === 'C' || result.s === 'T') return 1
}

export function wptVerdict(input: z.infer<typeof wptCase>) {
  let passed = 0
  let nonpassing = 0
  for (const browser of wptBrowsers) {
    const count = wptNonpassing(input.browsers[browser])
    if (count === 0) passed++
    else if (count !== undefined) nonpassing++
  }
  return { passed, nonpassing, unavailable: wptBrowsers.length - passed - nonpassing,
    finding: nonpassing ? 'contradicts' as const : passed === wptBrowsers.length ? 'supports' as const : 'inconclusive' as const }
}

export function checkWptCase(artifact: ArtifactPin, text: string, check: z.infer<typeof wptCheck>): EvidenceReceipt {
  if (contentHash(text) !== artifact.sha256) throw new Error('The WPT case does not match the pinned artifact.')
  const input = wptCase.parse(JSON.parse(text))
  if (input.path !== check.path) throw new Error('The WPT case does not match the checked test path.')
  const counts = wptVerdict(input)
  return { id: check.id, kind: 'test', artifactHash: artifact.sha256, finding: counts.finding,
    sourceHash: hashJson({ check, counts, artifact: artifact.sha256, implementation: 'wpt-cross-browser/1' }),
    summary: `Of the three required browser results, ${counts.passed} passed, ${counts.nonpassing} did not pass, and ${counts.unavailable} are unavailable.` }
}

export function wptObjective(path: string) {
  return `Decide whether the published Web Platform Tests result for ${path} passed on Chrome, Firefox, and Safari. `
    + 'O and P pass when the reported passed and total subtest counts are equal, and contradict the claim when they differ. F, E, C, and T also contradict it. '
    + 'A missing, skipped, not-run or unmet-precondition browser result is inconclusive unless another browser already contradicts the claim.'
}
