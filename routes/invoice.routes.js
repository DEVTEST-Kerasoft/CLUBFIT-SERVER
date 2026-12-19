import { Router } from 'express'
import Invoice from '../models/Invoice.js'
import { protect, authorize } from '../middleware/auth.js'
import { permit } from '../services/permissions.service.js'
import Member from '../models/Member.js'
import Gym from '../models/Gym.js'
import { memberIdsMatching, containsRegex } from '../utils/search.js'
import { fulfillInvoicePayment, recordInvoicePayment, sendInvoiceReceiptEmail } from '../services/paymentFulfillment.service.js'
import { sendInvoiceWA } from '../services/whatsapp.service.js'
import { createPaymentLink, isRazorpayConfigured } from '../services/razorpay.service.js'
import { sendPaymentLinkEmail } from '../services/email.service.js'
import { resolveGymSender } from '../utils/gymEmailSender.js'
import { streamInvoicePdf } from '../services/invoicePdf.service.js'

const router = Router()

// Billing has two tabs: PT plans, and everything else (memberships, renewals and hold fees).
const typeFilter = (type) => (type === 'pt' ? { type: 'pt' } : type === 'membership' ? { type: { $ne: 'pt' } } : {})

// GET /api/invoices
router.get('/', protect, permit('billing.view'), async (req, res, next) => {
  try {
    const { memberId, status, type, search, page = 1, limit = 20 } = req.query
    const filter = { gymId: req.gymId, ...typeFilter(type) }
    if (memberId) filter.memberId = memberId
    if (status)   filter.status   = status
    // Search: the member's name / phone / email, or the invoice number
    if (search && String(search).trim()) {
      const ids = await memberIdsMatching(req.gymId, search)
      const rx = containsRegex(search)
      filter.$and = [{ $or: [{ memberId: { $in: ids || [] } }, ...(rx ? [{ invoiceNumber: rx }] : [])] }]
    }

    const [invoices, total] = await Promise.all([
      Invoice.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(Number(limit))
        .populate('memberId', 'name phone email whatsapp.optedIn')
        .populate('planId',   'name durationDays')
        .populate('ptPlanId', 'name numberOfClasses durationDays'),
      Invoice.countDocuments(filter),
    ])
    res.json({ invoices, total, page: Number(page), pages: Math.ceil(total / limit) })
  } catch (err) { next(err) }
})

// GET /api/invoices/stats/revenue — sum totalAmount (tax-inclusive)
router.get('/stats/revenue', protect, permit('revenue.view'), async (req, res, next) => {
  try {
    const months = await Invoice.aggregate([
      { $match: { gymId: req.gymId, status: 'paid', ...typeFilter(req.query.type) } },
      {
        $group: {
          _id:      { year: { $year: '$paidAt' }, month: { $month: '$paidAt' } },
          revenue:  { $sum: '$totalAmount' },   // tax-inclusive total
          taxCollected: { $sum: '$taxAmount' }, // GST portion for records
          count:    { $sum: 1 },
        },
      },
      { $sort: { '_id.year': -1, '_id.month': -1 } },
      { $limit: 12 },
    ])
    res.json(months)
  } catch (err) { next(err) }
})

// GET /api/invoices/:id
router.get('/:id', protect, permit('billing.view'), async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, gymId: req.gymId })
      .populate('memberId', 'name phone email')
      .populate('planId',   'name durationDays price taxRate')
      .populate('ptPlanId', 'name numberOfClasses durationDays fee')
    if (!invoice) return res.status(404).json({ message: 'Invoice not found' })
    res.json(invoice)
  } catch (err) { next(err) }
})

// Plain-English reasons WhatsApp didn't go out (see blockReason() in utils/whatsapp.js).
const WA_REASON = {
  not_opted_in: 'the member hasn\u2019t agreed to WhatsApp updates',
  not_configured: 'WhatsApp isn\u2019t set up yet',
  template_missing: 'the invoice WhatsApp template isn\u2019t set up yet',
  gym_disabled: 'WhatsApp is switched off in Settings',
  type_disabled: 'invoice WhatsApp messages are switched off in Settings',
  member_inactive: 'the member is inactive',
  bad_number: 'the member\u2019s phone number isn\u2019t valid',
  duplicate: 'a WhatsApp receipt was already sent for this invoice',
}

// PATCH /api/invoices/:id/mark-paid
// Body: { paymentMethod?, notes?, sendEmail?, sendWhatsapp? }
// With sendEmail / sendWhatsapp (the "Collect payment" prompt, used at the desk and in Billing) the receipt goes
// out ONLY on the ticked channels (the prompt makes staff tick at least one whenever a channel is available;
// both false = the member has neither an email nor WhatsApp consent, so nothing is sent). Without those fields
// the automatic behaviour applies: email always, WhatsApp only if the member opted in.
router.patch('/:id/mark-paid', protect, permit('billing.collect'), async (req, res, next) => {
  try {
    const { paymentMethod = 'cash', notes } = req.body
    const explicit = req.body.sendEmail !== undefined || req.body.sendWhatsapp !== undefined
    const sendEmail = req.body.sendEmail === true
    const sendWhatsapp = req.body.sendWhatsapp === true
    const invoice = await Invoice.findOne({ _id: req.params.id, gymId: req.gymId })
    if (!invoice) return res.status(404).json({ message: 'Invoice not found' })
    if (invoice.status === 'paid') return res.status(400).json({ message: 'Invoice is already paid' })

    // Covers two cases identically: an ordinary front-desk invoice (already
    // fulfilled at creation — this just records payment), and a member's
    // self-checkout invoice they abandoned online and paid in person
    // instead (not yet fulfilled — this also activates the membership/PT
    // plan, same as if they'd finished paying online).
    await fulfillInvoicePayment({
      invoiceId: invoice._id, method: paymentMethod,
      notify: explicit ? { email: false, whatsapp: false } : undefined, // explicit → sent below, on the ticked channels only
    })

    if (notes !== undefined) {
      invoice.notes = notes
      await invoice.save()
    }

    const updated = await Invoice.findById(invoice._id)
      .populate('memberId', 'name phone')
      .populate('planId',   'name durationDays')
      .populate('ptPlanId', 'name numberOfClasses durationDays')

    // Send the receipt on the channels staff ticked, and tell them how each one went.
    let notifications
    if (explicit) {
      notifications = {}
      const [member, withPlans] = await Promise.all([
        Member.findOne({ _id: invoice.memberId, gymId: req.gymId }),
        Invoice.findById(invoice._id).populate('planId', 'name').populate('ptPlanId', 'name'),
      ])
      const planName = withPlans?.planId?.name || withPlans?.ptPlanId?.name || (invoice.type === 'pt' ? 'PT plan' : 'Membership')

      if (sendEmail) {
        try {
          notifications.email = (await sendInvoiceReceiptEmail({ invoice: withPlans, member, planName }))
            ? { sent: true, to: member.email }
            : { sent: false, reason: 'this member has no email address on file' }
        } catch (e) {
          console.error('[mark-paid] email failed:', e.message)
          notifications.email = { sent: false, reason: 'the email couldn\u2019t be sent' }
        }
      }
      if (sendWhatsapp) {
        const r = await sendInvoiceWA({ member, invoice: withPlans, planName })
        notifications.whatsapp = r.sent
          ? { sent: true, to: member.phone }
          : { sent: false, reason: WA_REASON[r.reason] || 'WhatsApp couldn\u2019t send it' }
      }
    }

    res.json(notifications ? { ...updated.toObject(), notifications } : updated)
  } catch (err) { next(err) }
})

const populateInvoice = (q) => q
  .populate('memberId', 'name phone')
  .populate('planId',   'name durationDays')
  .populate('ptPlanId', 'name numberOfClasses durationDays')

// POST /api/invoices/:id/payments — record a (part) payment received at the front desk
// Body: { amount, method?, note? }. The instalment that clears the balance marks the
// invoice paid (and activates anything waiting on payment); earlier ones leave it 'partial'.
router.post('/:id/payments', protect, permit('billing.collect'), async (req, res, next) => {
  try {
    const exists = await Invoice.exists({ _id: req.params.id, gymId: req.gymId })
    if (!exists) return res.status(404).json({ message: 'Invoice not found' })

    const { amount, method = 'cash', note } = req.body
    await recordInvoicePayment({
      invoiceId: req.params.id, amount, method, note, receivedBy: req.user?._id,
    })
    res.json(await populateInvoice(Invoice.findById(req.params.id)))
  } catch (err) { next(err) }
})

/**
 * The Razorpay link for what is still owed on an invoice: reuses a still-valid link for the
 * same balance, otherwise creates (and stores) a new one. Throws Error with `.status`
 * for problems staff should see.
 */
async function getOrCreatePaymentLink(invoice, gymId) {
  const fail = (m, status = 400) => Object.assign(new Error(m), { status })
  if (!isRazorpayConfigured()) throw fail('Online payments aren\u2019t set up yet, so a payment link can\u2019t be created.', 503)
  if (!['pending', 'partial', 'overdue'].includes(invoice.status)) {
    throw fail(`This invoice is ${invoice.status} \u2014 nothing left to collect.`)
  }
  const balance = invoice.balanceDue
  if (!(balance > 0)) throw fail('Nothing left to collect on this invoice.')

  const LINK_TTL_MS = 13 * 24 * 60 * 60 * 1000 // links are created with a 14-day expiry
  const link = invoice.paymentLink
  if (link?.url && link.amount === balance && link.createdAt && Date.now() - link.createdAt.getTime() < LINK_TTL_MS) {
    return { url: link.url, amount: balance, reused: true }
  }

  const [member, gym] = await Promise.all([
    Member.findById(invoice.memberId).select('name phone email'),
    Gym.findById(gymId).select('name'),
  ])
  const created = await createPaymentLink({
    amount: balance,
    referenceId: `${invoice._id}-${Date.now().toString(36)}`,
    description: `Invoice ${invoice.invoiceNumber} - ${gym?.name || 'Gym'}`,
    customer: { name: member?.name, phone: member?.phone, email: member?.email },
    notes: { invoiceId: invoice._id.toString(), gymId: String(gymId) },
  })

  invoice.paymentLink = { id: created.id, url: created.short_url, amount: balance, createdAt: new Date() }
  await invoice.save()
  return { url: created.short_url, amount: balance }
}

const sendError = (res, err) => res.status(err.status || 500).json({ message: err.message })

// POST /api/invoices/:id/payment-link — Razorpay hosted link for the balance due,
// ready to share over WhatsApp/SMS. Reuses a still-valid link for the same balance.
router.post('/:id/payment-link', protect, permit('billing.collect'), async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, gymId: req.gymId })
    if (!invoice) return res.status(404).json({ message: 'Invoice not found' })
    res.json(await getOrCreatePaymentLink(invoice, req.gymId))
  } catch (err) { if (err.status) return sendError(res, err); next(err) }
})

// POST /api/invoices/:id/send-payment-link — emails the member the Razorpay link for the balance.
// (WhatsApp is sent from the staff member's own WhatsApp via the link above, so this is email only.)
router.post('/:id/send-payment-link', protect, permit('billing.collect'), async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, gymId: req.gymId })
      .populate('planId', 'name').populate('ptPlanId', 'name')
    if (!invoice) return res.status(404).json({ message: 'Invoice not found' })
    const member = await Member.findOne({ _id: invoice.memberId, gymId: req.gymId }).select('name phone email')
    if (!member?.email) return res.status(400).json({ message: 'This member has no email address on file.' })

    const { url, amount } = await getOrCreatePaymentLink(invoice, req.gymId)
    const { from, replyTo, gymName, logo, emailSignature, emailFooterText } = await resolveGymSender(req.gymId)
    await sendPaymentLinkEmail({
      to: member.email, from, replyTo, logo, emailSignature, emailFooterText,
      gymName, memberName: member.name,
      invoiceNumber: invoice.invoiceNumber,
      planName: invoice.planId?.name || invoice.ptPlanId?.name || 'Membership',
      amountDue: amount, totalAmount: invoice.totalAmount, paymentUrl: url,
    })
    res.json({ message: `Payment link emailed to ${member.email}`, url, amount })
  } catch (err) { if (err.status) return sendError(res, err); next(err) }
})

// POST /api/invoices/:id/resend-email — re-sends the receipt of a PAID invoice
router.post('/:id/resend-email', protect, permit('billing.collect'), async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, gymId: req.gymId })
      .populate('planId', 'name').populate('ptPlanId', 'name')
    if (!invoice) return res.status(404).json({ message: 'Invoice not found' })
    if (invoice.status !== 'paid') return res.status(400).json({ message: 'A receipt can only be sent once the invoice is paid.' })
    const member = await Member.findOne({ _id: invoice.memberId, gymId: req.gymId }).select('name email')
    if (!member?.email) return res.status(400).json({ message: 'This member has no email address on file.' })
    const planName = invoice.planId?.name || invoice.ptPlanId?.name || (invoice.type === 'pt' ? 'PT plan' : 'Membership')
    await sendInvoiceReceiptEmail({ invoice, member, planName })
    res.json({ message: `Receipt with the PDF invoice sent to ${member.email}` })
  } catch (err) { next(err) }
})

// GET /api/invoices/:id/pdf — GST invoice PDF
router.get('/:id/pdf', protect, permit('billing.view'), async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, gymId: req.gymId })
      .populate('planId', 'name').populate('ptPlanId', 'name')
    if (!invoice) return res.status(404).json({ message: 'Invoice not found' })
    const [member, gym] = await Promise.all([
      Member.findById(invoice.memberId).select('name phone email'),
      Gym.findById(req.gymId).select('name address city state phone settings.gst'),
    ])
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber || 'invoice'}.pdf"`)
    streamInvoicePdf({ invoice, member, gym }, res)
  } catch (err) { next(err) }
})

export default router
