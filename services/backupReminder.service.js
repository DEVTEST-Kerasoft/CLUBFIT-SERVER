import Gym from '../models/Gym.js'
import { backupState, shouldEmailReminder } from '../utils/backupSchedule.js'
import { sendBackupReminderEmail } from './email.service.js'
import { resolveGymSender } from '../utils/gymEmailSender.js'
import { contactEmail } from '../config/brand.js'

const label = (d) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/**
 * Emails the owner (the gym's contact email) when no backup has been taken in the last 7 days.
 * At most one email a week: the time of the last reminder is kept on the gym record and cleared
 * when a backup is taken. Safe to run as often as you like. Resolves to the number of emails sent.
 */
export async function runBackupReminderCheck(now = new Date()) {
  const to = contactEmail()
  if (!to) return 0
  let sent = 0
  for (const gym of await Gym.find({ isActive: { $ne: false } }).select('name createdAt backup')) {
    const state = backupState({ lastAt: gym.backup?.lastAt, createdAt: gym.createdAt, now })
    if (!shouldEmailReminder({ state, reminderSentAt: gym.backup?.reminderSentAt, now })) continue
    try {
      const { from, replyTo, gymName } = await resolveGymSender(gym._id)
      await sendBackupReminderEmail({
        to, from, replyTo, gymName,
        daysSince: state.daysSince,
        lastBackupLabel: state.lastAt ? label(state.lastAt) : '',
      })
      await Gym.updateOne({ _id: gym._id }, { $set: { 'backup.reminderSentAt': now } })
      sent++
    } catch (e) {
      console.error('[backup-reminder] email failed:', e.message) // retried on the next daily run
    }
  }
  return sent
}
