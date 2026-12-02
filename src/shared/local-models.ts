import type { Discovery, Provider } from './protocol.js'
import { providerSchema } from './protocol.js'

export function defaultLocalThinking(endpoint: Discovery | undefined, baseUrl: string, model: string) {
  return endpoint?.server === 'vllm' && endpoint.baseUrl === baseUrl && /(?:^|[/_-])qwen3[.\d-]/i.test(model)
    ? 'disabled' : 'default'
}

export function discoveredProviders(endpoints: Discovery[]): Provider[] {
  const candidates = new Map<string, Provider>()
  for (const endpoint of endpoints) {
    if (!URL.canParse(endpoint.baseUrl)) continue
    const url = new URL(endpoint.baseUrl)
    if (!['127.0.0.1', '[::1]'].includes(url.hostname) || !['http:', 'https:'].includes(url.protocol)
      || url.username || url.password || url.search || url.hash) continue
    for (const model of endpoint.models) {
      const candidate = providerSchema.safeParse({
        id: crypto.randomUUID(), kind: 'compatible', name: endpoint.name, baseUrl: endpoint.baseUrl, model,
        thinking: defaultLocalThinking(endpoint, endpoint.baseUrl, model.trim()) === 'disabled' ? 'disabled' : undefined,
      })
      if (!candidate.success) continue
      const key = JSON.stringify([candidate.data.baseUrl, candidate.data.model])
      if (!candidates.has(key)) candidates.set(key, candidate.data)
    }
  }
  return [...candidates.values()]
}
