import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { body, validationResult } from 'express-validator'
import Lead from '../models/Lead.js'
import { protect, authorize } from '../middleware/auth.js'
import { permit } from '../services/permissions.service.js'
import { sendLeadAckEmail }   from '../services/email.service.js'
import { getGymId } from '../services/gym.service.js'
import { isTenDigitPhone, PHONE_RULE_MESSAGE, isValidEmail, EMAIL_RULE_MESSAGE } from '../utils/identity.js'
import { findLeadByPhone, duplicateLeadPhoneMessage, findLeadByEmail, duplicateLeadEmailMessage } from '../services/leadIdentity.service.js'

const router = Router()

function validate(req, res) {
  const errors = validationResult(req)
  if (!errors.isEmpty()) { res.status(400).json({ message: errors.array()[0].msg }); return false }
  return true
}

// What a website visitor can pick → Lead.interest
const INTEREST_MAP = {
  'Membership':        'membership',
  'Personal training': 'personal-training',
  'Group class':       'group-class',
  'Day pass':          'day-pass',
}

// Public form endpoints attract bots — keep this one on a short leash.
const enquiryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { message: 'Too many enquiries from this connection. Please try again later.' },
})

// POST /api/leads/enquiry — public. For CLUBFIT's own website enquiry form.
router.post('/enquiry',
  enquiryLimiter,
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('phone').trim().notEmpty().withMessage('Phone is required'),
  ],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const { name, phone, email, interest, message } = req.body
      if (!isTenDigitPhone(phone)) return res.status(400).json({ message: PHONE_RULE_MESSAGE, fields: { phone: PHONE_RULE_MESSAGE } })
      if (email && !isValidEmail(email)) return res.status(400).json({ message: EMAIL_RULE_MESSAGE, fields: { email: EMAIL_RULE_MESSAGE } })

      const gymId = getGymId()

      // A repeat enquiry from the same phone (or email) isn't a new lead — it's the same person
      // getting in touch again. Add it as a note on their existing lead instead of creating a
      // duplicate (see models/Lead.js, services/leadIdentity.service.js). This never tells the
      // public visitor anything about the record that's already there.
      const existing = (await findLeadByPhone(gymId, phone)) || (email ? await findLeadByEmail(gymId, email) : null)
      if (existing) {
        await Lead.findOneAndUpdate(
          { _id: existing._id },
          { $push: { notes: { text: `Submitted another enquiry via the website${interest ? ` — interested in: ${interest}` : ''}${message ? `: "${message}"` : ''}` } } }
        )
        if (email) sendLeadAckEmail({ to: email, name }).catch(console.error)
        return res.status(201).json({ message: 'Enquiry received!', id: existing._id })
      }

      const lead = await Lead.create({
        gymId, name, phone, email,
        interest: INTEREST_MAP[interest] || 'membership',
        message, source: 'landing-page', stage: 'new',
      })
      if (email) sendLeadAckEmail({ to: email, name }).catch(console.error)
      res.status(201).json({ message: 'Enquiry received!', id: lead._id })
    } catch (err) { next(err) }
  }
)

/**
 * POST /api/leads — staff-authenticated
 *
 * Lets any staff member (owner, manager, trainer, receptionist) manually
 * log a lead for the gym — e.g. a walk-in prospect, a referral, or
 * someone who called in — so the pipeline isn't limited to whatever comes
 * through the public digital enquiry form.
 */
router.post('/',
  protect,
  permit('leads.add'),
  [
    body('name').notEmpty().withMessage('Name is required'),
    body('phone').notEmpty().withMessage('Phone is required'),
  ],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const { name, phone, email, interest, source, message } = req.body

      if (!isTenDigitPhone(phone)) return res.status(400).json({ message: PHONE_RULE_MESSAGE, fields: { phone: PHONE_RULE_MESSAGE } })
      const phoneDup = await findLeadByPhone(req.gymId, phone)
      if (phoneDup) {
        const dupMessage = duplicateLeadPhoneMessage(phoneDup)
        return res.status(409).json({ message: dupMessage, fields: { phone: dupMessage }, existingLead: { _id: phoneDup._id, name: phoneDup.name, stage: phoneDup.stage } })
      }
      if (email) {
        if (!isValidEmail(email)) return res.status(400).json({ message: EMAIL_RULE_MESSAGE, fields: { email: EMAIL_RULE_MESSAGE } })
        const emailDup = await findLeadByEmail(req.gymId, email)
        if (emailDup) {
          const dupMessage = duplicateLeadEmailMessage(emailDup)
          return res.status(409).json({ message: dupMessage, fields: { email: dupMessage }, existingLead: { _id: emailDup._id, name: emailDup.name, stage: emailDup.stage } })
        }
      }

      const lead = await Lead.create({
        gymId:     req.gymId,
        name, phone, email,
        interest:  interest || 'membership',
        source:    source   || 'walk-in',
        message,
        stage:     'new',
        createdBy: req.user._id,
      })

      const populated = await lead.populate('createdBy', 'name')
      res.status(201).json(populated)
    } catch (err) { next(err) }
  }
)

// GET /api/leads/check-phone?phone=...&excludeId=... — live warning while typing in the add-lead form
router.get('/check-phone', protect, permit('leads.add'), async (req, res, next) => {
  try {
    const phone = String(req.query.phone || '')
    if (!phone.replace(/\D/g, '').length) return res.json({ available: true, empty: true })
    if (!isTenDigitPhone(phone)) return res.json({ available: true, incomplete: true }) // still typing; format is enforced on save
    const excludeId = /^[a-f0-9]{24}$/.test(String(req.query.excludeId || '')) ? req.query.excludeId : undefined
    const dup = await findLeadByPhone(req.gymId, phone, excludeId)
    res.json(dup ? { available: false, message: duplicateLeadPhoneMessage(dup) } : { available: true })
  } catch (err) { next(err) }
})

// GET /api/leads/check-email?email=...&excludeId=... — live warning while typing in the add-lead form
router.get('/check-email', protect, permit('leads.add'), async (req, res, next) => {
  try {
    const email = String(req.query.email || '').trim()
    if (!email) return res.json({ available: true, empty: true })
    if (!isValidEmail(email)) return res.json({ available: true, incomplete: true })
    const excludeId = /^[a-f0-9]{24}$/.test(String(req.query.excludeId || '')) ? req.query.excludeId : undefined
    const dup = await findLeadByEmail(req.gymId, email, excludeId)
    res.json(dup ? { available: false, message: duplicateLeadEmailMessage(dup) } : { available: true })
  } catch (err) { next(err) }
})

// GET /api/leads
router.get('/', protect, async (req, res, next) => {
  try {
    const { stage, page = 1, limit = 20 } = req.query
    const filter = { gymId: req.gymId }
    if (stage) filter.stage = stage

    const [leads, total] = await Promise.all([
      Lead.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(Number(limit))
        .populate('assignedTo', 'name')
        .populate('createdBy', 'name'),
      Lead.countDocuments(filter),
    ])
    res.json({ leads, total, page: Number(page), pages: Math.ceil(total / limit) })
  } catch (err) { next(err) }
})

// GET /api/leads/:id
router.get('/:id', protect, async (req, res, next) => {
  try {
    const lead = await Lead.findOne({ _id: req.params.id, gymId: req.gymId })
      .populate('assignedTo', 'name email')
      .populate('createdBy', 'name')
    if (!lead) return res.status(404).json({ message: 'Lead not found' })
    res.json(lead)
  } catch (err) { next(err) }
})

// PATCH /api/leads/:id
router.patch('/:id', protect, async (req, res, next) => {
  try {
    const updates = {}
    ;['stage', 'assignedTo', 'interest'].forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k] })
    if (updates.stage === 'converted') updates.convertedAt = new Date()

    const lead = await Lead.findOneAndUpdate({ _id: req.params.id, gymId: req.gymId }, updates, { new: true, runValidators: true })
    if (!lead) return res.status(404).json({ message: 'Lead not found' })
    res.json(lead)
  } catch (err) { next(err) }
})

// POST /api/leads/:id/notes
router.post('/:id/notes', protect, async (req, res, next) => {
  try {
    const { text } = req.body
    if (!text) return res.status(400).json({ message: 'Note text is required' })
    const lead = await Lead.findOneAndUpdate(
      { _id: req.params.id, gymId: req.gymId },
      { $push: { notes: { text, createdBy: req.user._id } } },
      { new: true }
    )
    if (!lead) return res.status(404).json({ message: 'Lead not found' })
    res.json(lead)
  } catch (err) { next(err) }
})

// DELETE /api/leads/:id
router.delete('/:id', protect, authorize('owner', 'manager'), async (req, res, next) => {
  try {
    await Lead.findOneAndDelete({ _id: req.params.id, gymId: req.gymId })
    res.json({ message: 'Lead deleted' })
  } catch (err) { next(err) }
})

export default router
