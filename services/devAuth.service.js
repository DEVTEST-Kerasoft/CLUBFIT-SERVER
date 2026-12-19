import mongoose from 'mongoose'
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import DevSession from '../models/DevSession.js'
import { parseUserAgent } from '../utils/deviceInfo.js'
import { hashToken, cleanDeviceId } from '../utils/sessionTokens.js'

/**
 * The developer login: one fixed email + password kept only in server/.env (DEV_LOGIN_EMAIL,
 * DEV_LOGIN_PASSWORD_HASH or DEV_LOGIN_PASSWORD), never in the Users collection. Logging in with
 * them gets full owner-level access on the admin dashboard (see routes/auth.routes.js "/login"
 * and middleware/auth.js `protect`), but on a session of its own (DevSession, not StaffSession)
 * and an audit trail flagged `isDeveloper: true` — both kept out of anything the gym owner sees
 * (routes/security.routes.js, routes/audit.routes.js). The developer views their own sessions and
 * activity through routes/dev.routes.js instead.
 */

// Hash-then-compare (fixed-length digests) rather than a direct string/length comparison, so a
// wrong-length guess can't be told apart from a right-length one by timing. Same idiom as
// utils/devPasskey.js's enrollSecretMatches.
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest()
const constantTimeEquals = (a, b) => crypto.timingSafeEqual(sha256(a), sha256(b))

/** Has a developer login been configured at all? */
export function devLoginConfigured(env = process.env) {
  return !!(env.DEV_LOGIN_EMAIL && (env.DEV_LOGIN_PASSWORD_HASH || env.DEV_LOGIN_PASSWORD))
}

/** Does `email`/`password` match the developer credentials in .env? Never throws. */
export async function verifyDevCredentials(email, password, env = process.env) {
  try {
    if (!devLoginConfigured(env) || !email || !password) return false
    if (!constantTimeEquals(String(email).trim().toLowerCase(), String(env.DEV_LOGIN_EMAIL).trim().toLowerCase())) return false

    if (env.DEV_LOGIN_PASSWORD_HASH) return await bcrypt.compare(String(password), env.DEV_LOGIN_PASSWORD_HASH)
    return constantTimeEquals(password, env.DEV_LOGIN_PASSWORD)
  } catch {
    return false
  }
}

export const signDevAccess  = (sid) => jwt.sign({ dev: true, sid }, process.env.JWT_SECRET, { expiresIn: process.env.DEV_JWT_EXPIRES_IN || process.env.JWT_EXPIRES_IN || '7d' })
export const signDevRefresh = (sid) => jwt.sign({ dev: true, sid }, process.env.JWT_REFRESH_SECRET, { expiresIn: process.env.DEV_JWT_REFRESH_EXPIRES_IN || process.env.JWT_REFRESH_EXPIRES_IN || '30d' })

const expiryOf = (refreshToken) => new Date(jwt.decode(refreshToken).exp * 1000)

/** Signs the developer in on this device: ends any older dev session on the same device, creates a new one. */
export async function startDevSession({ req, deviceId }) {
  const sid = new mongoose.Types.ObjectId()
  const accessToken  = signDevAccess(sid)
  const refreshToken = signDevRefresh(sid)
  const devId = cleanDeviceId(deviceId) || `s-${sid}`
  const info = parseUserAgent(req.get('user-agent'))

  await DevSession.updateMany(
    { deviceId: devId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'replaced' } }
  )
  await DevSession.create({
    _id: sid, deviceId: devId,
    deviceName: info.deviceName, browser: info.browser, os: info.os, deviceType: info.deviceType, label: info.label,
    ip: req.ip, refreshHash: hashToken(refreshToken), lastActiveAt: new Date(), expiresAt: expiryOf(refreshToken),
  })
  return { accessToken, refreshToken, sessionId: sid, deviceId: devId }
}

/** Issues a fresh token pair for an existing developer session (refresh-token rotation). */
export async function rotateDevSession(session, req) {
  const accessToken  = signDevAccess(session._id)
  const refreshToken = signDevRefresh(session._id)
  await DevSession.updateOne({ _id: session._id }, {
    $set: {
      prevRefreshHash: session.refreshHash, prevValidUntil: new Date(Date.now() + 60 * 1000),
      refreshHash: hashToken(refreshToken), expiresAt: expiryOf(refreshToken), lastActiveAt: new Date(), ip: req.ip,
    },
  })
  return { accessToken, refreshToken }
}

/** Ends live developer sessions matching `filter` (e.g. { _id }). Returns how many were ended. */
export async function revokeDevSessions(filter, reason) {
  const r = await DevSession.updateMany({ ...filter, revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason: reason } })
  return r.modifiedCount ?? 0
}
