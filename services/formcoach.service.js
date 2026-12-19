/**
 * FormCoach hand-off (member portal -> FormCoach on its own subdomain).
 *
 * FormCoach is a separate site, so it cannot read the member portal's localStorage tokens. Instead:
 *   1. The portal calls POST /api/member-portal/formcoach/launch (member JWT)  -> a 2-minute, single-use LAUNCH TICKET in a URL.
 *   2. FormCoach calls POST /api/formcoach/exchange { ticket }                  -> a 12-hour FormCoach SESSION + the member's profile.
 *   3. FormCoach calls GET  /api/formcoach/me (Bearer session) on later visits  -> fresh profile, or 401/403.
 *
 * These tokens are signed with FORMCOACH_JWT_SECRET (never the member secret) and carry their own `aud`, so they can't
 * be used as a member-portal login. FormCoach only learns who the member is; their video never leaves their phone.
 */
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import Member from '../models/Member.js'

const TICKET_TTL_S = 120
const SESSION_TTL_S = 12 * 60 * 60
const AUD_TICKET = 'formcoach-ticket'
const AUD_SESSION = 'formcoach-session'

export const secret = () => process.env.FORMCOACH_JWT_SECRET || ''
export const formcoachUrl = () => (process.env.FORMCOACH_URL || '').replace(/\/+$/, '')
export const isConfigured = () => !!secret() && !!formcoachUrl()

// Tickets are single use. In-memory is enough for one server instance (CLUBFIT's setup); if you ever run several instances,
// move this to a TTL collection in MongoDB.
const used = new Map()
const sweep = () => { const now = Date.now(); for (const [k, exp] of used) if (exp < now) used.delete(k) }
setInterval(sweep, 60_000).unref()

/** Only a running membership may use FormCoach. Returns a friendly reason when not. */
export function membershipProblem(member) {
  if (!member) return 'We could not find your membership.'
  const expired = member.membershipExpiryDate && new Date(member.membershipExpiryDate) < new Date()
  if (member.membershipStatus !== 'active' || expired) return 'Your CLUBFIT membership is not active, so FormCoach is unavailable. Renew in the member portal to use it again.'
  return null
}

/** Name + height only (FormCoach needs height to scale distances; nothing else about the member is shared). */
export async function memberProfile(memberId) {
  const member = await Member.findById(memberId).select('name height membershipStatus membershipExpiryDate').lean()
  if (!member) return { member: null }
  const profile = { name: member.name }
  if (member.height > 0) profile.heightCm = member.height
  return { member, profile }
}

export function signTicket(memberId) {
  const jti = crypto.randomUUID()
  const ticket = jwt.sign({ sub: String(memberId), jti }, secret(), { audience: AUD_TICKET, expiresIn: TICKET_TTL_S })
  return `${formcoachUrl()}/#t=${encodeURIComponent(ticket)}`
}

/** Verifies and burns a ticket. Returns the member id, or throws. */
export function redeemTicket(ticket) {
  const p = jwt.verify(String(ticket || ''), secret(), { audience: AUD_TICKET })
  if (used.has(p.jti)) throw new Error('ticket already used')
  used.set(p.jti, Date.now() + (TICKET_TTL_S + 30) * 1000)
  return p.sub
}

export const signSession = (memberId) => jwt.sign({ sub: String(memberId) }, secret(), { audience: AUD_SESSION, expiresIn: SESSION_TTL_S })
export const verifySession = (token) => jwt.verify(String(token || ''), secret(), { audience: AUD_SESSION }).sub
