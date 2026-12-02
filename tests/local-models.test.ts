import assert from 'node:assert/strict'
import { test } from 'node:test'
import { discoveredProviders } from '../src/shared/local-models.js'

test('Draft model choices deduplicate endpoint catalogs and keep auto-configuration on loopback', () => {
  const providers = discoveredProviders([
    { name: 'vLLM', baseUrl: 'http://127.0.0.1:18005/v1', server: 'vllm', models: ['qwen3.8-27b', 'qwen3.8-27b', '', ' '.repeat(4)] },
    { name: 'Ollama', baseUrl: 'http://[::1]:11434/v1', models: ['qwen3.8-27b'] },
    { name: 'Remote API', baseUrl: 'https://example.com/v1', models: ['paid-model'] },
    { name: 'URL with credentials', baseUrl: 'http://user:pass@127.0.0.1:1234/v1', models: ['private-model'] },
  ])

  assert.deepEqual(providers.map(({ name, kind, model, thinking }) => ({ name, kind, model, thinking })), [
    { name: 'vLLM', kind: 'compatible', model: 'qwen3.8-27b', thinking: 'disabled' },
    { name: 'Ollama', kind: 'compatible', model: 'qwen3.8-27b', thinking: undefined },
  ])
  assert.notEqual(providers[0].id, providers[1].id)
})
