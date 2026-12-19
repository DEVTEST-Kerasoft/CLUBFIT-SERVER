import Member from '../models/Member.js'
import User from '../models/User.js'

/** Escapes text so it can be used inside a RegExp literally ("+91 98" or "a.b" must not act as regex syntax). */
export function escapeRegex(text) {
  return String(text ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Case-insensitive "contains" regex for a search box, or null when the box is empty. */
export function containsRegex(text) {
  const t = String(text ?? '').trim().slice(0, 100)
  return t ? new RegExp(escapeRegex(t), 'i') : null
}

/**
 * Phone numbers are stored as 10 digits, but people type "98765 43210", "+91 98765-43210" and so on.
 * Returns a regex over just the digits (only when at least 3 digits were typed), else null.
 */
function digitsRegex(text) {
  const d = String(text ?? '').replace(/\D/g, '')
  return d.length >= 3 ? new RegExp(escapeRegex(d.length > 10 ? d.slice(-10) : d)) : null
}

/** The `$or` clauses that match a person-shaped document by name / phone / email. */
export function personClauses(text, { name = 'name', phone = 'phone', email = 'email' } = {}) {
  const rx = containsRegex(text)
  if (!rx) return []
  const clauses = [{ [name]: rx }, { [email]: rx }]
  const dRx = digitsRegex(text)
  clauses.push({ [phone]: dRx || rx })
  return clauses
}

/** Ids of this gym's members whose name, phone or email contain the search text. */
export async function memberIdsMatching(gymId, text) {
  const or = personClauses(text)
  if (!or.length) return null
  const rows = await Member.find({ gymId, $or: or }).select('_id').limit(500).lean()
  return rows.map((r) => r._id)
}

/** Ids of this gym's staff whose name, phone or email contain the search text. */
export async function staffIdsMatching(gymId, text) {
  const or = personClauses(text)
  if (!or.length) return null
  const rows = await User.find({ gymId, $or: or }).select('_id').limit(200).lean()
  return rows.map((r) => r._id)
}
