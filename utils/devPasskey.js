import crypto from 'node:crypto'
import { verifyAuthenticationResponse } from '@simplewebauthn/server'

/**
 * The "developer passkey" that guards destructive actions (restoring a database backup).
 *
 * Deliberately NOT stored in the database: a restore replaces the database, so a credential kept there could be
 * overwritten by the very backup it protects. It lives in server/.env instead (DEV_PASSKEY_ID,
 * DEV_PASSKEY_PUBLIC_KEY), set once by whoever runs the server, so only the developer can authorise a restore
 * — the gym owner's login alone is not enough.
 *
 * This module is plain logic with no database and no network (see scripts/testRestore.js).
 */

const b64urlToBytes = (s) => new Uint8Array(Buffer.from(String(s), 'base64url'))

/** { id, publicKey: Uint8Array, transports? } from the environment, or null when no passkey has been set up. */
export function devPasskeyConfig(env = process.env) {
  const id = String(env.DEV_PASSKEY_ID || '').trim()
  const key = String(env.DEV_PASSKEY_PUBLIC_KEY || '').trim()
  if (!id || !key) return null
  const transports = String(env.DEV_PASSKEY_TRANSPORTS || '').split(',').map((s) => s.trim()).filter(Boolean)
  return { id, publicKey: b64urlToBytes(key), transports: transports.length ? transports : undefined }
}

/** Is enrolment of a new developer passkey switched on (DEV_ENROLL_SECRET set)? */
export const enrollmentOpen = (env = process.env) => String(env.DEV_ENROLL_SECRET || '').length >= 16

/** Constant-time comparison of the typed enrolment secret with DEV_ENROLL_SECRET. */
export function enrollSecretMatches(given, env = process.env) {
  const expected = String(env.DEV_ENROLL_SECRET || '')
  if (expected.length < 16) return false
  const a = crypto.createHash('sha256').update(String(given ?? '')).digest()
  const b = crypto.createHash('sha256').update(expected).digest()
  return crypto.timingSafeEqual(a, b)
}

/** Small in-memory store of one-time values that expire (passkey challenges, restore tickets). */
export class ExpiringStore {
  constructor(ttlMs, now = () => Date.now()) { this.ttl = ttlMs; this.now = now; this.map = new Map() }
  _sweep() { const t = this.now(); for (const [k, v] of this.map) if (v.expires <= t) this.map.delete(k) }
  set(key, value) { this._sweep(); this.map.set(key, { value, expires: this.now() + this.ttl }) }
  /** The live value, or undefined. Does not remove it. */
  peek(key) { this._sweep(); return this.map.get(key)?.value }
  /** The live value, removed so it can be used only once; undefined if missing or expired. */
  take(key) { const v = this.peek(key); this.map.delete(key); return v }
  delete(key) { this.map.delete(key) }
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex')

/**
 * Is `response` (from navigator.credentials.get in the browser) a valid, user-verified assertion by the developer
 * passkey `cfg` for this one-time `expectedChallenge`? Never throws; resolves to true / false.
 */
export async function verifyDevAssertion({ response, expectedChallenge, origin, rpID, cfg }) {
  try {
    if (!cfg || !response || !expectedChallenge || response.id !== cfg.id) return false
    const v = await verifyAuthenticationResponse({
      response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      // The signature counter can't be kept in .env, so it stays 0: a replayed assertion is still refused because
      // every challenge is single-use. (Synced passkeys report a counter of 0 anyway.)
      credential: { id: cfg.id, publicKey: cfg.publicKey, counter: 0, transports: cfg.transports },
    })
    return v.verified === true
  } catch { return false }
}
