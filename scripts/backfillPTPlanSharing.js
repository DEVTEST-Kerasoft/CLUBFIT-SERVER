/**
 * One-off: turn workout-log sharing on (for the gym and the plan's trainer) for
 * every member who ALREADY has a live PT plan. New assignments do this
 * automatically; this covers plans assigned before that rule existed, so the
 * staff "Member logs" list and PRs include them straight away.
 *
 *   node scripts/backfillPTPlanSharing.js          (uses MONGO_URI)
 *   node scripts/backfillPTPlanSharing.js --dry    (just report)
 */
import '../config/env.js'
import mongoose from 'mongoose'
import MemberPTPlan from '../models/MemberPTPlan.js'
import { syncPTPlanSharing, livePTPlanSharing } from '../services/ptPlanSharing.service.js'

const dry = process.argv.includes('--dry')
await mongoose.connect(process.env.MONGO_URI)

const pairs = await MemberPTPlan.aggregate([
  { $match: { status: 'active', expiryDate: { $gte: new Date() } } },
  { $group: { _id: { gymId: '$gymId', memberId: '$memberId' } } },
])
let n = 0
for (const { _id } of pairs) {
  if (dry) { const l = await livePTPlanSharing(_id.gymId, _id.memberId); console.log(String(_id.memberId), 'trainers:', l.trainerIds.length) }
  else await syncPTPlanSharing(_id.gymId, _id.memberId)
  n++
}
console.log(`${dry ? 'Would update' : 'Updated'} ${n} member(s) with a live PT plan.`)
await mongoose.disconnect()
