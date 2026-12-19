import { Router } from 'express'
import { memberProtect } from '../middleware/memberAuth.js'
import { getMemberExercisePRs } from '../services/exercisePR.service.js'

const router = Router()
router.use(memberProtect)

/**
 * GET /api/member-portal/exercise-prs
 * The signed-in member's personal records — one entry per exercise, across
 * ALL their workout logs and completed PT sessions. This is the only place a
 * PR is calculated (see services/exercisePR.service.js); the video player,
 * workout log and PT tab all read from here.
 *
 *   → { prs: { "<lower-case exercise name>": { name, type, weight, reps, repsNum, date, sourceId, sourceType } } }
 */
router.get('/', async (req, res, next) => {
  try {
    const prs = await getMemberExercisePRs({ gymId: req.gymId, memberId: req.memberId })
    res.json({ prs })
  } catch (err) { next(err) }
})

export default router
