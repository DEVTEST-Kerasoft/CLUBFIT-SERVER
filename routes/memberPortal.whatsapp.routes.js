import { Router } from 'express'
import { memberProtect } from '../middleware/memberAuth.js'
import Member from '../models/Member.js'
import { getAvailability } from '../services/whatsapp.service.js'
import { setMemberConsent } from '../services/whatsappConsent.service.js'
import { toWhatsAppNumber } from '../utils/whatsapp.js'

const router = Router()
router.use(memberProtect)

const describe = async (member) => {
  const { available } = await getAvailability(member.gymId)
  return {
    optedIn: member.whatsapp?.optedIn === true,
    // False when the gym doesn't use WhatsApp (plan, switched off, not set up) — the app hides the switch.
    available,
    hasNumber: !!toWhatsAppNumber(member.phone, process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '91'),
    updatedAt: member.whatsapp?.updatedAt || null,
  }
}

// GET /api/member-portal/whatsapp
router.get('/', async (req, res, next) => {
  try {
    const member = await Member.findOne({ _id: req.memberId, gymId: req.gymId })
    if (!member) return res.status(404).json({ message: 'Member not found' })
    res.json(await describe(member))
  } catch (err) { next(err) }
})

// PUT /api/member-portal/whatsapp — { optedIn: boolean }
router.put('/', async (req, res, next) => {
  try {
    if (typeof req.body.optedIn !== 'boolean') return res.status(400).json({ message: 'optedIn (true/false) required' })
    const current = await Member.findOne({ _id: req.memberId, gymId: req.gymId })
    if (!current) return res.status(404).json({ message: 'Member not found' })
    if (req.body.optedIn && !toWhatsAppNumber(current.phone, process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '91')) {
      return res.status(400).json({ message: 'The phone number on your account can’t receive WhatsApp messages. Ask the front desk to update it.' })
    }
    const { member } = await setMemberConsent({
      memberId: req.memberId, gymId: req.gymId, optedIn: req.body.optedIn, source: 'member_portal',
    })
    res.json(await describe(member))
  } catch (err) { next(err) }
})

export default router
