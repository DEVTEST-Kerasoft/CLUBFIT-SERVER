import { Router } from 'express'
import { memberProtect } from '../middleware/memberAuth.js'
import { isConfigured, membershipProblem, memberProfile, signTicket } from '../services/formcoach.service.js'

const router = Router()
router.use(memberProtect)

/**
 * POST /api/member-portal/formcoach/launch
 * Returns { url }: the FormCoach address with a 2-minute single-use ticket in the #fragment. The portal opens it.
 */
router.post('/launch', async (req, res, next) => {
  try {
    if (!isConfigured()) return res.status(503).json({ message: 'FormCoach is not set up yet.' })
    const { member } = await memberProfile(req.memberId)
    const problem = membershipProblem(member)
    if (problem) return res.status(403).json({ message: problem })
    res.json({ url: signTicket(req.memberId) })
  } catch (err) { next(err) }
})

export default router
