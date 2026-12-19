import { Router } from 'express'
import { body, validationResult } from 'express-validator'
import MembershipPlan from '../models/MembershipPlan.js'
import { protect } from '../middleware/auth.js'
import { permit } from '../services/permissions.service.js'
import { GST_RATES, DEFAULT_GST_RATE } from '../utils/tax.js'
import { approxDurationDays } from '../utils/planDuration.js'

const router = Router()

function validate(req, res) {
  const errors = validationResult(req)
  if (!errors.isEmpty()) { res.status(400).json({ message: errors.array()[0].msg }); return false }
  return true
}

router.get('/', protect, async (req, res, next) => {
  try {
    const plans = await MembershipPlan.find({ gymId: req.gymId, isActive: true }).sort({ price: 1 })
    res.json(plans)
  } catch (err) { next(err) }
})

router.post('/', protect, permit('plans.manage'),
  [
    body('name').notEmpty().withMessage('Plan name required'),
    body('durationValue').isInt({ min: 1 }).withMessage('Duration value required'),
    body('durationUnit').optional().isIn(['days', 'months']).withMessage('Duration unit must be days or months'),
    body('price').isFloat({ min: 0 }).withMessage('Price required'),
    body('taxRate').optional({ values: 'falsy' }).custom((v) => GST_RATES.includes(Number(v))).withMessage(`GST rate must be one of ${GST_RATES.join(', ')}%`),
  ],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const { name, description, durationValue, durationUnit, price, sessionsIncluded, taxRate } = req.body
      const plan = await MembershipPlan.create({
        gymId: req.gymId, name, description,
        durationValue: Number(durationValue),
        durationUnit: durationUnit || 'days',
        price: Number(price),
        // 0 is a real choice (exempt) — only a missing value falls back to the default.
        taxRate: taxRate === undefined || taxRate === null || taxRate === '' ? DEFAULT_GST_RATE : Number(taxRate),
        sessionsIncluded: Number(sessionsIncluded) || 0,
      })
      res.status(201).json(plan)
    } catch (err) { next(err) }
  }
)

router.patch('/:id', protect, permit('plans.manage'), async (req, res, next) => {
  try {
    const allowed = ['name','description','durationValue','durationUnit','price','sessionsIncluded','isActive','taxRate']
    const updates = {}
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k] })
    if (updates.taxRate !== undefined) {
      updates.taxRate = Number(updates.taxRate)
      if (!GST_RATES.includes(updates.taxRate)) return res.status(400).json({ message: `GST rate must be one of ${GST_RATES.join(', ')}%` })
    }

    // findOneAndUpdate bypasses document middleware, so recompute the
    // legacy display field ourselves whenever duration inputs change.
    if (updates.durationValue !== undefined || updates.durationUnit !== undefined) {
      const existing = await MembershipPlan.findOne({ _id: req.params.id, gymId: req.gymId })
      if (!existing) return res.status(404).json({ message: 'Plan not found' })
      const unit  = updates.durationUnit  ?? existing.durationUnit
      const value = updates.durationValue ?? existing.durationValue
      updates.durationDays = approxDurationDays(unit, value)
    }

    const plan = await MembershipPlan.findOneAndUpdate({ _id: req.params.id, gymId: req.gymId }, updates, { new: true, runValidators: true })
    if (!plan) return res.status(404).json({ message: 'Plan not found' })
    res.json(plan)
  } catch (err) { next(err) }
})

// POST /api/plans/gst/bulk — switch every active plan from one GST rate to another (e.g. the old 18% default → 5%).
// Past invoices are never changed: each keeps the rate it was issued with.
router.post('/gst/bulk', protect, permit('plans.manage'), async (req, res, next) => {
  try {
    const from = Number(req.body?.from), to = Number(req.body?.to)
    if (!GST_RATES.includes(from) || !GST_RATES.includes(to) || from === to) return res.status(400).json({ message: 'Choose two different GST rates.' })
    const r = await MembershipPlan.updateMany({ gymId: req.gymId, isActive: true, taxRate: from }, { $set: { taxRate: to } })
    res.json({ updated: r.modifiedCount ?? r.nModified ?? 0, from, to })
  } catch (err) { next(err) }
})

router.delete('/:id', protect, permit('plans.manage'), async (req, res, next) => {
  try {
    await MembershipPlan.findOneAndUpdate({ _id: req.params.id, gymId: req.gymId }, { isActive: false })
    res.json({ message: 'Plan deactivated' })
  } catch (err) { next(err) }
})

export default router
