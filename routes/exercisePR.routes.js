import { Router } from 'express'
import Member from '../models/Member.js'
import { protect, authorize } from '../middleware/auth.js'
import { canViewLogs } from '../utils/logSharing.js'
import { getMemberExercisePRs } from '../services/exercisePR.service.js'
import { syncPTPlanSharingSafe } from '../services/ptPlanSharing.service.js'
import { hasRole } from '../utils/roles.js'

const router = Router()

/**
 * GET /api/exercise-prs?memberId=...
 * Staff-facing twin of GET /api/member-portal/exercise-prs — the same
 * calculation (services/exercisePR.service.js), so a PR on the PT-session
 * screens always matches what the member sees in their app.
 *
 * The same privacy rules as the rest of the staff view apply:
 *   • the member's self-kept workout logs only count when the member has
 *     shared them with this staff user (Member.logSharing — always on for a
 *     member with a live PT plan, for the gym and the plan's trainer) —
 *     otherwise the PR is built from PT sessions alone and `logsShared` is false;
 *   • a trainer only sees their own PT sessions, as everywhere else.
 */
router.get('/', protect, authorize('owner', 'manager', 'trainer'), async (req, res, next) => {
  try {
    const { memberId } = req.query
    if (!memberId) return res.status(400).json({ message: 'memberId is required' })

    // A member on a live PT plan shares workout logs with the gym + the plan's trainer;
    // make sure that's applied (covers plans assigned before this rule existed).
    await syncPTPlanSharingSafe(req.gymId, memberId)
    const member = await Member.findOne({ _id: memberId, gymId: req.gymId }).select('logSharing')
    if (!member) return res.status(404).json({ message: 'Member not found' })

    const logsShared = canViewLogs(member, req.user, 'workout')
    const prs = await getMemberExercisePRs({
      gymId: req.gymId,
      memberId: member._id,
      includeLogs: logsShared,
      ptTrainerId: hasRole(req.user, 'trainer') ? req.user._id : null,
    })
    res.json({ prs, logsShared })
  } catch (err) { next(err) }
})

export default router
