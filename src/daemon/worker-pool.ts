import { randomUUID } from 'node:crypto'
import { AGENT_CARD_PATH, Role, TaskState } from '@a2a-js/sdk'
import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from '@a2a-js/sdk/client'
import type { Client } from '@a2a-js/sdk/client'
import { sha256Hex } from '../kernel/spec.js'
import { inferenceReceiptSchema } from '../kernel/types.js'
import type { InferenceReceipt } from '../kernel/types.js'
import { computeInferenceCostUsd, estimateActiveFlops, inferModelFamily } from '../runtime/pricing.js'
import type { ExecutorReceipt, WorkerConfig, WorkerProfile, WorkerStatus } from '../shared/workers.js'
import { workerAddress, workerExtension, workerInfoSchema, workerSkill } from '../shared/workers.js'
import { textFrom, textPart } from './a2a-worker.js'
import type { Store } from './store.js'

type ReadyWorker = { profile: WorkerProfile; client: Client; active: number; lastAssigned: number; error?: string }
export type WorkerLease = {
  receipt: ExecutorReceipt
  generate: (
    prompt: string,
    signal: AbortSignal,
    onReceipt: (id: string) => void,
    onInferenceReceipt?: (receipt: InferenceReceipt) => void,
  ) => Promise<string>
  release: () => void
}

export class WorkerPool {
  private readonly ready = new Map<string, ReadyWorker>()
  private readonly connecting = new Set<string>()
  private assignments = 0

  constructor(private readonly store: Store) {}

  snapshot(): WorkerStatus[] {
    return this.store.listWorkers().map(profile => {
      const state = this.ready.get(profile.id)
      return { ...profile, online: Boolean(state && !state.error), active: state?.active ?? 0, error: state?.error }
    })
  }

  async connect(config: WorkerConfig, token: string, forwardedUrl?: string): Promise<WorkerProfile> {
    if (!/^[\x21-\x7e]{24,256}$/.test(token)) throw new Error('Enter the worker pairing token.')
    const original = workerAddress(config.baseUrl)
    const address = workerAddress(forwardedUrl ?? original.href)
    if (config.ssh && (!forwardedUrl || address.hostname !== '127.0.0.1')) throw new Error('Connect the worker through its SSH tunnel.')
    if (this.connecting.has(config.id) || this.ready.get(config.id)?.active) throw new Error('Wait for this worker to finish its current connection or tasks.')
    this.connecting.add(config.id)
    const useUrl = address.href.replace(/\/+$/, '')
    const workerFetch: typeof fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== address.origin) throw new Error('The worker advertised an interface on a different origin.')
      const headers = new Headers(init?.headers)
      headers.set('authorization', 'Bearer ' + token)
      return fetch(input, { ...init, headers, redirect: 'error', signal: init?.signal ?? AbortSignal.timeout(20_000) })
    }
    try {
      const resolver = new DefaultAgentCardResolver({ fetchImpl: workerFetch })
      const card = await resolver.resolve(useUrl + '/' + AGENT_CARD_PATH, '').catch(cause => {
        if (cause instanceof Error && cause.name === 'TimeoutError') throw new Error('Timed out reading the worker’s A2A agent card.')
        throw cause
      })
      if (!card.capabilities?.streaming || !card.skills.some(skill => skill.id === workerSkill)) throw new Error('Choose an A2A worker that advertises the Omnicog inference skill and streaming.')
      const reported = workerInfoSchema.safeParse(card.capabilities.extensions.find(extension => extension.uri === workerExtension)?.params)
      if (!reported.success) throw new Error('The worker did not advertise an executor identity, model, and slot count.')
      if ([...this.ready.values()].some(worker => worker.profile.id !== config.id && worker.profile.instanceId === reported.data.instanceId)) throw new Error('This executor is already paired.')
      const rpc = card.supportedInterfaces.find(spec => spec.protocolBinding.toUpperCase() === 'JSONRPC' && /^1\.\d+$/.test(spec.protocolVersion))
      if (!rpc) throw new Error('The worker does not expose an A2A 1.x JSON-RPC interface.')
      const rpcUrl = new URL(rpc.url)
      if (rpcUrl.search || rpcUrl.hash || rpcUrl.username || rpcUrl.password) throw new Error('The worker advertised an invalid RPC endpoint.')
      // Preserve the agent card's RPC path but bind all traffic to the authorized
      // endpoint. This also works when an SSH tunnel changes the worker's origin.
      address.pathname = rpcUrl.pathname
      const client = await new ClientFactory({ transports: [new JsonRpcTransportFactory({ fetchImpl: workerFetch })] }).createFromAgentCard({
        ...card, supportedInterfaces: [{ ...rpc, url: address.href }],
      })
      const profile = { ...config, ...reported.data, name: card.name.trim().slice(0, 100) || 'Omnicog worker' }
      this.ready.set(config.id, { profile, client, active: 0, lastAssigned: 0 })
      this.store.saveWorker(profile)
      return profile
    } finally { this.connecting.delete(config.id) }
  }

  remove(id: string) {
    if (this.connecting.has(id) || this.ready.get(id)?.active) throw new Error('Pause or finish the tasks using this worker before removing it.')
    this.ready.delete(id)
    this.store.deleteWorker(id)
  }

  disconnected(id: string) {
    const worker = this.ready.get(id)
    if (worker) worker.error = 'The SSH tunnel closed.'
    this.store.onChange?.()
  }

  requireOnline(ids: string[]) {
    if (ids.some(id => !this.hasOnline([id]))) throw new Error('Reconnect the selected remote workers to continue.')
  }

  hasOnline(ids: string[]) {
    return ids.some(id => {
      const worker = this.ready.get(id)
      return worker && !worker.error
    })
  }

  take(ids: string[]): WorkerLease | undefined {
    const ready = ids.flatMap(id => {
      const worker = this.ready.get(id)
      return worker && !worker.error && worker.active < worker.profile.slots ? [worker] : []
    }).sort((left, right) => left.active / left.profile.slots - right.active / right.profile.slots || left.active - right.active || left.lastAssigned - right.lastAssigned)
    const chosen = ready[0]
    if (!chosen) return
    chosen.active += 1
    chosen.lastAssigned = ++this.assignments
    const { id, name, model, instanceId } = chosen.profile
    let held = true
    return {
      receipt: { id, name, model, instanceId },
      generate: (prompt, signal, onReceipt, onInferenceReceipt) => this.dispatch(chosen, prompt, signal, onReceipt, onInferenceReceipt),
      release: () => {
        if (!held) return
        held = false
        chosen.active -= 1
        this.store.onChange?.()
      },
    }
  }

  async cancelReceipt(receipt: ExecutorReceipt) {
    const worker = this.ready.get(receipt.id)
    if (worker?.profile.instanceId !== receipt.instanceId || !receipt.remoteTaskId) return
    await worker.client.cancelTask({ id: receipt.remoteTaskId, tenant: '', metadata: undefined }, { signal: AbortSignal.timeout(2000) }).catch(() => undefined)
  }

  private async dispatch(
    worker: ReadyWorker,
    prompt: string,
    abort: AbortSignal,
    onReceipt: (id: string) => void,
    onInferenceReceipt?: (receipt: InferenceReceipt) => void,
  ): Promise<string> {
    const signal = AbortSignal.any([abort, AbortSignal.timeout(130_000)])
    const artifacts = new Map<string, string>()
    let remoteId = ''
    let terminal = false
    const expectedPromptHash = sha256Hex('\n---\n' + prompt)
    const seenReceiptIds = new Set<string>()
    const captureMetaReceipt = (metadata: Record<string, unknown> | undefined) => {
      if (!onInferenceReceipt || !metadata || !('inferenceReceipt' in metadata)) return
      const parsed = inferenceReceiptSchema.safeParse(metadata.inferenceReceipt)
      if (!parsed.success) return
      const raw = parsed.data
      if (seenReceiptIds.has(raw.requestId)) return
      seenReceiptIds.add(raw.requestId)

      // Never blindly trust remote self-reported cost, model family, or spoofed prompt hash:
      // bind to the paired WorkerProfile.model and recompute USD/FLOPs locally.
      const trustedModel = raw.modelSnapshot.startsWith(worker.profile.model) ? raw.modelSnapshot : worker.profile.model
      const trustedFamily = inferModelFamily('compatible', trustedModel)
      const totalTokens = raw.inputTokens + raw.outputTokens + raw.reasoningTokens
      const verified: InferenceReceipt = {
        ...raw,
        agentId: worker.profile.instanceId,
        modelFamily: trustedFamily,
        modelSnapshot: trustedModel,
        promptHash: raw.promptHash === expectedPromptHash ? raw.promptHash : expectedPromptHash,
        costUsd: computeInferenceCostUsd({
          model: trustedModel,
          inputTokens: raw.inputTokens,
          outputTokens: raw.outputTokens,
          reasoningTokens: raw.reasoningTokens,
          cachedTokens: raw.cachedTokens,
        }),
        estimatedFlops: estimateActiveFlops(trustedModel, totalTokens),
      }
      onInferenceReceipt(verified)
    }
    try {
      for await (const event of worker.client.sendMessageStream({
        tenant: '', configuration: undefined, metadata: undefined,
        message: { role: Role.ROLE_USER, messageId: randomUUID(), parts: [textPart(prompt)], contextId: '', taskId: '', metadata: undefined, extensions: [], referenceTaskIds: [] },
      }, { signal })) {
        const payload = event.payload
        if (!payload) continue
        if (payload.$case === 'message') {
          terminal = true
          const answer = textFrom(payload.value.parts)
          if (answer) return answer
          throw new Error('The remote worker returned no report.')
        }
        if (payload.$case === 'task') {
          remoteId = payload.value.id
          onReceipt(remoteId)
          for (const artifact of payload.value.artifacts) {
            artifacts.set(artifact.artifactId, textFrom(artifact.parts))
            captureMetaReceipt(artifact.metadata as Record<string, unknown> | undefined)
          }
        }
        if (payload.$case === 'artifactUpdate') {
          const artifact = payload.value.artifact
          if (artifact) {
            artifacts.set(artifact.artifactId, (payload.value.append ? artifacts.get(artifact.artifactId) ?? '' : '') + textFrom(artifact.parts))
            captureMetaReceipt(artifact.metadata as Record<string, unknown> | undefined)
          }
        }
        if (payload.$case === 'task' || payload.$case === 'statusUpdate') {
          const status = payload.value.status
          if (status?.state === TaskState.TASK_STATE_COMPLETED) {
            terminal = true
            const answer = [...artifacts.values()].join('\n') || (status.message && textFrom(status.message.parts))
            if (answer) return answer
            throw new Error('The remote worker completed without a report.')
          }
          if (status && [TaskState.TASK_STATE_FAILED, TaskState.TASK_STATE_REJECTED, TaskState.TASK_STATE_CANCELED].includes(status.state)) {
            terminal = true
            throw new Error((status.message && textFrom(status.message.parts)) || 'The remote worker did not complete the task.')
          }
        }
      }
      throw new Error('The remote worker closed its stream before completing the task.')
    } catch (cause) {
      if (!terminal && !abort.aborted) {
        worker.error = 'The worker connection was interrupted. Reconnect before retrying.'
        this.store.onChange?.()
      }
      throw cause
    } finally {
      if (!terminal && remoteId) await worker.client.cancelTask({ id: remoteId, tenant: '', metadata: undefined }, { signal: AbortSignal.timeout(2500) }).catch(() => undefined)
    }
  }
}
