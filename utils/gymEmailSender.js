import Gym from '../models/Gym.js'
import { defaultEmailFrom, BRAND } from '../config/brand.js'

/**
 * Resolves everything a gym's outgoing emails need — sender address,
 * reply-to, and branding (name, logo, signature, footer text).
 *
 * Priority for sender address:
 *   1. gym.settings.emailFrom  (gym owner set their own address)
 *   2. process.env.EMAIL_FROM  (CLUBFIT default sender)
 *
 * Returns { from, replyTo, gymName, logo, emailSignature, emailFooterText }
 * ready to spread into any sendXxx() call.
 *
 * @param {string|ObjectId} gymId
 */
export async function resolveGymSender(gymId) {
  const gym = await Gym.findById(gymId).select('name logo settings')

  const gymName  = gym?.name || BRAND.name
  const emailFrom = gym?.settings?.emailFrom?.trim()
  const replyTo   = gym?.settings?.replyTo?.trim() || undefined

  // If the owner has set a custom sender in Settings, use it.
  // Otherwise fall back to the default CLUBFIT sender (EMAIL_FROM).
  const from = emailFrom || defaultEmailFrom()

  return {
    from,
    replyTo,
    gymName,
    logo: gym?.logo || undefined,
    emailSignature: gym?.settings?.emailSignature?.trim() || undefined,
    emailFooterText: gym?.settings?.emailFooterText?.trim() || undefined,
    welcomeEmailBody: gym?.settings?.welcomeEmailBody?.trim() || undefined,
    invoiceEmailBody: gym?.settings?.invoiceEmailBody?.trim() || undefined,
    renewalEmailBody: gym?.settings?.renewalEmailBody?.trim() || undefined,
    emailNotifications: gym?.settings?.emailNotifications,
  }
}
