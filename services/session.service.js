import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import StaffSession from '../models/StaffSession.js'
import BlockedDevice from '../models/BlockedDevice.js'
import { parseUserAgent } from '../utils/deviceInfo.js'
import { hashToken, cleanDeviceId } from '../utils/sessionTokens.js'

/**
 * Staff login sessions: one per person per device. Tokens carry the session id (`sid`), so ending a
 * session (sign-out, owner action, block, password change) takes effect on the very next request.
 */

export const signAccess  = (id, sid) => jwt.sign({ id, sid }, process.env.JWT_SECRET,         { expiresIn: process.env.JWT_EXPIRES_IN  || '7d' })
export const signRefresh = (id, sid) => jwt.sign({ id, sid }, process.env.JWT_REFRESH_SECRET, { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d' })

const expiryOf = (refreshToken) => new Date(jwt.decode(refreshToken).exp * 1000)

/** The blocked-device record for this browser, if the owner has blocked it. */
export const findBlockedDevice = (gymId, deviceId) =>
  deviceId ? BlockedDevice.findOne({ gymId, deviceId }).lean() : null

/** Signs `user` in on this device: ends any older session of theirs on the same device, creates a new one, returns both tokens. */
export async function startSession({ user, req, deviceId }) {
  const sid = new mongoose.Types.ObjectId()
  const accessToken  = signAccess(user._id, sid)
  const refreshToken = signRefresh(user._id, sid)
  const devId = cleanDeviceId(deviceId) || `s-${sid}`   // no/invalid id sent → this session is its own "device"
  const info = parseUserAgent(req.get('user-agent'))

  await StaffSession.updateMany(
    { userId: user._id, deviceId: devId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'replaced' } }
  )
  await StaffSession.create({
    _id: sid, gymId: user.gymId, userId: user._id, deviceId: devId,
    deviceName: info.deviceName, browser: info.browser, os: info.os, deviceType: info.deviceType, label: info.label,
    ip: req.ip, refreshHash: hashToken(refreshToken), lastActiveAt: new Date(), expiresAt: expiryOf(refreshToken),
  })
  return { accessToken, refreshToken, sessionId: sid, deviceId: devId }
}

/** Issues a fresh token pair for an existing session (refresh-token rotation). */
export async function rotateSession(session, req) {
  const accessToken  = signAccess(session.userId, session._id)
  const refreshToken = signRefresh(session.userId, session._id)
  await StaffSession.updateOne({ _id: session._id }, {
    $set: {
      prevRefreshHash: session.refreshHash, prevValidUntil: new Date(Date.now() + 60 * 1000),
      refreshHash: hashToken(refreshToken), expiresAt: expiryOf(refreshToken), lastActiveAt: new Date(), ip: req.ip,
    },
  })
  return { accessToken, refreshToken }
}

/** Ends live sessions matching `filter` (e.g. { userId }, { deviceId }, { _id }). Returns how many were ended. */
export async function revokeSessions(filter, reason) {
  const r = await StaffSession.updateMany({ ...filter, revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason: reason } })
  return r.modifiedCount ?? 0
}
