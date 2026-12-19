import { getTrainerCommissionPercent } from './ptEarnings.service.js'
import { Types } from 'mongoose'
import MemberPTPlan from '../models/MemberPTPlan.js'
import Invoice from '../models/Invoice.js'
import { priceInvoice } from '../utils/pricing.js'
import { DEFAULT_GST_RATE } from '../utils/tax.js'
import { syncMemberPTPlans } from './ptPlanSync.service.js'
import { syncPTPlanSharingSafe } from './ptPlanSharing.service.js'
import { istDateTime, istEndOfDay, istAddDays } from '../utils/dateIST.js'

/**
 * Staff assigning (or renewing) a PT plan for a member: creates the MemberPTPlan AND its invoice, the same
 * way enrolling / renewing a membership does.
 *
 *  - The plan starts straight away (the invoice is `fulfilled` at creation), so marking it paid later is
 *    pure bookkeeping, exactly like a membership invoice made at the front desk.
 *  - The invoice starts `pending`. No invoice email is sent here: the receipt goes out automatically when
 *    the invoice is paid (see fulfillInvoicePayment()).
 *  - The PT fee is GST-inclusive, like a membership price: GST is extracted at the plan's `taxRate`
 *    (5% unless set otherwise), the same as a member's own online PT checkout.
 *  - A plan with a ₹0 fee has nothing to bill, so no invoice is made (`invoice` is null).
 *
 * `startKey` is an IST calendar date (YYYY-MM-DD).
 */
export async function assignPTPlanWithInvoice({
  gymId, memberId, template, trainerId, startKey,
  // Couple / group plans (see assignGroupPTPlan below). `fee` is this member's share of the plan; `invoiceFee` is what the
  // invoice made here is for (defaults to the share; null = make no invoice for this member).
  fee, invoiceFee, groupId, groupSize, groupNote, ptGroupBilling,
}) {
  const shareFee = fee ?? template.fee
  const billFee = invoiceFee === undefined ? shareFee : (invoiceFee || 0)
  const expiryKey = istAddDays(startKey, template.durationDays)
  // Store whole IST calendar days: 00:00:00.000 on the start date through 23:59:59.999 on the expiry date,
  // so a session completed any time on those dates counts toward the plan.
  const start = istDateTime(startKey, '00:00')
  const expiry = istEndOfDay(istDateTime(expiryKey, '00:00'))

  const assignment = await MemberPTPlan.create({
    gymId, memberId,
    ptPlanId: template._id,
    name: template.name,
    target: template.target,
    fee: shareFee,
    ...(groupId ? { groupId, groupSize } : {}),
    classesTotal: template.numberOfClasses,
    trainerId: trainerId || template.trainerId || undefined,
    trainerCommissionPercent: await getTrainerCommissionPercent(gymId, trainerId || template.trainerId),
    startDate: start,
    expiryDate: expiry,
  })

  let invoice = null
  if (billFee > 0) {
    try {
      const taxRate = template.taxRate ?? DEFAULT_GST_RATE
      const { listAmount, discountAmount, baseAmount, taxAmount, totalAmount } = priceInvoice(billFee, taxRate, 0)
      invoice = await Invoice.create({
        gymId, memberId,
        type: 'pt',
        ptPlanId: template._id,
        memberPTPlanId: assignment._id,
        ...(ptGroupBilling ? { ptGroupBilling, groupNote: groupNote || '' } : {}),
        listAmount, discountAmount, baseAmount, taxRate, taxAmount, totalAmount,
        status: 'pending',
        dueDate: start,
        fulfilled: true,
        // A back-dated start shows that date as the invoice date (like back-dated enrolments).
        ...(start < new Date() ? { createdAt: start } : {}),
      })
    } catch (err) {
      await MemberPTPlan.deleteOne({ _id: assignment._id }) // never leave a plan behind without its invoice
      throw err
    }
  }

  // A member on a live PT plan shares their workout logs with the gym and the plan's trainer.
  await syncPTPlanSharingSafe(gymId, memberId)
  // Covers a plan assigned over sessions already completed within its window.
  syncMemberPTPlans(gymId, memberId).catch((e) => console.error('[pt-plan-sync] assign failed:', e.message))

  return { assignment, invoice }
}


/** Splits `total` rupees into `n` equal shares to the paisa; any leftover paise go one each to the first members. */
export function splitEqually(total, n) {
  const cents = Math.round(total * 100)
  const base = Math.floor(cents / n)
  const extra = cents - base * n
  return Array.from({ length: n }, (_, i) => (base + (i < extra ? 1 : 0)) / 100)
}

const TYPE_LABEL = { couple: 'Couple plan', group: 'Group plan' }
const joinNames = (names) => (names.length <= 2 ? names.join(' & ') : `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`)

/**
 * Assigns a COUPLE / GROUP PT plan to several members at once.
 *
 *  - Every member gets their own assignment (own classes, expiry, sessions), all sharing one `groupId`. Each assignment's `fee`
 *    is the member's equal share of the plan's total, which is what trainer commission is worked out from.
 *  - billing 'split'    → one invoice per member for their share (each member's own invoice, emailed to them when paid).
 *  - billing 'together' → ONE invoice for the full plan fee, in the name of the FIRST member in `memberIds`
 *                         (it is emailed / WhatsApped to them when paid); the others get no invoice of their own.
 *
 * All or nothing: if anything fails, whatever was already created is removed again.
 * Returns { groupId, billing, assignments: [{ assignment, invoice|null }] } in the order of `memberIds`.
 */
export async function assignGroupPTPlan({ gymId, members, template, trainerId, startKey, billing }) {
  const n = members.length
  const groupId = new Types.ObjectId()
  const shares = splitEqually(template.fee, n)
  const label = TYPE_LABEL[template.planType] || 'Group plan'
  const groupNote = billing === 'together'
    ? `${label} · ${joinNames(members.map((m) => m.name))}`
    : `${label} · split equally between ${n} members`

  const done = []
  try {
    for (let i = 0; i < n; i++) {
      const together = billing === 'together'
      const result = await assignPTPlanWithInvoice({
        gymId, memberId: members[i]._id, template, trainerId, startKey,
        fee: shares[i], groupId, groupSize: n,
        invoiceFee: together ? (i === 0 ? template.fee : null) : shares[i],
        groupNote, ptGroupBilling: billing,
      })
      done.push(result)
    }
  } catch (err) {
    for (const r of done) {
      if (r.invoice) await Invoice.deleteOne({ _id: r.invoice._id }).catch(() => {})
      await MemberPTPlan.deleteOne({ _id: r.assignment._id }).catch(() => {})
    }
    throw err
  }
  return { groupId, billing, assignments: done }
}
