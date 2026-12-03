import { z } from 'zod'
import { contentHash, hashJson } from '../kernel/canonical.js'
import type { EvidenceReceipt } from '../kernel/events.js'
import { identifier } from '../kernel/spec.js'
import type { ArtifactPin } from '../kernel/spec.js'
import { readDataset } from '../shared/dataset.js'
import { junitCheck, readJUnit, readSarif, sarifCheck } from './org-report-checks.js'

const wholeNumber = z.string().max(40).regex(/^-?(0|[1-9][0-9]*)$/)
export const csvTotalCheck = z.strictObject({
  id: identifier,
  kind: z.literal('csv-integer-total'),
  column: z.string().trim().min(1).max(120),
  expected: wholeNumber,
})
export const organizationCheck = z.discriminatedUnion('kind', [csvTotalCheck, junitCheck, sarifCheck])

export function checkInput(artifact: ArtifactPin, text: string, checks: z.infer<typeof organizationCheck>[]): EvidenceReceipt[] {
  if (!checks.length) return []
  if (contentHash(text) !== artifact.sha256) throw new Error('The file does not match the pinned artifact digest.')
  let csv: ReturnType<typeof readDataset> | undefined
  let junit: ReturnType<typeof readJUnit> | undefined
  let sarif: ReturnType<typeof readSarif> | undefined
  return checks.map(check => {
    if (check.kind === 'junit-tests') {
      const counts = junit ??= readJUnit(text)
      return { id: check.id, kind: 'test', artifactHash: artifact.sha256,
        sourceHash: hashJson({ check, counts, artifact: artifact.sha256, implementation: 'junit-tests/1' }),
        finding: counts.failed > check.maximumFailed ? 'contradicts' : counts.executed < check.minimumExecuted ? 'inconclusive' : 'supports',
        summary: 'Counted ' + counts.executed + ' executed tests, ' + counts.failed + ' failures, and ' + counts.skipped + ' skipped tests.',
      }
    }
    if (check.kind === 'sarif-findings') {
      const counts = sarif ??= readSarif(text)
      return { id: check.id, kind: 'computation', artifactHash: artifact.sha256,
        sourceHash: hashJson({ check, counts, artifact: artifact.sha256, implementation: 'sarif-findings/1' }),
        finding: counts.failedInvocations ? 'inconclusive'
          : counts.errors > check.maximumErrors || counts.warnings > check.maximumWarnings ? 'contradicts' : 'supports',
        summary: 'Counted ' + counts.errors + ' errors and ' + counts.warnings + ' warnings in ' + counts.runs + ' tool runs with '
          + counts.failedInvocations + ' failed invocations.',
      }
    }
    const dataset = csv ??= readDataset({ name: 'Organization input', text })
    const column = dataset.columns.indexOf(check.column)
    if (column < 0) throw new Error('The verification column is missing from the artifact.')
    const total = dataset.rows.reduce((sum, row) => {
      const value = wholeNumber.safeParse(row[column].trim())
      if (!value.success) throw new Error('The verification column contains a value outside the integer format.')
      return sum + BigInt(value.data)
    }, 0n).toString()
    const matches = BigInt(total) === BigInt(check.expected)
    return { id: check.id, kind: 'computation', artifactHash: artifact.sha256,
      sourceHash: hashJson({ check, total, artifact: artifact.sha256, implementation: 'csv-integer-total/1' }),
      finding: matches ? 'supports' : 'contradicts',
      summary: 'Recomputed the total for column ' + check.column + ' across ' + dataset.rows.length + ' rows. Expected '
        + check.expected + ' and obtained ' + total + '.',
    }
  })
}
