import cron   from 'node-cron'
import Member from '../models/Member.js'
import Gym    from '../models/Gym.js'
import { sendBirthdayEmail } from '../services/email.service.js'
import { emailKindOn } from '../utils/notifyChannels.js'
import { resolveGymSender }  from '../utils/gymEmailSender.js'
import { sendBirthdayWA } from '../services/whatsapp.service.js'

export function startBirthdayJob() {
  // 8 AM IST = 2:30 AM UTC
  cron.schedule('30 2 * * *', async () => {
    if (isMaintenance()) return // a database restore is running
    console.log('[cron] Running birthday greetings...')
    const now   = new Date()
    const month = now.getMonth() + 1
    const day   = now.getDate()

    const members = await Member.find({
      isActive: true,
      dob:      { $exists: true },
      $expr: {
        $and: [
          { $eq: [{ $month: '$dob' }, month] },
          { $eq: [{ $dayOfMonth: '$dob' }, day] },
        ],
      },
    })

    console.log(`[cron] ${members.length} birthday(s) today`)

    for (const member of members) {
      const gym = await Gym.findById(member.gymId).select('name settings.whatsapp settings.emailNotifications')
      if (!gym) continue


      // Skips members who haven't opted in to WhatsApp; deduped per member per year.
      sendBirthdayWA({ member, gym })
        .catch((e) => console.error('[cron:birthday] WA error:', e.message))
      if (member.email && emailKindOn(gym.settings?.emailNotifications, 'birthday')) {
        resolveGymSender(member.gymId)
          .then((sender) => sendBirthdayEmail({
            to: member.email, memberName: member.name,
            from: sender.from, replyTo: sender.replyTo, gymName: sender.gymName,
            logo: sender.logo, emailSignature: sender.emailSignature, emailFooterText: sender.emailFooterText,
          }))
          .catch((e) => console.error('[cron:birthday] Email error:', e.message))
      }
    }
  })

  console.log('✅ Birthday greetings cron job scheduled')
}
