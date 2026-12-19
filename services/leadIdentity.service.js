import Lead from '../models/Lead.js'
import { phoneKey, phoneRegex, emailKey } from '../utils/identity.js'

/**
 * The lead in this gym who already uses `phone` (any formatting), or null. Unlike Member, this
 * is NOT "active only" — a lead is one record per phone number for its whole lifecycle (new →
 * contacted → … → converted/lost); a repeat enquiry from the same number updates that same
 * lead (see routes/lead.routes.js) rather than creating a second one.
 */
export async function findLeadByPhone(gymId, phone, excludeId) {
  const key = phoneKey(phone)
  if (!key) return null
  const query = {
    gymId,
    $or: [{ phoneKey: key }, { phoneKey: { $exists: false }, phone: phoneRegex(key) }],
  }
  if (excludeId) query._id = { $ne: excludeId }
  return Lead.findOne(query).select('name phone stage assignedTo')
}

export function duplicateLeadPhoneMessage(l) {
  return `This phone number already has a lead on file for ${l.name} (stage: ${l.stage}). Add a note to that lead instead of creating a new one.`
}

/** The lead in this gym who already uses `email`, or null (same normalised matching as Member). */
export async function findLeadByEmail(gymId, email, excludeId) {
  const raw = String(email ?? '').trim().toLowerCase()
  if (!raw) return null
  const key = emailKey(raw)
  const query = {
    gymId,
    $or: [{ emailKey: key }, { emailKey: { $exists: false }, email: raw }],
  }
  if (excludeId) query._id = { $ne: excludeId }
  return Lead.findOne(query).select('name email stage assignedTo')
}

export function duplicateLeadEmailMessage(l) {
  return `This email address already has a lead on file for ${l.name} (stage: ${l.stage}). Add a note to that lead instead of creating a new one.`
}
