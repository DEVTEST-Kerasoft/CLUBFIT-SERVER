/**
 * One-time migration: turns an existing multi-tenant (SaaS) database into
 * the single CLUBFIT gym.
 *
 *   • Renames the kept gym to CLUBFIT, sets its invoice prefix and brand colour.
 *   • Removes the SaaS-only fields (subdomain, plan, planStatus, trialEndsAt,
 *     renewsAt, razorpaySubscriptionId) and the old unique `subdomain` index.
 *   • Links the gym to its owner account if that link is missing.
 *
 * It NEVER deletes any member / invoice / staff data. If your database holds
 * several gyms, pick the one to keep with --keep <gymId>; the others are left
 * untouched in the database but become invisible to the app (every query is
 * scoped to the CLUBFIT gym).
 *
 * Existing invoice numbers are kept as they are; new invoices continue the
 * sequence with the CLUBFIT prefix.
 *
 * Usage:
 *   cd server
 *   node scripts/migrateToSingleGym.js --dry                 # report only
 *   node scripts/migrateToSingleGym.js                       # one gym in the DB
 *   node scripts/migrateToSingleGym.js --keep <gymId>        # several gyms
 */

import '../config/env.js'
import mongoose from 'mongoose'
import Gym from '../models/Gym.js'
import Member from '../models/Member.js'
import User from '../models/User.js'
import Lead from '../models/Lead.js'
import { BRAND } from '../config/brand.js'

const DRY = process.argv.includes('--dry')
const keepIdx = process.argv.indexOf('--keep')
const keepId = keepIdx > -1 ? process.argv[keepIdx + 1] : null

await mongoose.connect(process.env.MONGO_URI)
console.log(DRY ? '— DRY RUN: nothing will be written —\n' : '')

// Raw collection access, so the old SaaS fields are visible even though the schema no longer has them.
const rawGyms = Gym.collection
const gyms = await rawGyms.find({}).sort({ createdAt: 1 }).toArray()

if (!gyms.length) {
  console.log('No gym found — nothing to migrate. Start the server and it will create the CLUBFIT gym.')
  await mongoose.disconnect(); process.exit(0)
}

console.log(`Found ${gyms.length} gym(s):`)
for (const g of gyms) {
  const members = await Member.countDocuments({ gymId: g._id })
  console.log(`  ${String(g._id)}  "${g.name}"  ${g.subdomain ? `(${g.subdomain})` : ''}  plan=${g.plan || '-'}  members=${members}`)
}

let keep
if (gyms.length === 1) keep = gyms[0]
else if (keepId) keep = gyms.find((g) => String(g._id) === keepId)
else {
  console.error('\n❌ More than one gym found. Re-run with --keep <gymId> to choose the one that becomes CLUBFIT.')
  await mongoose.disconnect(); process.exit(1)
}
if (!keep) {
  console.error(`\n❌ No gym with id ${keepId}`)
  await mongoose.disconnect(); process.exit(1)
}

console.log(`\nKeeping "${keep.name}" (${String(keep._id)}) → "${BRAND.name}"`)

const set = { name: BRAND.name, slug: BRAND.slug, invoicePrefix: BRAND.invoicePrefix }
const oldDefaults = [undefined, null, '', '#C8F135', '#c8f135', '#174d4d']
if (oldDefaults.includes(keep.settings?.brandColor)) set['settings.brandColor'] = BRAND.accentColor

if (!keep.ownerUserId) {
  const owner = await User.findOne({ gymId: keep._id, role: 'owner' }).sort({ createdAt: 1 }).lean()
  if (owner) set.ownerUserId = owner._id
  else console.warn('⚠️  This gym has no owner account. Set OWNER_EMAIL / OWNER_PASSWORD in server/.env and start the server to create one.')
}

const unset = { subdomain: '', plan: '', planStatus: '', trialEndsAt: '', renewsAt: '', razorpaySubscriptionId: '' }
console.log('  set:  ', JSON.stringify(set))
console.log('  unset:', Object.keys(unset).join(', '))

if (!DRY) {
  await rawGyms.updateOne({ _id: keep._id }, { $set: set, $unset: unset })
  try {
    await rawGyms.dropIndex('subdomain_1')
    console.log('  dropped old unique index subdomain_1')
  } catch { /* index didn't exist — fine */ }
}

const platformLeads = await Lead.collection.countDocuments({ gymId: null })
if (platformLeads) console.log(`\nℹ️  ${platformLeads} old SaaS sales lead(s) (no gym) are left in the database; the app no longer shows them.`)
if (gyms.length > 1) console.log(`ℹ️  ${gyms.length - 1} other gym record(s) and their data were left untouched.`)
console.log('ℹ️  The old "subscriptionplans" collection is no longer used; drop it whenever you like.')

console.log(DRY ? '\n(dry run — no changes made)' : '\n✅ Done. Start the server as usual.')
await mongoose.disconnect()
