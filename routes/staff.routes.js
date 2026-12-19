import { Router } from 'express'
import { body, validationResult } from 'express-validator'
import User from '../models/User.js'
import { protect, authorize } from '../middleware/auth.js'
import { withRole, secondaryRoleError } from '../utils/roles.js'
import { revokeSessions } from '../services/session.service.js'
import { isTenDigitPhone, PHONE_RULE_MESSAGE, isValidEmail, EMAIL_RULE_MESSAGE } from '../utils/identity.js'
import { findStaffByPhone, duplicateStaffPhoneMessage, findStaffByEmail, duplicateStaffEmailMessage } from '../services/staffIdentity.service.js'

const router = Router()

function validate(req, res) {
  const errors = validationResult(req)
  if (!errors.isEmpty()) { res.status(400).json({ message: errors.array()[0].msg }); return false }
  return true
}

// GET /api/staff/trainers — just id + name of active trainers, for the trainer pickers on the
// PT Plans and Timetable screens (so staff other than owner/manager can use them too).
router.get('/trainers', protect, async (req, res, next) => {
  try {
    const trainers = await User.find({ gymId: req.gymId, ...withRole('trainer'), isActive: true }).select('name').sort({ name: 1 })
    res.json(trainers)
  } catch (err) { next(err) }
})

router.get('/', protect, authorize('owner', 'manager'), async (req, res, next) => {
  try {
    // Payroll/attendance/leave/reimbursement screens pass ?excludeOwner=true
    // since the owner isn't "staff" for those purposes (no attendance, no
    // base pay, doesn't submit leave/reimbursement requests).
    const filter = { gymId: req.gymId }
    if (req.query.excludeOwner === 'true') filter.role = { $ne: 'owner' }
    const staff = await User.find(filter).select('-passwordHash -refreshToken -resetPasswordToken').sort({ createdAt: -1 })
    res.json(staff)
  } catch (err) { next(err) }
})

// GET /api/staff/check-phone?phone=...&excludeId=... — live warning while typing in the add/edit form
router.get('/check-phone', protect, authorize('owner'), async (req, res, next) => {
  try {
    const phone = String(req.query.phone || '')
    if (!phone.replace(/\D/g, '').length) return res.json({ available: true, empty: true })
    if (!isTenDigitPhone(phone)) return res.json({ available: true, incomplete: true }) // still typing; format is enforced on save
    const excludeId = /^[a-f0-9]{24}$/.test(String(req.query.excludeId || '')) ? req.query.excludeId : undefined
    const dup = await findStaffByPhone(req.gymId, phone, excludeId)
    res.json(dup ? { available: false, message: duplicateStaffPhoneMessage(dup) } : { available: true })
  } catch (err) { next(err) }
})

// GET /api/staff/check-email?email=...&excludeId=... — live warning while typing in the add form
router.get('/check-email', protect, authorize('owner'), async (req, res, next) => {
  try {
    const email = String(req.query.email || '').trim()
    if (!email) return res.json({ available: true, empty: true })
    if (!isValidEmail(email)) return res.json({ available: true, incomplete: true })
    const excludeId = /^[a-f0-9]{24}$/.test(String(req.query.excludeId || '')) ? req.query.excludeId : undefined
    const dup = await findStaffByEmail(req.gymId, email, excludeId)
    res.json(dup ? { available: false, message: duplicateStaffEmailMessage(dup) } : { available: true })
  } catch (err) { next(err) }
})

router.post('/', protect, authorize('owner'),
  [
    body('name').notEmpty().withMessage('Name required'),
    body('email').notEmpty().withMessage('Email required'),
    body('role').isIn(['manager', 'trainer', 'receptionist']).withMessage('Invalid role'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  ],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const { name, email, role, password, secondaryRole } = req.body
      const phone = req.body.phone ? String(req.body.phone).trim() : undefined
      const roleErr = secondaryRoleError(role, secondaryRole)
      if (roleErr) return res.status(400).json({ message: roleErr })

      if (!isValidEmail(email)) return res.status(400).json({ message: EMAIL_RULE_MESSAGE, fields: { email: EMAIL_RULE_MESSAGE } })
      const emailOwner = await findStaffByEmail(req.gymId, email)
      if (emailOwner) {
        const message = duplicateStaffEmailMessage(emailOwner)
        return res.status(409).json({ message, fields: { email: message } })
      }

      // Phone is optional for staff, but when given it follows the same 10-digit / uniqueness
      // rule as a member's phone (see utils/identity.js, services/staffIdentity.service.js).
      if (phone) {
        if (!isTenDigitPhone(phone)) return res.status(400).json({ message: PHONE_RULE_MESSAGE, fields: { phone: PHONE_RULE_MESSAGE } })
        const phoneOwner = await findStaffByPhone(req.gymId, phone)
        if (phoneOwner) {
          const message = duplicateStaffPhoneMessage(phoneOwner)
          return res.status(409).json({ message, fields: { phone: message } })
        }
      }

      const user = await User.create({ gymId: req.gymId, name, email, phone, role, ...(secondaryRole ? { secondaryRole } : {}), passwordHash: password })
      res.status(201).json({ id: user._id, name: user.name, email: user.email, phone: user.phone, role: user.role, secondaryRole: user.secondaryRole || null, isActive: user.isActive, createdAt: user.createdAt })
    } catch (err) { next(err) }
  }
)

router.patch('/:id', protect, authorize('owner'), async (req, res, next) => {
  try {
    // The developer login (see middleware/auth.js) has no User document at all — req.user._id is
    // undefined, so it can never equal a real staff id here. That's correct: there is no "self"
    // row for the developer to collide with, so this check is simply never relevant for it.
    if (req.user._id && req.params.id === req.user._id.toString()) return res.status(400).json({ message: 'You cannot edit your own role' })
    const allowed = ['role', 'isActive', 'name', 'phone']
    const updates = {}
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k] })

    // Phone is optional; '' / null clears it (phoneKey is unset automatically — see models/User.js).
    if (updates.phone) {
      if (!isTenDigitPhone(updates.phone)) return res.status(400).json({ message: PHONE_RULE_MESSAGE, fields: { phone: PHONE_RULE_MESSAGE } })
      const phoneOwner = await findStaffByPhone(req.gymId, updates.phone, req.params.id)
      if (phoneOwner) {
        const message = duplicateStaffPhoneMessage(phoneOwner)
        return res.status(409).json({ message, fields: { phone: message } })
      }
    }

    // Second role: set it, or send '' / null to remove it. Checked against the (new or current) main role.
    let unsetSecondary = false
    if (req.body.secondaryRole !== undefined || updates.role !== undefined) {
      const current = await User.findOne({ _id: req.params.id, gymId: req.gymId }).select('role secondaryRole')
      if (!current) return res.status(404).json({ message: 'Staff member not found' })
      if (current.role === 'owner') return res.status(400).json({ message: 'The owner’s role can’t be changed.' })
      const primary = updates.role ?? current.role
      const wanted = req.body.secondaryRole !== undefined ? (req.body.secondaryRole || null) : (current.secondaryRole || null)
      const err = secondaryRoleError(primary, wanted)
      if (err) return res.status(400).json({ message: err })
      if (wanted) updates.secondaryRole = wanted; else unsetSecondary = true
    }

    const user = await User.findOneAndUpdate({ _id: req.params.id, gymId: req.gymId }, { $set: updates, ...(unsetSecondary ? { $unset: { secondaryRole: 1 } } : {}) }, { new: true }).select('-passwordHash -refreshToken')
    if (!user) return res.status(404).json({ message: 'Staff member not found' })
    if (updates.isActive === false) await revokeSessions({ userId: user._id }, 'deactivated')
    res.json(user)
  } catch (err) { next(err) }
})

router.delete('/:id', protect, authorize('owner'), async (req, res, next) => {
  try {
    // See the matching note in PATCH '/:id' above — the developer login has no User document,
    // so it has no "self" row here either.
    if (req.user._id && req.params.id === req.user._id.toString()) return res.status(400).json({ message: 'You cannot remove yourself' })
    const gone = await User.findOneAndUpdate({ _id: req.params.id, gymId: req.gymId }, { isActive: false })
    if (gone) await revokeSessions({ userId: gone._id }, 'deactivated')
    res.json({ message: 'Staff member deactivated' })
  } catch (err) { next(err) }
})

export default router
