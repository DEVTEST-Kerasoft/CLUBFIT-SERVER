import crypto from 'crypto'

/**
 * Small pure helpers for staff login sessions (see models/StaffSession.js). No database.
 * Only a SHA-256 of a refresh token is ever stored, never the token itself.
 */

export const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')

// The browser makes up its own device id (a random UUID kept in localStorage); accept only a sane shape.
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/
export const cleanDeviceId = (v) => (typeof v === 'string' && DEVICE_ID_RE.test(v) ? v : null)

// Two browser tabs can refresh at the same moment with the same token. The token that was just replaced
// therefore stays acceptable for a short grace period, so that doesn't sign anyone out by accident.
export const REFRESH_GRACE_MS = 60 * 1000

/** Does `token` belong to this session (the current refresh token, or the previous one within the grace period)? */
export function refreshMatches(session, token, now = Date.now()) {
  if (!session || !token) return false
  const h = hashToken(token)
  if (session.refreshHash && session.refreshHash === h) return true
  return !!(session.prevRefreshHash && session.prevRefreshHash === h
    && session.prevValidUntil && new Date(session.prevValidUntil).getTime() > now)
}

// Why a session ended → what the person sees.
export const SESSION_ENDED_MESSAGES = {
  blocked:     'This device has been blocked by the gym owner.',
  owner:       'You were signed out by the gym owner. Please sign in again.',
  password:    'Your password was changed. Please sign in again.',
  deactivated: 'This account is no longer active. Please contact the gym owner.',
}
export const sessionEndedMessage = (reason) => SESSION_ENDED_MESSAGES[reason] || 'Your session has expired. Please sign in again.'
