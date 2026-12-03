import { createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, sign, timingSafeEqual, verify } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { canonicalJson } from './spec.js'
import type { OrganizationCertificate } from './types.js'

// RFC 8410 ASN.1 DER prefix for a 32-byte raw Ed25519 private key in PKCS#8 format.
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
const PKCS8_PRIVATE_PEM_PATTERN = /^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----$/
const SPKI_PUBLIC_PEM_PATTERN = /^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----$/
const FORBIDDEN_SEED_PREFIX = /^(?:-----BEGIN\s|ed25519:|ssh-ed25519\b|ssh-rsa\b|ecdsa-sha2-)/i

export type Ed25519KeyPairPem = {
  privateKeyPem: string
  publicKeyPem: string
  keyId: string
}

export function publicKeyFingerprint(publicKey: KeyObject | string): string {
  if (typeof publicKey === 'string' && !SPKI_PUBLIC_PEM_PATTERN.test(publicKey.trim())) {
    throw new Error('Expected an SPKI Ed25519 public key PEM block.')
  }
  const keyObj = typeof publicKey === 'string' ? createPublicKey(publicKey.trim()) : publicKey
  if (keyObj.type !== 'public' || keyObj.asymmetricKeyType !== 'ed25519') {
    throw new Error('Organization certificates require an Ed25519 public key.')
  }
  const spkiDer = keyObj.export({ format: 'der', type: 'spki' })
  return 'ed25519:' + createHash('sha256').update(spkiDer).digest('hex').slice(0, 32)
}

export function generateEd25519KeyPair(): Ed25519KeyPairPem {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const privateKeyPem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString()
  return {
    privateKeyPem,
    publicKeyPem,
    keyId: publicKeyFingerprint(publicKey),
  }
}

/**
 * Deterministically derives an RFC 8032 Ed25519 keypair from a non-empty seed string
 * (ideal for deterministic unit tests and pure replay while using real Ed25519 cryptography).
 * Rejects PEM/SSH/fingerprint inputs to prevent accidental key-confusion vulnerabilities.
 */
export function deriveEd25519KeyPairFromSeed(seed: string): Ed25519KeyPairPem {
  if (!seed || seed.trim().length === 0) {
    throw new Error('Explicit non-empty signingSecret (Ed25519 key or seed) is required.')
  }
  if (FORBIDDEN_SEED_PREFIX.test(seed.trim()) || seed.includes('-----BEGIN ')) {
    throw new Error('Public keys, PEM blocks, and key fingerprints cannot be used as signing seeds.')
  }
  const seedBytes = createHash('sha256').update('cie-ed25519-v1:' + seed, 'utf8').digest()
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seedBytes]),
    format: 'der',
    type: 'pkcs8',
  })
  const publicKey = createPublicKey(privateKey)
  return {
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKeyPem: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    keyId: publicKeyFingerprint(publicKey),
  }
}

export function resolveEd25519PrivateKey(keyOrSeed: string): {
  privateKey: KeyObject
  publicKeyPem: string
  keyId: string
} {
  if (!keyOrSeed || keyOrSeed.trim().length === 0) {
    throw new Error('Explicit non-empty signingSecret (Ed25519 key or seed) is required for institutional certificate signing.')
  }
  const trimmed = keyOrSeed.trim()
  let privateKey: KeyObject
  if (trimmed.includes('-----BEGIN ')) {
    if (!PKCS8_PRIVATE_PEM_PATTERN.test(trimmed)) {
      throw new Error('Only unencrypted PKCS#8 Ed25519 PRIVATE KEY PEM blocks are accepted for signing.')
    }
    privateKey = createPrivateKey(trimmed)
  } else {
    if (FORBIDDEN_SEED_PREFIX.test(trimmed)) {
      throw new Error('Public key fingerprints or SSH keys cannot be used as signing seeds.')
    }
    privateKey = createPrivateKey({
      key: Buffer.concat([ED25519_PKCS8_PREFIX, createHash('sha256').update('cie-ed25519-v1:' + keyOrSeed, 'utf8').digest()]),
      format: 'der',
      type: 'pkcs8',
    })
  }
  if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Provided private key must be Ed25519.')
  }
  const publicKey = createPublicKey(privateKey)
  return {
    privateKey,
    publicKeyPem: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    keyId: publicKeyFingerprint(publicKey),
  }
}

export function signCertificatePayload(
  payload: Omit<OrganizationCertificate, 'signature'>,
  signingKeyOrSeed: string,
): string {
  const { privateKey } = resolveEd25519PrivateKey(signingKeyOrSeed)
  return sign(null, Buffer.from(canonicalJson(payload), 'utf8'), privateKey).toString('base64url')
}

export function verifyCertificateWithPublicKey(
  cert: OrganizationCertificate,
  publicKeyPem: string,
): boolean {
  try {
    const trimmedPem = publicKeyPem.trim()
    if (!SPKI_PUBLIC_PEM_PATTERN.test(trimmedPem)) return false
    if (cert.signatureAlgorithm && cert.signatureAlgorithm !== 'ed25519') return false
    const pubKey = createPublicKey(trimmedPem)
    if (pubKey.type !== 'public' || pubKey.asymmetricKeyType !== 'ed25519') return false
    const expectedKeyId = publicKeyFingerprint(pubKey)
    if (cert.signingKeyId !== expectedKeyId) return false
    if (cert.issuerPublicKeyPem !== undefined && publicKeyFingerprint(cert.issuerPublicKeyPem) !== expectedKeyId) {
      return false
    }
    const { signature, ...rest } = cert
    const sigBuf = Buffer.from(signature, 'base64url')
    if (sigBuf.length !== 64 || sigBuf.toString('base64url') !== signature) return false
    return verify(null, Buffer.from(canonicalJson(rest), 'utf8'), pubKey, sigBuf)
  } catch {
    return false
  }
}

/**
 * Verifies an OrganizationCertificate using either:
 * - an Ed25519 public key PEM (`-----BEGIN PUBLIC KEY-----`),
 * - an Ed25519 private key PEM (`-----BEGIN PRIVATE KEY-----`),
 * - a deterministic test seed string (deriving the corresponding Ed25519 public key), or
 * - legacy HMAC-SHA256 verification ONLY when explicitly requested (`allowLegacyHmac: true`)
 *   and `cert.signingKeyId === 'cie-kernel-hmac-v1'` with a non-PEM/non-public shared secret.
 */
export function verifyCertificateSignature(
  cert: OrganizationCertificate,
  keyOrSeedOrPublicPem: string,
  options: { allowLegacyHmac?: boolean } = {},
): boolean {
  if (!keyOrSeedOrPublicPem || keyOrSeedOrPublicPem.trim().length === 0) return false
  const trimmed = keyOrSeedOrPublicPem.trim()

  const isLegacyHmac = cert.signingKeyId === 'cie-kernel-hmac-v1' &&
    (cert.signatureAlgorithm === 'hmac-sha256' || (!cert.signatureAlgorithm && /^[0-9a-f]{64}$/i.test(cert.signature)))
  if (isLegacyHmac) {
    if (!options.allowLegacyHmac) return false
    if (trimmed.includes('-----BEGIN ') || FORBIDDEN_SEED_PREFIX.test(trimmed)) return false
    const { signature, ...rest } = cert
    if (!/^[0-9a-f]{64}$/i.test(signature)) return false
    const expected = createHmac('sha256', keyOrSeedOrPublicPem).update(canonicalJson(rest), 'utf8').digest('hex')
    const expectedBuf = Buffer.from(expected, 'hex')
    const actualBuf = Buffer.from(signature, 'hex')
    return expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf)
  }

  if (SPKI_PUBLIC_PEM_PATTERN.test(trimmed)) {
    return verifyCertificateWithPublicKey(cert, trimmed)
  }
  try {
    const { publicKeyPem } = resolveEd25519PrivateKey(keyOrSeedOrPublicPem)
    return verifyCertificateWithPublicKey(cert, publicKeyPem)
  } catch {
    return false
  }
}
