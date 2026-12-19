import Gym from '../models/Gym.js'
import User from '../models/User.js'
import Member from '../models/Member.js'
import MemberAuth from '../models/MemberAuth.js'
import { BRAND } from '../config/brand.js'
import { seedPrebuiltPlansForGym } from '../utils/seedPrebuiltPlans.js'

/**
 * CLUBFIT is one independent gym, so there is exactly one Gym document.
 *
 * Every model still carries a `gymId` — that is the seam multi-branch support
 * will hang off later — but the server now resolves that id itself instead of
 * asking the client which gym it means.
 */

let cachedGymId = null

/**
 * Decides which Gym document is "the" CLUBFIT gym.
 *
 *   1. GYM_ID in .env, if set (explicit override)
 *   2. the gym whose slug is "clubfit" (created fresh, or converted by migrateToSingleGym.js)
 *   3. if the database still holds several old multi-tenant gyms, the one that
 *      actually has the most members — NOT simply the oldest, which is often an
 *      empty "platform" gym and would make every member login fail
 *   4. otherwise the oldest
 */
async function pickGym() {
  if (process.env.GYM_ID) {
    const forced = await Gym.findById(process.env.GYM_ID).catch(() => null)
    if (forced) return forced
    console.warn(`⚠️  GYM_ID=${process.env.GYM_ID} doesn't match any gym — ignoring it.`)
  }

  const bySlug = await Gym.findOne({ slug: BRAND.slug }).sort({ createdAt: 1 })
  if (bySlug) return bySlug

  const gyms = await Gym.find().sort({ createdAt: 1 })
  if (gyms.length <= 1) return gyms[0] || null

  // "How much real data does this gym own?" — members, portal logins and staff accounts.
  const counts = await Promise.all(gyms.map(async (g) => {
    const [m, a, u] = await Promise.all([
      Member.countDocuments({ gymId: g._id }),
      MemberAuth.countDocuments({ gymId: g._id }),
      User.countDocuments({ gymId: g._id }),
    ])
    return m + a + u
  }))
  let best = 0
  counts.forEach((c, i) => { if (c > counts[best]) best = i })
  console.warn(`⚠️  ${gyms.length} gym records found (old multi-tenant data). Using "${gyms[best].name}" (${counts[best]} records: members, logins, staff).`)
  console.warn('   Make this permanent with:  node scripts/migrateToSingleGym.js --keep ' + gyms[best]._id + '   (or set GYM_ID in .env)')
  return gyms[best]
}

/**
 * Finds the CLUBFIT gym, creating it on first boot. Called once at startup.
 */
export async function ensureGym() {
  let gym = await pickGym()

  if (!gym) {
    gym = await Gym.create({
      name: BRAND.name,
      slug: BRAND.slug,
      invoicePrefix: BRAND.invoicePrefix,
      settings: { brandColor: BRAND.accentColor },
    })
    console.log(`✅ Created gym record: ${gym.name}`)
    // Starter workout/diet library so the dashboard isn't empty on day one. Non-blocking.
    seedPrebuiltPlansForGym(gym._id).catch((e) => console.error('[gym] Failed to seed starter plans:', e.message))
  }

  console.log(`🏋️  Gym: ${gym.name} (${gym._id})`)
  cachedGymId = gym._id
  return gym
}

/**
 * Creates the first owner account from OWNER_* env vars when none exists yet.
 * There is no public sign-up any more, so this is how the very first login is made.
 */
export async function ensureOwner(gym) {
  if (await User.exists({ gymId: gym._id, role: 'owner' })) return

  const { OWNER_NAME, OWNER_EMAIL, OWNER_PASSWORD } = process.env
  if (!OWNER_EMAIL || !OWNER_PASSWORD) {
    console.warn('⚠️  No owner account exists yet. Set OWNER_EMAIL and OWNER_PASSWORD (optionally OWNER_NAME) in server/.env and restart.')
    return
  }
  if (OWNER_PASSWORD.length < 6) {
    console.warn('⚠️  OWNER_PASSWORD must be at least 6 characters — owner account not created.')
    return
  }

  try {
    const owner = await User.create({
      gymId: gym._id,
      name: OWNER_NAME || 'CLUBFIT Owner',
      email: OWNER_EMAIL,
      passwordHash: OWNER_PASSWORD, // hashed by the User pre-save hook
      role: 'owner',
    })
    gym.ownerUserId = owner._id
    await gym.save()
    console.log(`✅ Created owner account: ${owner.email}`)
    console.log('   You can now remove OWNER_PASSWORD from server/.env and change your password from the dashboard.')
  } catch (err) {
    console.error('❌ Could not create the owner account:', err.message)
  }
}

/** The CLUBFIT gym's _id. Only valid after ensureGym() has run (app.js does this at startup). */
export function getGymId() {
  if (!cachedGymId) throw new Error('Gym not initialised yet — ensureGym() must run at startup.')
  return cachedGymId
}

/** Loads the CLUBFIT gym document, optionally limited to the given fields (mongoose select string). */
export async function getGym(select) {
  const q = Gym.findById(getGymId())
  if (select) q.select(select)
  return q
}
