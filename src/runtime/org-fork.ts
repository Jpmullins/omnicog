import { hashJson } from '../kernel/canonical.js'
import { forkOriginSchema } from '../kernel/events.js'
import { makeRecord, replayJournal } from '../kernel/journal.js'
import type { JournalRecord } from '../kernel/journal.js'
import { digest, identifier, orgSpecSchema } from '../kernel/spec.js'
import type { OrgSpec } from '../kernel/spec.js'

export function createOrganizationFork(parent: readonly JournalRecord[], options: {
  parentHead: string
  child: string
  spec: OrgSpec
  configurationHash?: string
  rationale: string
}): JournalRecord[] {
  const head = digest.parse(options.parentHead)
  const index = parent.findIndex(record => record.hash === head)
  if (index < 0) throw new Error('The expected parent head is absent from the supplied archive.')
  const prefix = parent.slice(0, index + 1)
  const { state, head: cutoff } = replayJournal(prefix, head)
  if (cutoff.event.type !== 'phase.closed' || state.status !== 'running') throw new Error('Fork from a phase boundary before final adjudication.')
  const child = identifier.parse(options.child)
  if (child === cutoff.run) throw new Error('Choose a different child run ID.')
  const spec = orgSpecSchema.parse(options.spec)
  const frozenPhases = state.spec.phases.slice(0, state.phase)
  if (spec.id !== state.spec.id || hashJson(frozenPhases) !== hashJson(spec.phases.slice(0, state.phase))) {
    throw new Error('The organization and previously completed phases are fixed at the fork.')
  }
  const participated = new Set(frozenPhases.flatMap(phase => phase.participants))
  if (state.spec.roles.some(role => participated.has(role.id) && hashJson(role) !== hashJson(spec.roles.find(candidate => candidate.id === role.id) ?? null))) {
    throw new Error('A fork cannot change roles whose work it inherits.')
  }
  const forkedFrom = forkOriginSchema.parse({ run: cutoff.run, head: cutoff.hash, sequence: cutoff.sequence, rationale: options.rationale })
  let previous: string | null = null
  const records = prefix.map(record => {
    const event = record.event.type === 'run.opened'
      ? { ...record.event, spec, forkedFrom, configurationHash: options.configurationHash, compilation: undefined } : record.event
    const next = makeRecord({ version: 1, run: child, id: record.id, sequence: record.sequence, at: record.at, previous, event })
    previous = next.hash
    return next
  })
  const fork = replayJournal(records)
  if (fork.state.status !== 'running' || fork.state.phase !== state.phase || hashJson(fork.state.spent) !== hashJson(state.spent)) {
    throw new Error('The fork did not preserve the parent checkpoint.')
  }
  return records
}

export function verifyOrganizationFork(parent: readonly JournalRecord[], fork: readonly JournalRecord[], expectedHead: string) {
  const replay = replayJournal(fork, expectedHead)
  const origin = replay.state.forkedFrom
  if (!origin) throw new Error('This journal has no declared fork origin.')
  const expected = createOrganizationFork(parent, { parentHead: origin.head, child: replay.head.run, spec: replay.state.spec,
    configurationHash: replay.state.configurationHash, rationale: origin.rationale })
  if (expected.length !== origin.sequence || expected.some((record, index) => record.hash !== fork[index]?.hash)) {
    throw new Error('The inherited fork prefix differs from the pinned parent.')
  }
  return replay
}
