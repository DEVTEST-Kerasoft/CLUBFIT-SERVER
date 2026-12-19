import { Router } from 'express'
import { body, validationResult } from 'express-validator'
import Member from '../models/Member.js'
import MembershipPlan from '../models/MembershipPlan.js'
import Invoice from '../models/Invoice.js'
import MemberAuth from '../models/MemberAuth.js'
import bcrypt from 'bcryptjs'
import { personClauses } from '../utils/search.js'
import { protect, authorize } from '../middleware/auth.js'
import { permit } from '../services/permissions.service.js'
import { priceInvoice, parseRoundOff } from '../utils/pricing.js'
import { DEFAULT_GST_RATE } from '../utils/tax.js'
import { resolveDiscount, recordRedemption } from '../services/coupon.service.js'
import { getReferralSettings, findReferrer, generateReferralCode } from '../services/referral.service.js'
import { freezeMembership, resumeMembership } from '../services/membershipFreeze.service.js'
import { sendWelcomeEmail } from '../services/email.service.js'
import { resolveGymSender } from '../utils/gymEmailSender.js'
import { sendPushToMember } from '../services/pushNotification.service.js'
import { addPlanDuration } from '../utils/planDuration.js'
import { findActiveMemberByPhone, duplicatePhoneMessage, findActiveMemberByEmail, duplicateEmailMessage } from '../services/memberIdentity.service.js'
import { isTenDigitPhone, PHONE_RULE_MESSAGE, isValidEmail, EMAIL_RULE_MESSAGE, phoneKey, digitsOf } from '../utils/identity.js'
import { renewalPeriod, statusForExpiry } from '../utils/membershipDates.js'
import { fmtDate } from '../utils/dateFormat.js'
import { emailKindOn } from '../utils/notifyChannels.js'
import { sendWelcomeWA } from '../services/whatsapp.service.js'
import { setMemberConsent } from '../services/whatsappConsent.service.js'

const router = Router()

function validate(req, res) {
  const errors = validationResult(req)
  if (!errors.isEmpty()) { res.status(400).json({ message: errors.array()[0].msg }); return false }
  return true
}

/**
 * Build invoice payload — tax extracted from the (possibly discounted)
 * tax-inclusive price. `discount` = { discountAmount, couponId, couponCode }
 * from resolveDiscount(); omit for no discount.
 */
function buildInvoicePayload(gymId, memberId, plan, invoiceDate, discount = {}, roundOff = 0) {
  const taxRate = plan.taxRate ?? DEFAULT_GST_RATE
  const { listAmount, discountAmount, roundOffAmount, baseAmount, taxAmount, totalAmount } =
    priceInvoice(plan.price, taxRate, discount.discountAmount || 0, roundOff)
  return {
    gymId, memberId,
    planId: plan._id,
    listAmount, discountAmount, roundOffAmount,
    ...(discountAmount > 0 ? { couponId: discount.couponId, couponCode: discount.couponCode } : {}),
    baseAmount,
    taxRate,
    taxAmount,
    totalAmount,
    status: 'pending',
    dueDate: invoiceDate || new Date(),
    // Mongoose's `timestamps` option only auto-sets createdAt when it's
    // not already present on the doc — passing it here lets a backdated
    // (or future-dated) enrolment show that same date as the invoice date,
    // instead of always showing "today".
    ...(invoiceDate ? { createdAt: invoiceDate } : {}),
  }
}

/**
 * Notifications fired when staff enrol or renew a member.
 *
 * Email: ONLY the welcome email, and only on first enrolment. The invoice email is NOT sent
 * here — a new invoice is unpaid, so the member gets their invoice/receipt email (and WhatsApp
 * receipt) automatically the moment it is marked paid, in fulfillInvoicePayment(). That holds for
 * renewals too: nothing is emailed at renewal time; the receipt follows payment.
 *
 * Fire-and-forget (.catch) so a delivery failure never breaks the API response.
 */
async function fireEnrolmentNotifications({ member, invoice, plan, gymId, isRenewal = false }) {
  // Push notification — independent of whether the member has an email on
  // file; it works off the member's browser subscription instead. Wording says
  // "due" because the invoice is unpaid at this point.
  sendPushToMember(member._id, {
    title: isRenewal ? 'Membership renewed 🎉' : 'Invoice ready',
    body: isRenewal
      ? `Your "${plan.name}" membership was renewed. Invoice: ₹${invoice.totalAmount.toLocaleString('en-IN')} due`
      : `New invoice for "${plan.name}" — ₹${invoice.totalAmount.toLocaleString('en-IN')}`,
    url: '/billing',
    tag: 'invoice',
  }).catch((e) => console.error('[push] Invoice notification failed:', e.message))

  if (isRenewal || !member.email) return   // welcome email is for first enrolment, and needs an address

  // Resolve gym's own sender address + branding (falls back to platform defaults if not set)
  const { from, replyTo, gymName, logo, emailSignature, emailFooterText, welcomeEmailBody, emailNotifications } = await resolveGymSender(gymId)
  if (!emailKindOn(emailNotifications, 'welcome')) return   // switched off in Settings

  sendWelcomeEmail({
    to: member.email, from, replyTo, logo, emailSignature, emailFooterText, welcomeEmailBody,
    memberName: member.name,
    gymName, planName: plan.name, expiryDate: fmtDate(member.membershipExpiryDate),
  }).catch((e) => console.error('[email] Welcome email failed:', e.message))
}

/**
 * Give a newly-created member a starting member-portal PIN: the last 4 digits
 * of the phone number entered at enrolment. Staff can still override it via
 * the existing "Set PIN" flow, and members can change it themselves from
 * Profile — this only provides a sensible default so they can log in straight
 * away.
 *
 * Never throws: failing to create the PIN must not roll back or fail an
 * otherwise-successful enrolment (staff can still use "Set PIN" afterwards).
 * Skipped when the phone has fewer than 4 digits, or when a MemberAuth
 * record already exists for this member / phone (never overwrites a PIN).
 */
async function createDefaultMemberPin(member) {
  try {
    const digits = String(member.phone || '').replace(/\D/g, '')
    if (digits.length < 4) return false
    const pin = digits.slice(-4)

    const existing = await MemberAuth.findOne({
      gymId: member.gymId,
      $or: [{ memberId: member._id }, { phone: member.phone }],
    })
    if (existing) {
      if (String(existing.memberId) === String(member._id)) return false
      // Same number, different member: only an ARCHIVED member's leftover login may be replaced.
      const owner = await Member.findById(existing.memberId).select('isActive')
      if (owner && owner.isActive !== false) return false
      await MemberAuth.deleteOne({ _id: existing._id })
    }

    await MemberAuth.create({
      gymId: member.gymId,
      memberId: member._id,
      phone: member.phone,
      email: member.email,
      pinHash: await bcrypt.hash(pin, 10),
      isActive: true,
    })
    return true
  } catch (e) {
    console.error('[member] Default PIN creation failed:', e.message)
    return false
  }
}

// GET /api/members
router.get('/', protect, async (req, res, next) => {
  try {
    const { search, status, page = 1, limit = 20, expiringInDays } = req.query
    const filter = { gymId: req.gymId, isActive: true }
    if (status) filter.membershipStatus = status
    if (search) {
      // Escaped + phone-aware (typing "+91 98765 43210" or "(" no longer breaks the search)
      const or = personClauses(search)
      if (or.length) filter.$or = or
    }
    if (expiringInDays) {
      const future = new Date()
      future.setDate(future.getDate() + Number(expiringInDays))
      filter.membershipExpiryDate = { $lte: future, $gte: new Date() }
    }

    const [members, total] = await Promise.all([
      Member.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(Number(limit))
        .populate('currentPlanId', 'name price taxRate taxInclusive durationDays durationUnit durationValue')
        .populate('assignedTrainerId', 'name'),
      Member.countDocuments(filter),
    ])
    res.json({ members, total, page: Number(page), pages: Math.ceil(total / limit) })
  } catch (err) { next(err) }
})

// GET /api/members/:id
// GET /api/members/check-phone?phone=...&excludeId=... — live warning while typing in the add/edit form
router.get('/check-phone', protect, async (req, res, next) => {
  try {
    const phone = String(req.query.phone || '')
    if (digitsOf(phone).length < 10 && /^\d*$/.test(phone.trim())) return res.json({ available: true, incomplete: true }) // still typing
    if (!isTenDigitPhone(phone)) return res.json({ available: false, valid: false, message: PHONE_RULE_MESSAGE })
    const excludeId = /^[a-f0-9]{24}$/.test(String(req.query.excludeId || '')) ? req.query.excludeId : undefined
    const dup = await findActiveMemberByPhone(req.gymId, phone, excludeId)
    res.json(dup
      ? { available: false, valid: true, message: duplicatePhoneMessage(dup), member: { _id: dup._id, name: dup.name } }
      : { available: true, valid: true })
  } catch (err) { next(err) }
})

// GET /api/members/check-email?email=...&excludeId=... — live warning while typing in the add/edit form
router.get('/check-email', protect, async (req, res, next) => {
  try {
    const email = String(req.query.email || '').trim()
    if (!email) return res.json({ available: true, empty: true })
    if (!isValidEmail(email)) return res.json({ available: true, incomplete: true }) // still typing; format is enforced on save
    const excludeId = /^[a-f0-9]{24}$/.test(String(req.query.excludeId || '')) ? req.query.excludeId : undefined
    const dup = await findActiveMemberByEmail(req.gymId, email, excludeId)
    res.json(dup
      ? { available: false, message: duplicateEmailMessage(dup), member: { _id: dup._id, name: dup.name } }
      : { available: true })
  } catch (err) { next(err) }
})

router.get('/:id', protect, async (req, res, next) => {
  try {
    const member = await Member.findOne({ _id: req.params.id, gymId: req.gymId })
      .populate('currentPlanId assignedTrainerId', 'name price taxRate taxInclusive durationDays durationUnit durationValue')
    if (!member) return res.status(404).json({ message: 'Member not found' })
    res.json(member)
  } catch (err) { next(err) }
})

// POST /api/members — enrol new member
router.post('/',
  protect,
  permit('members.enrol'),
  [
    body('name').notEmpty().withMessage('Name required'),
    body('phone').notEmpty().withMessage('Phone required'),
    body('planId').notEmpty().withMessage('Membership plan required'),
  ],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const { name, phone, email, dob, age, gender, height, planId, assignedTrainerId, source, emergencyContact, healthNotes, membershipStartDate, membershipExpiryDate, couponCode, referralCode, whatsappOptIn, roundOff: roundOffRaw } = req.body
      // One active member per phone number. Checked before anything is created, with a message
      // that names the existing member so staff can see at a glance who it is.
      if (!isTenDigitPhone(phone)) {
        return res.status(400).json({ message: PHONE_RULE_MESSAGE, fields: { phone: PHONE_RULE_MESSAGE } })
      }
      const duplicate = await findActiveMemberByPhone(req.gymId, phone)
      if (duplicate) {
        const message = duplicatePhoneMessage(duplicate)
        return res.status(409).json({ message, fields: { phone: message }, existingMember: { _id: duplicate._id, name: duplicate.name } })
      }
      // Email is optional, but when given it must look right and belong to this member alone.
      if (email) {
        if (!isValidEmail(email)) return res.status(400).json({ message: EMAIL_RULE_MESSAGE, fields: { email: EMAIL_RULE_MESSAGE } })
        const emailOwner = await findActiveMemberByEmail(req.gymId, email)
        if (emailOwner) {
          const message = duplicateEmailMessage(emailOwner)
          return res.status(409).json({ message, fields: { email: message }, existingMember: { _id: emailOwner._id, name: emailOwner.name } })
        }
      }

      const plan = await MembershipPlan.findOne({ _id: planId, gymId: req.gymId })
      if (!plan) return res.status(404).json({ message: 'Plan not found' })

      // Admin can back-date or future-date the membership start — defaults
      // to today when not provided.
      const startDate = membershipStartDate ? new Date(membershipStartDate) : new Date()
      // Expiry comes from the plan unless staff typed their own date in the form.
      const expiryDate = membershipExpiryDate ? new Date(membershipExpiryDate) : addPlanDuration(startDate, plan)
      if (Number.isNaN(startDate.getTime()) || Number.isNaN(expiryDate.getTime())) {
        return res.status(400).json({ message: 'Enter a valid membership date' })
      }
      if (expiryDate < startDate) {
        return res.status(400).json({ message: 'Expiry date can\u2019t be before the start date', fields: { membershipExpiryDate: 'Before start date' } })
      }

      // Referral: a friend's code gives this member a first-invoice discount
      // and (once they pay) rewards the referrer. Wrong codes are rejected
      // loudly rather than silently ignored — staff are typing it in front
      // of the customer and should know it didn't take.
      let referrer = null
      let referralPercent = 0
      if (referralCode && String(referralCode).trim()) {
        const settings = await getReferralSettings(req.gymId)
        if (!settings.enabled) return res.status(400).json({ message: 'The referral programme isn\u2019t switched on for this gym' })
        referrer = await findReferrer(req.gymId, referralCode)
        if (!referrer) return res.status(400).json({ message: 'That referral code isn\u2019t valid' })
        const digits = (v) => String(v || '').replace(/\D/g, '').slice(-10)
        if (digits(referrer.phone) === digits(phone)) {
          return res.status(400).json({ message: 'A member can\u2019t refer themselves' })
        }
        referralPercent = settings.refereeDiscountPercent
      }

      // Coupon and referral discounts don't stack — the larger one wins.
      const discount = await resolveDiscount({
        gymId: req.gymId, couponCode, referralPercent,
        amount: plan.price, type: 'membership', planId: plan._id,
      })

      // "Round off": an extra rupee discount given at the bill desk, on top of the coupon / referral discount.
      const ro = parseRoundOff(roundOffRaw, plan.price - (discount.discountAmount || 0))
      if (ro.error) return res.status(400).json({ message: ro.error, fields: { roundOff: ro.error } })

      const member = await Member.create({
        gymId: req.gymId, name, phone, email, dob, age, gender, height,
        currentPlanId: plan._id,
        // A back-dated start can mean the period has already ended — don't store that as 'active'.
        membershipStatus: statusForExpiry(expiryDate), joinDate: startDate,
        membershipStartDate: startDate, membershipExpiryDate: expiryDate,
        assignedTrainerId, source: referrer ? 'referral' : (source || 'walk-in'),
        referredBy: referrer?._id,
        referralCode: await generateReferralCode(req.gymId),
        emergencyContact, healthNotes,
      })

      const invoice = await Invoice.create(buildInvoicePayload(req.gymId, member._id, plan, startDate, discount, ro.value))
      await recordRedemption({
        gymId: req.gymId, couponId: discount.couponId, memberId: member._id,
        invoiceId: invoice._id, discountAmount: discount.discountAmount,
      })

      // Default member-portal PIN = last 4 digits of the phone number.
      await createDefaultMemberPin(member)

      // WhatsApp consent, only when staff ticked the box (the member agreed at the desk).
      // Unticked = not opted in; the member can still switch it on in the app or reply START.
      if (whatsappOptIn === true) {
        const { member: consented } = await setMemberConsent({
          memberId: member._id, gymId: req.gymId, optedIn: true, source: 'enrolment', by: req.user?._id,
        })
        if (consented) member.whatsapp = consented.whatsapp
      }
      sendWelcomeWA({ member, planName: plan.name, expiryDate: fmtDate(expiryDate) })
        .catch((e) => console.error('[whatsapp] welcome failed:', e.message))

      // Welcome email only (non-blocking; skipped when the member has no email). The invoice
      // email follows when the invoice is paid.
      fireEnrolmentNotifications({ member, invoice, plan, gymId: req.gymId, isRenewal: false })
        .catch((e) => console.error('[email] Enrolment notifications failed:', e.message))

      res.status(201).json({ member, invoice })
    } catch (err) { next(err) }
  }
)

// PATCH /api/members/:id
router.patch('/:id', protect, permit('members.manage'), async (req, res, next) => {
  try {
    const allowed = ['name', 'phone', 'email', 'dob', 'age', 'gender', 'height', 'photo', 'emergencyContact', 'healthNotes', 'assignedTrainerId', 'membershipStatus', 'source', 'membershipStartDate', 'membershipExpiryDate', 'currentPlanId']
    const updates = {}
    allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k] })

    const current = await Member.findOne({ _id: req.params.id, gymId: req.gymId }).select('currentPlanId membershipStatus membershipStartDate membershipExpiryDate')
    if (!current) return res.status(404).json({ message: 'Member not found' })

    for (const k of ['membershipStartDate', 'membershipExpiryDate']) {
      if (updates[k] !== undefined && Number.isNaN(new Date(updates[k]).getTime())) {
        return res.status(400).json({ message: 'Enter a valid membership date', fields: { [k]: 'Invalid date' } })
      }
    }

    // Choosing a different plan works out the expiry from the plan's duration (counted from the start date).
    // Staff can still set the start / expiry dates themselves: a date sent with the request always wins.
    if (updates.currentPlanId) {
      const plan = await MembershipPlan.findOne({ _id: updates.currentPlanId, gymId: req.gymId })
      if (!plan) return res.status(404).json({ message: 'Plan not found' })
      const planChanged = String(current.currentPlanId || '') !== String(updates.currentPlanId)
      if (planChanged && updates.membershipExpiryDate === undefined) {
        const start = updates.membershipStartDate ?? current.membershipStartDate ?? new Date()
        if (updates.membershipStartDate === undefined && !current.membershipStartDate) updates.membershipStartDate = start
        updates.membershipExpiryDate = addPlanDuration(start, plan)
      }
    }

    const nextStart = updates.membershipStartDate ?? current.membershipStartDate
    const nextExpiry = updates.membershipExpiryDate ?? current.membershipExpiryDate
    if (nextStart && nextExpiry && new Date(nextExpiry) < new Date(nextStart)) {
      return res.status(400).json({ message: 'Expiry date can\u2019t be before the start date', fields: { membershipExpiryDate: 'Before start date' } })
    }

    // The status follows the expiry date. The nightly job marks lapsed memberships 'expired' but nothing
    // used to bring them back, so a corrected expiry left the member stuck on "expired". On hold or cancelled
    // stay as they are, and a status staff send explicitly is respected.
    if (updates.membershipExpiryDate !== undefined && updates.membershipStatus === undefined
        && ['active', 'expired'].includes(current.membershipStatus)) {
      updates.membershipStatus = statusForExpiry(updates.membershipExpiryDate)
    }

    let phoneChanged = false
    // A number saved before the 10-digit rule (e.g. "+91 98765 43210") may be left as it is; anything
    // typed or changed now has to be exactly 10 digits.
    const existing = (updates.phone !== undefined || updates.email) ? await Member.findOne({ _id: req.params.id, gymId: req.gymId }).select('phone email') : null
    if (updates.phone !== undefined) {
      if (!isTenDigitPhone(updates.phone) && !(existing && updates.phone === existing.phone)) {
        return res.status(400).json({ message: PHONE_RULE_MESSAGE, fields: { phone: PHONE_RULE_MESSAGE } })
      }
      const duplicate = await findActiveMemberByPhone(req.gymId, updates.phone, req.params.id)
      if (duplicate) {
        const message = duplicatePhoneMessage(duplicate)
        return res.status(409).json({ message, fields: { phone: message }, existingMember: { _id: duplicate._id, name: duplicate.name } })
      }
      const before = await Member.findOne({ _id: req.params.id, gymId: req.gymId }).select('phone')
      phoneChanged = !!before && phoneKey(before.phone) !== phoneKey(updates.phone)
    }

    if (updates.email) {
      const unchangedLegacy = existing && String(existing.email || '') === String(updates.email).trim().toLowerCase()
      if (!isValidEmail(updates.email) && !unchangedLegacy) {
        return res.status(400).json({ message: EMAIL_RULE_MESSAGE, fields: { email: EMAIL_RULE_MESSAGE } })
      }
      const emailOwner = await findActiveMemberByEmail(req.gymId, updates.email, req.params.id)
      if (emailOwner) {
        const message = duplicateEmailMessage(emailOwner)
        return res.status(409).json({ message, fields: { email: message }, existingMember: { _id: emailOwner._id, name: emailOwner.name } })
      }
    }

    const member = await Member.findOneAndUpdate(
      { _id: req.params.id, gymId: req.gymId },
      updates,
      { new: true, runValidators: true }
    ).populate('currentPlanId assignedTrainerId', 'name price taxRate taxInclusive durationDays durationUnit durationValue')
    if (!member) return res.status(404).json({ message: 'Member not found' })

    // WhatsApp consent is recorded separately (with who/when/how) rather than as a plain field.
    if (typeof req.body.whatsappOptIn === 'boolean') {
      const { member: consented } = await setMemberConsent({
        memberId: member._id, gymId: req.gymId, optedIn: req.body.whatsappOptIn, source: 'admin', by: req.user?._id,
      })
      if (consented) member.whatsapp = consented.whatsapp
    } else if (phoneChanged && member.whatsapp?.optedIn) {
      // Consent belongs to a number. A new number may be someone else's, so it starts un-opted-in.
      const { member: reset } = await setMemberConsent({
        memberId: member._id, gymId: req.gymId, optedIn: false, source: 'admin', by: req.user?._id,
      })
      if (reset) member.whatsapp = reset.whatsapp
    }
    res.json(member)
  } catch (err) { next(err) }
})

// POST /api/members/:id/renew
router.post('/:id/renew', protect, permit('members.enrol'), async (req, res, next) => {
  try {
    const { planId, startDate, couponCode, roundOff: roundOffRaw } = req.body
    const member = await Member.findOne({ _id: req.params.id, gymId: req.gymId })
    if (!member) return res.status(404).json({ message: 'Member not found' })

    // Renewing while on hold: end the hold first so the frozen days are
    // added back before the renewal extends from the corrected expiry.
    if (member.membershipStatus === 'paused') await resumeMembership(member, { by: req.user?._id })

    const plan = await MembershipPlan.findOne({ _id: planId || member.currentPlanId, gymId: req.gymId })
    if (!plan) return res.status(404).json({ message: 'Plan not found' })

    // If the admin explicitly picked a start date (any date — past or
    // future), always base the new expiry off that. Otherwise fall back to
    // the normal "extend from current expiry, or from today if already
    // lapsed" behaviour.
    const period = renewalPeriod({
      explicitStart: startDate, status: member.membershipStatus,
      expiry: member.membershipExpiryDate, existingStart: member.membershipStartDate,
    })
    const base = period.base
    const newExpiry = addPlanDuration(base, plan)

    // Validate the coupon before touching the member, so a bad code can't
    // leave a half-renewed membership behind.
    const discount = await resolveDiscount({
      gymId: req.gymId, memberId: member._id, couponCode,
      amount: plan.price, type: 'membership', planId: plan._id,
    })
    const ro = parseRoundOff(roundOffRaw, plan.price - (discount.discountAmount || 0))
    if (ro.error) return res.status(400).json({ message: ro.error, fields: { roundOff: ro.error } })

    member.currentPlanId = plan._id
    member.membershipStatus = 'active'
    member.membershipStartDate = period.start // unchanged when extending a running membership; moves when a new period begins
    member.membershipExpiryDate = newExpiry
    await member.save()

    const invoice = await Invoice.create(buildInvoicePayload(req.gymId, member._id, plan, undefined, discount, ro.value))
    await recordRedemption({
      gymId: req.gymId, couponId: discount.couponId, memberId: member._id,
      invoiceId: invoice._id, discountAmount: discount.discountAmount,
    })

    // No email at renewal: the invoice/receipt email goes out automatically once it is paid.
    fireEnrolmentNotifications({ member, invoice, plan, gymId: req.gymId, isRenewal: true })
      .catch((e) => console.error('[push] Renewal notification failed:', e.message))

    res.json({ member, invoice })
  } catch (err) { next(err) }
})

// POST /api/members/:id/freeze — put an active membership on hold
// Body: { endDate?: ISO date (planned auto-resume), reason?: string, fee?: number (tax-inclusive ₹) }
router.post('/:id/freeze', protect, permit('members.hold'), async (req, res, next) => {
  try {
    const member = await Member.findOne({ _id: req.params.id, gymId: req.gymId })
    if (!member) return res.status(404).json({ message: 'Member not found' })
    const { endDate, reason, fee } = req.body
    const { feeInvoice } = await freezeMembership(member, { endDate, reason, fee, by: req.user?._id })
    res.json({ member, feeInvoice })
  } catch (err) { next(err) }
})

// POST /api/members/:id/unfreeze — resume now; the days spent on hold are added to the expiry
router.post('/:id/unfreeze', protect, permit('members.hold'), async (req, res, next) => {
  try {
    const member = await Member.findOne({ _id: req.params.id, gymId: req.gymId })
    if (!member) return res.status(404).json({ message: 'Member not found' })
    const { days } = await resumeMembership(member, { by: req.user?._id })
    res.json({ member, daysAdded: days })
  } catch (err) { next(err) }
})

// DELETE /api/members/:id — soft delete
router.delete('/:id', protect, permit('members.manage'), async (req, res, next) => {
  try {
    const archived = await Member.findOneAndUpdate({ _id: req.params.id, gymId: req.gymId }, { isActive: false })
    // An archived member must not be able to log in, and their login must not block the number being reused.
    if (archived) await MemberAuth.deleteOne({ memberId: archived._id })
    res.json({ message: 'Member archived' })
  } catch (err) { next(err) }
})

export default router