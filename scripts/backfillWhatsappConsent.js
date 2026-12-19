/**
 * One-off: record WhatsApp consent for existing members of ONE gym, when you already
 * hold their consent (e.g. a signed enrolment form that mentions WhatsApp updates).
 *
 *   node scripts/backfillWhatsappConsent.js --gym=<gymId>                               (dry run: counts only)
 *   node scripts/backfillWhatsappConsent.js --gym=<gymId> --confirm-consent-collected   (does it)
 *
 * Only active members who have no recorded choice yet are touched — anyone who opted
 * out (by STOP, the app, or staff) is never switched back on.
 */
import 'dotenv/config'
import mongoose from 'mongoose'
import Member from '../models/Member.js'

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1]
const gymId = arg('gym')
const confirmed = process.argv.includes('--confirm-consent-collected')

if (!gymId || !mongoose.isValidObjectId(gymId)) {
  console.error('Usage: node scripts/backfillWhatsappConsent.js --gym=<gymId> [--confirm-consent-collected]')
  process.exit(1)
}

await mongoose.connect(process.env.MONGO_URI)
const filter = { gymId, isActive: { $ne: false }, 'whatsapp.updatedAt': { $exists: false } }
const n = await Member.countDocuments(filter)
console.log(`${n} active member(s) with no recorded WhatsApp choice.`)

if (!confirmed) {
  console.log('Dry run — nothing changed. Add --confirm-consent-collected once you hold their consent.')
} else {
  const now = new Date()
  const res = await Member.updateMany(filter, {
    $set: { 'whatsapp.optedIn': true, 'whatsapp.updatedAt': now, 'whatsapp.source': 'import' },
    $push: { 'whatsapp.history': { optedIn: true, at: now, source: 'import' } },
  })
  console.log(`Recorded consent for ${res.modifiedCount} member(s).`)
}
await mongoose.disconnect()
