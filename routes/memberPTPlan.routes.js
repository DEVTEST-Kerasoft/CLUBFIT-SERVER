import { getTrainerCommissionPercent } from '../services/ptEarnings.service.js'
import { Router } from 'express'
import { body, validationResult } from 'express-validator'
import MemberPTPlan from '../models/MemberPTPlan.js'
import PTPlan from '../models/PTPlan.js'
import { protect, authorize } from '../middleware/auth.js'
import { permit } from '../services/permissions.service.js'
import Invoice from '../models/Invoice.js'
import { syncMemberPTPlans } from '../services/ptPlanSync.service.js'
import { syncPTPlanSharingSafe } from '../services/ptPlanSharing.service.js'
import { assignPTPlanWithInvoice, assignGroupPTPlan } from '../services/ptPlanAssignment.service.js'
import Member from '../models/Member.js'
import { istDateKey, istDateTime, istEndOfDay, istAddDays, todayISTKey } from '../utils/dateIST.js'

const router = Router()

function validate(req, res) {
  const errors = validationResult(req)
  if (!errors.isEmpty()) { res.status(400).json({ message: errors.array()[0].msg }); return false }
  return true
}

/** GET /api/member-pt-plans?memberId=... — assignments (optionally filtered to one member) */
router.get('/', protect, async (req, res, next) => {
  try {
    const filter = { gymId: req.gymId }
    if (req.query.memberId) filter.memberId = req.query.memberId
    if (req.query.status) filter.status = req.query.status
    const assignments = await MemberPTPlan.find(filter)
      .populate('memberId', 'name phone photo')
      .populate('trainerId', 'name')
      .sort({ createdAt: -1 })
      .limit(Number(req.query.limit) || 200)
    res.json(assignments)
  } catch (err) { next(err) }
})

const PICK_MEMBER = 'name phone email photo whatsapp.optedIn'

/** Sends the assignment (as before) plus the `invoice` that was issued for it. */
async function respondWithAssignment(res, assignment, invoice, status = 201) {
  await assignment.populate('memberId', PICK_MEMBER)
  await assignment.populate('trainerId', 'name')
  res.status(status).json({ ...assignment.toJSON(), invoice: invoice ? invoice.toJSON() : null })
}

/**
 * POST /api/member-pt-plans — assign a catalog PT plan to a member.
 * Also issues the invoice (pending); the receipt email goes out when it is paid.
 */
router.post('/', protect, permit('pt.assign'),
  [
    body('ptPlanId').notEmpty().withMessage('PT plan required'),
    body().custom((b) => !!b.memberId || (Array.isArray(b.memberIds) && b.memberIds.length > 0)).withMessage('Member required'),
  ],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const { ptPlanId, trainerId, startDate } = req.body
      const template = await PTPlan.findOne({ _id: ptPlanId, gymId: req.gymId })
      if (!template) return res.status(404).json({ message: 'PT plan not found' })
      // A plan without a default trainer must be given one here — that's who the sessions and earnings belong to.
      if (!trainerId && !template.trainerId) return res.status(400).json({ message: 'This plan has no default trainer — choose the trainer for this member.' })

      // Couple / group plan: several members at once, billed together or split.
      if (template.planType === 'couple' || template.planType === 'group') {
        const ids = [...new Set((Array.isArray(req.body.memberIds) ? req.body.memberIds : [req.body.memberId]).filter(Boolean).map(String))]
        const max = template.planType === 'couple' ? 2 : template.maxMembers
        if (template.planType === 'couple' && ids.length !== 2) return res.status(400).json({ message: 'A couple plan needs exactly 2 members.' })
        if (ids.length < 2) return res.status(400).json({ message: 'A group plan needs at least 2 members.' })
        if (ids.length > max) return res.status(400).json({ message: `This plan allows at most ${max} members.` })
        const billing = req.body.billing === 'split' ? 'split' : 'together'

        const found = await Member.find({ _id: { $in: ids }, gymId: req.gymId }).select('name phone email photo whatsapp.optedIn')
        if (found.length !== ids.length) return res.status(404).json({ message: 'One of the selected members was not found.' })
        const members = ids.map((id) => found.find((m) => String(m._id) === id))   // keep the order they were picked in: the first one is billed when billing together

        const result = await assignGroupPTPlan({
          gymId: req.gymId, members, template, trainerId, billing,
          startKey: startDate ? istDateKey(startDate) : todayISTKey(),
        })
        const rows = []
        for (const { assignment, invoice } of result.assignments) {
          await assignment.populate('memberId', PICK_MEMBER)
          await assignment.populate('trainerId', 'name')
          rows.push({ ...assignment.toJSON(), invoice: invoice ? invoice.toJSON() : null })
        }
        return res.status(201).json({ group: true, groupId: result.groupId, billing, assignments: rows })
      }

      const memberId = req.body.memberId || (Array.isArray(req.body.memberIds) ? req.body.memberIds[0] : undefined)
      if (Array.isArray(req.body.memberIds) && req.body.memberIds.length > 1) {
        return res.status(400).json({ message: 'This is an individual plan — assign it to one member, or use a couple / group plan.' })
      }

      const { assignment, invoice } = await assignPTPlanWithInvoice({
        gymId: req.gymId, memberId, template, trainerId,
        startKey: startDate ? istDateKey(startDate) : todayISTKey(),
      })
      await respondWithAssignment(res, assignment, invoice)
    } catch (err) { next(err) }
  }
)

/**
 * POST /api/member-pt-plans/:id/renew — buy another round of a member's PT plan.
 * Body (all optional): { ptPlanId, trainerId, startDate }. Same plan and trainer by default; starts the day
 * after the current plan ends if it is still running, otherwise today. Creates a NEW assignment and invoice
 * (the old one stays in the history), exactly like renewing a membership.
 */
router.post('/:id/renew', protect, permit('pt.assign'), async (req, res, next) => {
  try {
    const previous = await MemberPTPlan.findOne({ _id: req.params.id, gymId: req.gymId })
    if (!previous) return res.status(404).json({ message: 'Assignment not found' })
    if (previous.status === 'cancelled') return res.status(400).json({ message: 'A cancelled plan can\u2019t be renewed. Assign a new plan instead.' })

    const template = await PTPlan.findOne({ _id: req.body.ptPlanId || previous.ptPlanId, gymId: req.gymId })
    if (!template) return res.status(404).json({ message: 'PT plan not found' })

    if (template.planType === 'couple' || template.planType === 'group') {
      return res.status(400).json({ message: 'Couple and group plans are renewed by assigning the plan again with all its members.' })
    }

    const stillRunning = previous.status === 'active' && previous.expiryDate > new Date()
    const startKey = req.body.startDate
      ? istDateKey(req.body.startDate)
      : stillRunning ? istAddDays(istDateKey(previous.expiryDate), 1) : todayISTKey()

    const { assignment, invoice } = await assignPTPlanWithInvoice({
      gymId: req.gymId, memberId: previous.memberId, template,
      trainerId: req.body.trainerId || previous.trainerId, startKey,
    })
    await respondWithAssignment(res, assignment, invoice)
  } catch (err) { next(err) }
})

/** PATCH /api/member-pt-plans/:id — reassign trainer / adjust start & expiry dates */
router.patch('/:id', protect, authorize('owner', 'manager'), async (req, res, next) => {
  try {
    const allowed = ['trainerId', 'startDate', 'expiryDate', 'status']
    const updates = {}
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k] })
    // Dates come from a plain <input type="date"> (date-only string), which
    // Mongoose would otherwise cast to 00:00:00 UTC of that date — 5:30am
    // IST, not IST midnight. Anchor both ends to whole IST calendar days
    // (expiryDate through end-of-day) so a session that happened any time
    // on the expiry date still falls inside the window used for counting
    // classes used.
    if (updates.startDate) updates.startDate = istDateTime(istDateKey(updates.startDate), '00:00')
    if (updates.expiryDate) updates.expiryDate = istEndOfDay(istDateTime(istDateKey(updates.expiryDate), '00:00'))

    // A different trainer earns at their own rate from now on.
    if (updates.trainerId) updates.trainerCommissionPercent = await getTrainerCommissionPercent(req.gymId, updates.trainerId)

    const assignment = await MemberPTPlan.findOneAndUpdate({ _id: req.params.id, gymId: req.gymId }, updates, { new: true, runValidators: true })
      .populate('memberId', 'name phone photo')
      .populate('trainerId', 'name')
    if (!assignment) return res.status(404).json({ message: 'Assignment not found' })

    // Changing the window can bring previously out-of-range sessions back
    // in (or push in-range ones out), so re-derive classesUsed to match.
    // This must be awaited — the frontend uses this response directly to
    // update the progress bar, so a fire-and-forget sync here would leave
    // the caller looking at the pre-edit count until their next full reload.
    // New trainer / dates / status can start or end a live plan — keep sharing in step.
    if (updates.trainerId || updates.startDate || updates.expiryDate || updates.status) {
      await syncPTPlanSharingSafe(req.gymId, assignment.memberId._id)
    }

    let responseBody = assignment
    if (updates.startDate || updates.expiryDate || updates.status) {
      try {
        await syncMemberPTPlans(req.gymId, assignment.memberId._id)
        responseBody = await MemberPTPlan.findById(assignment._id)
          .populate('memberId', 'name phone photo')
          .populate('trainerId', 'name')
      } catch (e) {
        console.error('[pt-plan-sync] date edit failed:', e.message)
      }
    }

    res.json(responseBody)
  } catch (err) { next(err) }
})

/** DELETE /api/member-pt-plans/:id — cancel an assignment */
router.delete('/:id', protect, authorize('owner', 'manager'), async (req, res, next) => {
  try {
    const assignment = await MemberPTPlan.findOneAndUpdate(
      { _id: req.params.id, gymId: req.gymId },
      { status: 'cancelled' },
      { new: true }
    )
    if (!assignment) return res.status(404).json({ message: 'Assignment not found' })
    // An invoice nobody has paid anything toward goes with the plan. Paid / part-paid ones are left for staff
    // to settle (refund, etc.).
    // A "billed together" couple / group invoice covers everyone, so it only goes once the whole group is cancelled.
    const stillRunning = assignment.groupId
      ? await MemberPTPlan.countDocuments({ gymId: req.gymId, groupId: assignment.groupId, status: { $ne: 'cancelled' } })
      : 0
    await Invoice.updateMany(
      { gymId: req.gymId, memberPTPlanId: assignment._id, status: 'pending', ...(stillRunning ? { ptGroupBilling: { $ne: 'together' } } : {}) },
      { $set: { status: 'cancelled' } }
    )
    res.json({ message: 'PT plan cancelled' })
  } catch (err) { next(err) }
})

export default router
