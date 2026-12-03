import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + Array.from(value, canonicalJson).join(',') + ']'
  if (typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    const entries = Object.entries(value).filter(([, field]) => field !== undefined)
    entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    return '{' + entries.map(([key, field]) => JSON.stringify(key) + ':' + canonicalJson(field)).join(',') + '}'
  }
  throw new TypeError('Cannot hash a value outside the supported JSON types.')
}

export function contentHash(value: Uint8Array | string): string {
  return bytesToHex(sha256(value))
}

export function hashJson(value: unknown): string {
  return contentHash(canonicalJson(value))
}
