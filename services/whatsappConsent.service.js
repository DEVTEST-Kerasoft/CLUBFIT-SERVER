import Member from '../models/Member.js'
import { phoneKey, phoneRegex } from '../utils/identity.js'

/**
 * The one place a member's WhatsApp consent changes, so every route records the same
 * trail: the current value, when/how it changed, and the last 20 changes as history.
 *
 * `source` is how consent was given or withdrawn:
 *   'member_portal'  – the member's own toggle in the app
 *   'whatsapp_reply' – the member replied START / STOP on WhatsApp
 *   'enrolment'      – staff recorded it while enrolling the member
 *   'admin'          – staff changed it later from the member's profile
 *   'import'         – bulk-recorded by scripts/backfillWhatsappConsent.js
 */

/**
 * Sets one member's consent. Returns { member, changed }. A no-op (already in that
 * state) changes nothing and adds no history row — except that opting OUT is always
 * recorded for a member who has never had a value, since an explicit "no" is worth keeping.
 */
export async function setMemberConsent({ memberId, gymId, optedIn, source, by }) {
  const now = new Date()
  const filter = { _id: memberId, 'whatsapp.optedIn': { $ne: optedIn } }
  if (gymId) filter.gymId = gymId

  const entry = { optedIn, at: now, source }
  if (by) entry.by = by

  const member = await Member.findOneAndUpdate(
    filter,
    {
      $set: {
        'whatsapp.optedIn': optedIn,
        'whatsapp.updatedAt': now,
        'whatsapp.source': source,
        ...(by ? { 'whatsapp.updatedBy': by } : {}),
      },
      $push: { 'whatsapp.history': { $each: [entry], $slice: -20 } },
    },
    { new: true }
  )
  if (member) return { member, changed: true }

  const unchanged = await Member.findOne({ _id: memberId, ...(gymId ? { gymId } : {}) })
  return { member: unchanged, changed: false }
}

/**
 * Applies a consent change to every member record that uses this phone number, across
 * gyms (the sender number is shared, so a "STOP" has to hold everywhere). Opting out
 * covers archived members too; opting in only touches active ones.
 * Returns { matched, changed } — how many member records use the number, and how many actually flipped.
 */
export async function setConsentByPhone(phone, optedIn, source) {
  const key = phoneKey(phone)
  if (!key || key.length < 7) return { matched: 0, changed: 0 }

  const query = { $or: [{ phoneKey: key }, { phoneKey: { $exists: false }, phone: phoneRegex(key) }] }
  if (optedIn) query.isActive = { $ne: false }

  const rows = await Member.find(query).select('_id gymId').lean()
  let changed = 0
  for (const r of rows) {
    const res = await setMemberConsent({ memberId: r._id, gymId: r.gymId, optedIn, source })
    if (res.changed) changed++
  }
  return { matched: rows.length, changed }
}
