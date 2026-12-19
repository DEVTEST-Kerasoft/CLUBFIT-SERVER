import Member from '../models/Member.js'
import Announcement from '../models/Announcement.js'
import Notification from '../models/Notification.js'
import Gym from '../models/Gym.js'
import { pushToDevices } from './pushNotification.service.js'
import { broadcastAnnouncementWA, getAvailability } from './whatsapp.service.js'
import { sendAnnouncementEmail } from './email.service.js'
import { resolveGymSender } from '../utils/gymEmailSender.js'
import { emailKindOn } from '../utils/notifyChannels.js'

export const AUDIENCES = ['all', 'active', 'expiring', 'expired']
const DAY = 86_400_000

/** Which members an announcement goes to. */
export async function memberIdsFor(gymId, audience, now = new Date(), extraFilter = {}) {
  const filter = { gymId, isActive: { $ne: false }, ...extraFilter }
  if (audience === 'active') filter.membershipStatus = 'active'
  else if (audience === 'expiring') {
    filter.membershipStatus = 'active'
    filter.membershipExpiryDate = { $gte: now, $lte: new Date(now.getTime() + 7 * DAY) }
  } else if (audience === 'expired') filter.membershipStatus = 'expired'
  const rows = await Member.find(filter).select('_id').lean()
  return rows.map((r) => r._id)
}

/**
 * What an "important" announcement to this audience would do on WhatsApp: how many
 * members would get it (opted in only), and whether WhatsApp can be used for it at all.
 * Powers the confirmation shown before sending.
 */
export async function whatsappPreview(gymId, audience) {
  if (!AUDIENCES.includes(audience)) audience = 'active'
  const { available, reason } = await getAvailability(await Gym.findById(gymId).select('name settings.whatsapp'), 'announcement')
  const recipients = available ? (await memberIdsFor(gymId, audience, new Date(), { 'whatsapp.optedIn': true })).length : 0
  return { available, reason, recipients }
}

/**
 * Creates the announcement, drops it in every target member's inbox, then
 * pushes to their devices in the background (so a big gym doesn't make the
 * owner wait on thousands of push calls).
 *
 * `important` announcements are also sent on WhatsApp — to the opted-in members of the
 * audience only, in the background, with the result written back to the announcement.
 * Non-important ones never touch WhatsApp.
 */
export async function createAnnouncement({ gymId, title, body, audience = 'active', important = false, createdBy, createdByName }) {
  if (!AUDIENCES.includes(audience)) audience = 'active'
  important = important === true
  const ann = await Announcement.create({ gymId, title, body, audience, important, createdBy, createdByName })
  const ids = await memberIdsFor(gymId, audience)

  for (let i = 0; i < ids.length; i += 500) {
    await Notification.insertMany(
      ids.slice(i, i + 500).map((memberId) => ({
        gymId, memberId, title, body, url: '/notifications', tag: `announcement-${ann._id}`,
        type: 'announcement', announcementId: ann._id,
      })),
      { ordered: false }
    )
  }
  ann.sentTo = ids.length
  await ann.save()

  setImmediate(async () => {
    for (let i = 0; i < ids.length; i += 10) {
      await Promise.all(ids.slice(i, i + 10).map((id) =>
        pushToDevices(id, { title, body, url: '/notifications', tag: `announcement-${ann._id}` }).catch(() => {})))
    }
  })

  if (important) {
    setImmediate(async () => {
      try {
        const gym = await Gym.findById(gymId).select('name settings.whatsapp')
        const { eligible, sent } = await broadcastAnnouncementWA({ gym, announcement: ann, memberIds: ids })
        await Announcement.updateOne({ _id: ann._id }, { $set: { whatsappEligible: eligible, whatsappSent: sent } })
      } catch (e) {
        console.error('[announcement] WhatsApp broadcast failed:', e.message)
      }
    })
  }

  // Important announcements also go out by email (when switched on in Settings), to members who have an address.
  // Sent one at a time through the email queue (which paces itself for Resend's rate limit), in the background.
  if (important) {
    setImmediate(async () => {
      try {
        const sender = await resolveGymSender(gymId)
        if (!emailKindOn(sender.emailNotifications, 'announcement')) return
        const members = await Member.find({ _id: { $in: ids }, email: { $exists: true, $ne: '' } }).select('name email').lean()
        let sent = 0
        for (const m of members) {
          try {
            await sendAnnouncementEmail({
              to: m.email, memberName: m.name, title, body,
              from: sender.from, replyTo: sender.replyTo, gymName: sender.gymName,
              logo: sender.logo, emailSignature: sender.emailSignature, emailFooterText: sender.emailFooterText,
            })
            sent += 1
          } catch (e) { console.error('[announcement] email failed:', e.message) }
        }
        await Announcement.updateOne({ _id: ann._id }, { $set: { emailEligible: members.length, emailSent: sent } })
      } catch (e) {
        console.error('[announcement] email broadcast failed:', e.message)
      }
    })
  }
  return ann
}
