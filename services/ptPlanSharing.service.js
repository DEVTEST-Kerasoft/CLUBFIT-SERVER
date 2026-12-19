import Member from '../models/Member.js'
import MemberPTPlan from '../models/MemberPTPlan.js'

/**
 * A member on a live PT plan has their WORKOUT logs shared with the gym, and
 * with the trainer(s) running the plan — that's what lets the trainer see the
 * member's self-logged lifts and the PRs built from them.
 *
 *   • "Live" = an assignment with status 'active' that hasn't passed its expiry.
 *   • The Workout-logs sharing switch is kept ON while a plan is live; the
 *     member app shows it locked, and the sharing route refuses to turn it off.
 *   • Each live plan's trainer is added to the member's trainer list (and can't
 *     be removed) so they actually have access, not just the owner/managers.
 *   • When the plan ends nothing is reverted — the member simply regains
 *     control and can switch sharing off.
 *   • Meal logs are never touched; PT plans have no bearing on them.
 *
 * syncPTPlanSharing() is idempotent. It runs when a plan is assigned or edited,
 * and whenever sharing is read — so members who already had a plan before this
 * rule existed are brought into line the first time it matters (or in one go
 * with scripts/backfillPTPlanSharing.js).
 */

/** { live: bool, trainerIds: ObjectId[] } for the member's live PT plans. */
export async function livePTPlanSharing(gymId, memberId) {
  const plans = await MemberPTPlan.find({
    gymId, memberId, status: 'active', expiryDate: { $gte: new Date() },
  }).select('trainerId').lean()
  const seen = new Set()
  const trainerIds = []
  for (const p of plans) {
    const id = p.trainerId && String(p.trainerId)
    if (id && !seen.has(id)) { seen.add(id); trainerIds.push(p.trainerId) }
  }
  return { live: plans.length > 0, trainerIds }
}

/** Bring the member's sharing in line with their live plans. Returns the same shape as livePTPlanSharing. */
export async function syncPTPlanSharing(gymId, memberId) {
  const lock = await livePTPlanSharing(gymId, memberId)
  if (lock.live) {
    const update = { $set: { 'logSharing.workoutLogs': true } }
    if (lock.trainerIds.length) update.$addToSet = { 'logSharing.trainerIds': { $each: lock.trainerIds } }
    await Member.updateOne({ _id: memberId, gymId }, update)
  }
  return lock
}

/** Never let a sharing problem break the thing that called it (assigning a plan, reading PRs…). */
export async function syncPTPlanSharingSafe(gymId, memberId) {
  try { return await syncPTPlanSharing(gymId, memberId) }
  catch (err) { console.error('[pt-plan-sharing] sync failed:', err.message); return { live: false, trainerIds: [] } }
}
