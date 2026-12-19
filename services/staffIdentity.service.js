import User from '../models/User.js'
import { phoneKey, phoneRegex, emailKey } from '../utils/identity.js'

/**
 * The staff member in this gym who already uses `phone` (any formatting), or null. Matches on
 * the stored phoneKey, and — for rows saved before keys existed — on the digits of the raw
 * phone. Unlike Member, there's no "active only" carve-out: a deactivated staff member's number
 * stays reserved to them (consistent with how `email` already works on this model).
 */
export async function findStaffByPhone(gymId, phone, excludeId) {
  const key = phoneKey(phone)
  if (!key) return null
  const query = {
    gymId,
    $or: [{ phoneKey: key }, { phoneKey: { $exists: false }, phone: phoneRegex(key) }],
  }
  if (excludeId) query._id = { $ne: excludeId }
  return User.findOne(query).select('name phone role')
}

export function duplicateStaffPhoneMessage(u) {
  return `This phone number is already on file for ${u.name} (${u.role}). Each staff member needs their own phone number.`
}

/**
 * The staff member in this gym who already uses `email` (compared the same normalised way as
 * Member's — see utils/identity.js emailKey), or null.
 */
export async function findStaffByEmail(gymId, email, excludeId) {
  const raw = String(email ?? '').trim().toLowerCase()
  if (!raw) return null
  const key = emailKey(raw)
  const query = {
    gymId,
    $or: [{ emailKey: key }, { emailKey: { $exists: false }, email: raw }],
  }
  if (excludeId) query._id = { $ne: excludeId }
  return User.findOne(query).select('name email role')
}

export function duplicateStaffEmailMessage(u) {
  return `This email address is already used by ${u.name} (${u.role}). Each staff member needs their own email address.`
}
