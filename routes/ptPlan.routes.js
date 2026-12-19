import { Router } from 'express'
import { body, validationResult } from 'express-validator'
import PTPlan from '../models/PTPlan.js'
import { protect } from '../middleware/auth.js'
import { permit } from '../services/permissions.service.js'
import { GST_RATES, DEFAULT_GST_RATE } from '../utils/tax.js'

const router = Router()

/** planType + maxMembers from the form → the values to store, or { error }. Couple is always 2; group is 3–30. */
function parsePlanType(planType, maxMembers) {
  const type = ['individual', 'couple', 'group'].includes(planType) ? planType : 'individual'
  if (type === 'individual') return { planType: type, maxMembers: 1 }
  if (type === 'couple') return { planType: type, maxMembers: 2 }
  const n = Math.round(Number(maxMembers))
  if (!Number.isFinite(n) || n < 3 || n > 30) return { error: 'A group plan needs a maximum of 3 to 30 members.' }
  return { planType: type, maxMembers: n }
}

function validate(req, res) {
  const errors = validationResult(req)
  if (!errors.isEmpty()) { res.status(400).json({ message: errors.array()[0].msg }); return false }
  return true
}

/** GET /api/pt-plans — active PT plan catalog for this gym */
router.get('/', protect, async (req, res, next) => {
  try {
    const plans = await PTPlan.find({ gymId: req.gymId, isActive: true })
      .populate('trainerId', 'name')
      .sort({ fee: 1 })
    res.json(plans)
  } catch (err) { next(err) }
})

router.post('/', protect, permit('ptplans.manage'),
  [
    body('name').notEmpty().withMessage('Plan name required'),
    body('numberOfClasses').isInt({ min: 1 }).withMessage('Number of classes required'),
    body('durationDays').isInt({ min: 1 }).withMessage('Duration in days required'),
    body('fee').isFloat({ min: 0 }).withMessage('Fee required'),
    body('taxRate').optional({ values: 'falsy' }).custom((v) => GST_RATES.includes(Number(v))).withMessage(`GST rate must be one of ${GST_RATES.join(', ')}%`),
  ],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const { name, description, numberOfClasses, durationDays, fee, target, trainerId, taxRate } = req.body
      const type = parsePlanType(req.body.planType, req.body.maxMembers)
      if (type.error) return res.status(400).json({ message: type.error })
      const plan = await PTPlan.create({
        gymId: req.gymId, name, description, ...type,
        numberOfClasses: Number(numberOfClasses),
        durationDays: Number(durationDays),
        fee: Number(fee),
        // 0% is a real choice (exempt); only a blank value falls back to the default.
        taxRate: taxRate === undefined || taxRate === null || taxRate === '' ? DEFAULT_GST_RATE : Number(taxRate),
        target: target || '',
        trainerId: trainerId || undefined,
      })
      await plan.populate('trainerId', 'name')
      res.status(201).json(plan)
    } catch (err) { next(err) }
  }
)

router.patch('/:id', protect, permit('ptplans.manage'), async (req, res, next) => {
  try {
    const allowed = ['name', 'description', 'numberOfClasses', 'durationDays', 'fee', 'taxRate', 'target', 'trainerId', 'isActive']
    const updates = {}
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k] })
    if (req.body.planType !== undefined || req.body.maxMembers !== undefined) {
      const existing = await PTPlan.findOne({ _id: req.params.id, gymId: req.gymId }).select('planType maxMembers')
      if (!existing) return res.status(404).json({ message: 'PT plan not found' })
      const type = parsePlanType(req.body.planType ?? existing.planType, req.body.maxMembers ?? existing.maxMembers)
      if (type.error) return res.status(400).json({ message: type.error })
      Object.assign(updates, type)
    }
    if (updates.taxRate !== undefined) {
      updates.taxRate = Number(updates.taxRate)
      if (!GST_RATES.includes(updates.taxRate)) return res.status(400).json({ message: `GST rate must be one of ${GST_RATES.join(', ')}%` })
    }
    // The edit form sends an empty trainer when none is chosen. That means "no default trainer" — it must clear the
    // field, not be cast as an id (which failed the whole save with a "couldn't find" error).
    const clearTrainer = 'trainerId' in updates && !updates.trainerId
    if (clearTrainer) delete updates.trainerId
    const plan = await PTPlan.findOneAndUpdate(
      { _id: req.params.id, gymId: req.gymId },
      { $set: updates, ...(clearTrainer ? { $unset: { trainerId: '' } } : {}) },
      { new: true, runValidators: true }
    ).populate('trainerId', 'name')
    if (!plan) return res.status(404).json({ message: 'PT plan not found' })
    res.json(plan)
  } catch (err) { next(err) }
})

router.delete('/:id', protect, permit('ptplans.manage'), async (req, res, next) => {
  try {
    await PTPlan.findOneAndUpdate({ _id: req.params.id, gymId: req.gymId }, { isActive: false })
    res.json({ message: 'PT plan deactivated' })
  } catch (err) { next(err) }
})

export default router
