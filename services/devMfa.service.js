import crypto from 'node:crypto'
import DevSecurity from '../models/DevSecurity.js'
import { verifyTotp } from '../utils/totp.js'

/** Developer authenticator (TOTP) for destructive actions: storage, lock-out after repeated wrong codes, code check. */

export const MAX_FAILED = 5
export const LOCK_MS = 15 * 60 * 1000

const keyFrom = (env = process.env) =>
  crypto.createHash('sha256').update(`clubfit-dev-mfa|${env.DEV_MFA_KEY || env.JWT_SECRET || ''}`).digest()

export function encryptSecret(plain, env = process.env) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', keyFrom(env), iv)
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()])
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.')
}

export function decryptSecret(blob, env = process.env) {
  const [iv, tag, enc] = String(blob).split('.').map((s) => Buffer.from(s, 'base64url'))
  const d = crypto.createDecipheriv('aes-256-gcm', keyFrom(env), iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8')
}

export async function isTotpConfigured() {
  const doc = await DevSecurity.findOne({ key: 'restore' }).select('+totpSecretEnc')
  return !!doc?.totpSecretEnc
}

/** Saves (or replaces) the authenticator secret and clears any lock-out. */
export async function saveTotpSecret(secretB32) {
  await DevSecurity.findOneAndUpdate(
    { key: 'restore' },
    { $set: { totpSecretEnc: encryptSecret(secretB32), totpEnabledAt: new Date(), lastStep: 0, failedAttempts: 0 }, $unset: { lockedUntil: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  )
}

/**
 * Checks a typed authenticator code. Resolves { ok } or { ok:false, locked?, minutes? }.
 * After MAX_FAILED wrong codes the check is locked for 15 minutes (even a right code is refused meanwhile).
 */
export async function checkTotpCode(code, now = Date.now()) {
  const doc = await DevSecurity.findOne({ key: 'restore' }).select('+totpSecretEnc')
  if (!doc?.totpSecretEnc) return { ok: false, notConfigured: true }
  if (doc.lockedUntil && doc.lockedUntil.getTime() > now) {
    return { ok: false, locked: true, minutes: Math.ceil((doc.lockedUntil.getTime() - now) / 60000) }
  }
  let secret
  try { secret = decryptSecret(doc.totpSecretEnc) } catch { return { ok: false, unreadable: true } } // key changed
  const r = verifyTotp(secret, code, { now, lastStep: doc.lastStep || 0 })
  if (r.ok) {
    await DevSecurity.updateOne({ _id: doc._id }, { $set: { lastStep: r.step, failedAttempts: 0 }, $unset: { lockedUntil: 1 } })
    return { ok: true }
  }
  const failed = (doc.failedAttempts || 0) + 1
  const $set = { failedAttempts: failed >= MAX_FAILED ? 0 : failed }
  if (failed >= MAX_FAILED) $set.lockedUntil = new Date(now + LOCK_MS)
  await DevSecurity.updateOne({ _id: doc._id }, { $set })
  return failed >= MAX_FAILED ? { ok: false, locked: true, minutes: Math.ceil(LOCK_MS / 60000) } : { ok: false, attemptsLeft: MAX_FAILED - failed }
}
