import { Router } from 'express'
import { isConfigured, membershipProblem, memberProfile, redeemTicket, signSession, verifySession } from '../services/formcoach.service.js'

/**
 * Called by the FormCoach site (a different origin, allowed in CORS via FORMCOACH_URL). Not member-portal auth: it uses
 * FormCoach's own tickets/sessions (see services/formcoach.service.js).
 */
const router = Router()

const answer = async (res, memberId, extra = {}) => {
  const { member, profile } = await memberProfile(memberId)
  const problem = membershipProblem(member)
  if (problem) return res.status(403).json({ message: problem })
  return res.json({ member: profile, ...extra })
}

/** POST /api/formcoach/exchange { ticket } -> { session, member } */
router.post('/exchange', async (req, res, next) => {
  try {
    if (!isConfigured()) return res.status(503).json({ message: 'FormCoach is not set up yet.' })
    let memberId
    try { memberId = redeemTicket(req.body?.ticket) } catch { return res.status(401).json({ message: 'This link has expired. Open FormCoach again from the member portal.' }) }
    await answer(res, memberId, { session: signSession(memberId) })
  } catch (err) { next(err) }
})

/** GET /api/formcoach/me  (Authorization: Bearer <session>) -> { member } */
router.get('/me', async (req, res, next) => {
  try {
    if (!isConfigured()) return res.status(503).json({ message: 'FormCoach is not set up yet.' })
    let memberId
    try { memberId = verifySession(req.headers.authorization?.replace(/^Bearer /, '')) } catch { return res.status(401).json({ message: 'Your FormCoach session has expired.' }) }
    await answer(res, memberId)
  } catch (err) { next(err) }
})

export default router
