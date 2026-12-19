import Member from '../models/Member.js'
import { phoneKey, phoneRegex, emailKey } from '../utils/identity.js'

/**
 * The ACTIVE member in this gym who already uses `phone` (any formatting), or null.
 * Matches on the stored phoneKey, and — for rows saved before keys existed — on the
 * digits of the raw phone, so it works before AND after the one-time backfill script.
 * Archived members don't count, which lets a returning member be added again.
 */
export async function findActiveMemberByPhone(gymId, phone, excludeId) {
  const key = phoneKey(phone)
  if (!key) return null
  const query = {
    gymId, isActive: { $ne: false },
    $or: [{ phoneKey: key }, { phoneKey: { $exists: false }, phone: phoneRegex(key) }],
  }
  if (excludeId) query._id = { $ne: excludeId }
  return Member.findOne(query).select('name phone membershipStatus')
}

export function duplicatePhoneMessage(m) {
  const status = m.membershipStatus === 'paused' ? 'on hold' : (m.membershipStatus || 'active')
  return `This phone number is already registered to ${m.name} (${status} member). Each member needs their own phone number.`
}

/**
 * The ACTIVE member in this gym who already uses `email`, or null. Compared on the email key, so
 * "Sam@Gmail.com", "s.am+gym@gmail.com" and "sam@googlemail.com" are one address. Rows saved before keys
 * existed are matched on the exact (lower-cased) address until `scripts/backfillIdentityKeys.js` has run.
 * Archived members don't count, which lets a returning member be added again.
 */
export async function findActiveMemberByEmail(gymId, email, excludeId) {
  const raw = String(email ?? '').trim().toLowerCase()
  if (!raw) return null
  const key = emailKey(raw)
  const query = {
    gymId, isActive: { $ne: false },
    $or: [{ emailKey: key }, { emailKey: { $exists: false }, email: raw }],
  }
  if (excludeId) query._id = { $ne: excludeId }
  return Member.findOne(query).select('name email membershipStatus')
}

export function duplicateEmailMessage(m) {
  const status = m.membershipStatus === 'paused' ? 'on hold' : (m.membershipStatus || 'active')
  return `This email address is already registered to ${m.name} (${status} member). Each member needs their own email address.`
}
