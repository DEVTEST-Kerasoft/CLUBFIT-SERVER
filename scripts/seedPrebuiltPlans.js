/**
 * Safe-to-re-run script: seeds the curated prebuilt workout & diet plan
 * library into the gym if it's missing any. A brand-new CLUBFIT database gets
 * this automatically on first boot — this script is for databases that
 * predate that, or to pick up plans added to the library later.
 *
 * Only adds what's missing — never duplicates existing plans.
 *
 * Usage:
 *   cd server && node scripts/seedPrebuiltPlans.js
 */

import '../config/env.js'
import mongoose from 'mongoose'
import Gym from '../models/Gym.js'
import { seedPrebuiltPlansForGym } from '../utils/seedPrebuiltPlans.js'

await mongoose.connect(process.env.MONGO_URI)
console.log('✅ Connected to MongoDB')

const gyms = await Gym.find({}).select('_id name slug')
console.log(`Found ${gyms.length} gym(s)\n`)

for (const gym of gyms) {
  const { workoutsAdded, dietsAdded } = await seedPrebuiltPlansForGym(gym._id)
  if (workoutsAdded || dietsAdded) {
    console.log(`  ${gym.name}: +${workoutsAdded} workout plans, +${dietsAdded} diet plans`)
  } else {
    console.log(`  ${gym.name}: already has starter plans, skipped`)
  }
}

console.log('\n✅ Done')
await mongoose.disconnect()
