import { Router } from 'express'
import mongoose from 'mongoose'
import { memberProtect } from '../middleware/memberAuth.js'
import Member from '../models/Member.js'
import User from '../models/User.js'
import { syncPTPlanSharingSafe } from '../services/ptPlanSharing.service.js'
import { withRole } from '../utils/roles.js'

const router = Router()
router.use(memberProtect)

async function payload(gymId, member, lock = { live: false, trainerIds: [] }) {
  const trainers = await User.find({ gymId, ...withRole('trainer'), isActive: true }).select('name').sort({ name: 1 }).lean()
  const s = member.logSharing || {}
  return {
    sharing: {
      workoutLogs: !!s.workoutLogs || lock.live,
      mealLogs: !!s.mealLogs,
      trainerIds: (s.trainerIds || []).map(String),
    },
    trainers: trainers.map((t) => ({ _id: String(t._id), name: t.name })),
    // While the member has a live PT plan, workout-log sharing (and the plan's
    // trainer) is kept on — see services/ptPlanSharing.service.js. The app shows these locked.
    locked: { workoutLogs: lock.live, trainerIds: lock.trainerIds.map(String) },
  }
}

// GET /api/member-portal/log-sharing — current choices + the gym's trainers to pick from
router.get('/', async (req, res, next) => {
  try {
    const lock = await syncPTPlanSharingSafe(req.gymId, req.memberId)   // also brings pre-existing plan members in line
    const member = await Member.findOne({ _id: req.memberId, gymId: req.gymId }).select('logSharing')
    if (!member) return res.status(404).json({ message: 'Member not found' })
    res.json(await payload(req.gymId, member, lock))
  } catch (err) { next(err) }
})

// PUT /api/member-portal/log-sharing — { workoutLogs?, mealLogs?, trainerIds? }
router.put('/', async (req, res, next) => {
  try {
    const { workoutLogs, mealLogs, trainerIds } = req.body || {}
    const lock = await syncPTPlanSharingSafe(req.gymId, req.memberId)
    if (lock.live && workoutLogs === false) {
      return res.status(400).json({ message: 'Workout log sharing stays on while you have an active PT plan, so your trainer can follow your progress and PRs.' })
    }
    const $set = {}
    if (workoutLogs !== undefined) $set['logSharing.workoutLogs'] = !!workoutLogs
    if (mealLogs !== undefined) $set['logSharing.mealLogs'] = !!mealLogs
    if (trainerIds !== undefined) {
      if (!Array.isArray(trainerIds)) return res.status(400).json({ message: 'trainerIds must be a list' })
      const ids = [...new Set(trainerIds.map(String))].filter((id) => mongoose.Types.ObjectId.isValid(id))
      // Only active trainers of this gym can be picked
      const valid = await User.find({ _id: { $in: ids }, gymId: req.gymId, ...withRole('trainer'), isActive: true }).select('_id').lean()
      // The plan's trainer(s) can't be removed while the plan is live.
      const keep = new Map(valid.map((t) => [String(t._id), t._id]))
      lock.trainerIds.forEach((id) => keep.set(String(id), id))
      $set['logSharing.trainerIds'] = [...keep.values()]
    }
    if (!Object.keys($set).length) return res.status(400).json({ message: 'Nothing to update' })
    const member = await Member.findOneAndUpdate({ _id: req.memberId, gymId: req.gymId }, { $set }, { new: true }).select('logSharing')
    if (!member) return res.status(404).json({ message: 'Member not found' })
    res.json(await payload(req.gymId, member, lock))
  } catch (err) { next(err) }
})

export default router
