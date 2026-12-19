import crypto from 'crypto'
import Razorpay from 'razorpay'
import Invoice from '../models/Invoice.js'
import { fulfillInvoicePayment, recordInvoicePayment } from './paymentFulfillment.service.js'

let _razorpay
function getRazorpay() {
  if (!_razorpay) {
    _razorpay = new Razorpay({
      key_id:     process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    })
  }
  return _razorpay
}

/**
 * CLUBFIT's own Razorpay account — it collects member payments for membership
 * and PT. Routes should check this before offering online payment, and
 * degrade to "pay at the front desk" if unset.
 */
export function isRazorpayConfigured() {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
}

/* ── One-time payments (member → CLUBFIT: membership & PT plan purchases) ──── */

/**
 * Creates a Razorpay Order for a single invoice payment.
 * `amount` is in rupees (as stored on Invoice.totalAmount) — converted to
 * paise here, since that's the unit Razorpay's API expects.
 */
export async function createOrder({ amount, currency = 'INR', receipt, notes = {} }) {
  return getRazorpay().orders.create({
    amount: Math.round(amount * 100),
    currency,
    receipt,
    notes,
    payment_capture: 1, // auto-capture — no separate manual capture step
  })
}

/**
 * Creates a Razorpay hosted Payment Link for an invoice's outstanding balance
 * — something the front desk can send over WhatsApp/SMS so a member can pay
 * without opening the app. `amount` is in rupees.
 *
 * The invoice id travels in `notes` so the `payment_link.paid` webhook can find
 * its way back (see handlePaymentLinkPaid). Partial payment by the customer is
 * switched off: the link is for exactly the balance due.
 */
export async function createPaymentLink({ amount, referenceId, description, customer = {}, notes = {} }) {
  // Razorpay wants an international-format contact; Indian members usually
  // store a bare 10-digit number.
  const digits = String(customer.phone || '').replace(/\D/g, '')
  const contact = digits.length === 10 ? `+91${digits}` : (digits.length > 10 ? `+${digits}` : undefined)

  return getRazorpay().paymentLink.create({
    amount: Math.round(amount * 100),
    currency: 'INR',
    accept_partial: false,
    reference_id: referenceId,           // must be unique per link, max 40 chars
    description,
    customer: {
      name: customer.name,
      ...(contact ? { contact } : {}),
      ...(customer.email ? { email: customer.email } : {}),
    },
    notify: { sms: false, email: false }, // we share the URL ourselves
    reminder_enable: false,
    expire_by: Math.floor(Date.now() / 1000) + 14 * 24 * 60 * 60,
    notes,
  })
}

export async function fetchPayment(paymentId) {
  return getRazorpay().payments.fetch(paymentId)
}

/**
 * Verifies the signature Razorpay Checkout returns to the client on
 * success. Per Razorpay's docs: HMAC-SHA256 of "order_id|payment_id",
 * signed with the key secret, must match razorpay_signature.
 */
export function verifyPaymentSignature({ orderId, paymentId, signature }) {
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex')
  return expected === signature
}

export function verifyWebhookSignature(rawBody, signature) {
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex')
  return expected === signature
}

/**
 * Safety net for one-time invoice payments (membership/PT bought from the
 * member portal): the client already confirms payment via POST
 * /member-portal/payments/verify right after Checkout succeeds, but if the
 * member closes the tab before that call lands, this webhook still fulfils
 * the invoice. fulfillInvoicePayment() is idempotent, so it's harmless if
 * both paths fire for the same payment.
 *
 * Looked up by razorpay_order_id (which we set on the Invoice ourselves at
 * order-creation time) rather than payment notes — order_id is guaranteed
 * present on every payment entity, whereas note propagation from order to
 * payment isn't guaranteed by Razorpay for plain Orders.
 */
async function handleOneTimePaymentCaptured(payload) {
  const payment = payload?.payment?.entity
  const invoice = payment?.order_id
    ? await Invoice.findOne({ razorpayOrderId: payment.order_id })
    : null

  if (!invoice) {
    // Not one of ours (e.g. a payment made against something outside this app).
    console.log('[Razorpay webhook] payment.captured with no matching invoice — ignored')
    return
  }

  await fulfillInvoicePayment({
    invoiceId: invoice._id,
    razorpayPaymentId: payment.id,
    method: payment.method,
  })
}

/**
 * A member paid an invoice through a Payment Link the front desk sent.
 * Credits the amount actually received — which may be less than the invoice
 * total if part payments were already recorded. recordInvoicePayment() is
 * idempotent per payment id, so a re-delivered webhook is harmless.
 */
async function handlePaymentLinkPaid(payload) {
  const link = payload?.payment_link?.entity
  const payment = payload?.payment?.entity
  const invoiceId = link?.notes?.invoiceId
  if (!invoiceId || !payment) {
    console.log('[Razorpay webhook] payment_link.paid without our invoice reference - ignored')
    return
  }
  try {
    await recordInvoicePayment({
      invoiceId,
      amount: (payment.amount || 0) / 100,
      method: payment.method,
      razorpayPaymentId: payment.id,
      note: 'Payment link',
    })
  } catch (e) {
    // "already paid" etc. is expected when the member also paid another way.
    if (e.status) console.log(`[Razorpay webhook] payment_link.paid not applied: ${e.message}`)
    else throw e
  }
}

export async function handleWebhookEvent(event, payload) {
  switch (event) {
    case 'payment.captured':
      await handleOneTimePaymentCaptured(payload)
      break
    case 'payment_link.paid':
      await handlePaymentLinkPaid(payload)
      break
    default:
      console.log(`[Razorpay webhook] Unhandled event: ${event}`)
  }
}
