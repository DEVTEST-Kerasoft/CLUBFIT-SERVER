/**
 * CLUBFIT demo-data seed.
 *
 * Fills an (otherwise empty) CLUBFIT database with realistic sample data so every screen of the
 * staff dashboard and member portal has something to show:
 *
 *   • 56 members (active, expiring soon, expired, on hold, cancelled, brand-new) with portal logins
 *   • 7 membership plans, 6 PT plans, 5 offers (coupons)
 *   • 8 staff (owner, manager, 2 receptionists, 4 trainers) with salaries, work schedules, 30 days of
 *     attendance, leave requests and reimbursements
 *   • ~100 invoices (paid / partial / pending / overdue / cancelled / refunded, with GST + coupons)
 *   • PT plan assignments, ~150 PT sessions, trainer availability and the weekly timetable
 *     (PT earnings are calculated from those sessions by the app)
 *   • 30 days of member gym attendance, finance (expenses for last + this month), leads,
 *     articles, complaints/requests, staff ratings, announcements, challenges, equipment
 *
 * All dates are relative to the day you run it (IST), so "the last 30 days" is always fresh.
 * Everything is fictional — see server/seed/seedData.js to edit the catalogue.
 *
 * Usage (from the server/ folder):
 *   npm run seed              # seed an empty database
 *   npm run seed:reset        # wipe this gym's data (keeps the owner account), then seed
 *   npm run seed:dry          # build + validate everything, write nothing (no database needed)
 *
 * Flags: --reset  delete the gym's existing records first (DESTRUCTIVE)
 *        --force  allow --reset when NODE_ENV=production
 *        --dry    validate only
 *        --dump=file.json   also write the generated documents to a JSON file (for inspection)
 */
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'

import Gym from '../models/Gym.js'
import User from '../models/User.js'
import Member from '../models/Member.js'
import MemberAuth from '../models/MemberAuth.js'
import MembershipPlan from '../models/MembershipPlan.js'
import PTPlan from '../models/PTPlan.js'
import MemberPTPlan from '../models/MemberPTPlan.js'
import PTSession from '../models/PTSession.js'
import Invoice from '../models/Invoice.js'
import Coupon from '../models/Coupon.js'
import CouponRedemption from '../models/CouponRedemption.js'
import Attendance from '../models/Attendance.js'
import StaffAttendance from '../models/StaffAttendance.js'
import StaffSalary from '../models/StaffSalary.js'
import StaffWorkSchedule from '../models/StaffWorkSchedule.js'
import LeaveRequest from '../models/LeaveRequest.js'
import Reimbursement from '../models/Reimbursement.js'
import TimetableSlot from '../models/TimetableSlot.js'
import TrainerAvailability from '../models/TrainerAvailability.js'
import Lead from '../models/Lead.js'
import Article from '../models/Article.js'
import Complaint from '../models/Complaint.js'
import StaffRating from '../models/StaffRating.js'
import Expense from '../models/Expense.js'
import Announcement from '../models/Announcement.js'
import Challenge from '../models/Challenge.js'
import Equipment from '../models/Equipment.js'

import { extractTax } from '../utils/tax.js'
import { addPlanDuration } from '../utils/planDuration.js'
import { statusForExpiry } from '../utils/membershipDates.js'
import { istDateKey, istAddDays, istDateTime, istDayName, istTimeOfDay } from '../utils/dateIST.js'
import * as D from '../seed/seedData.js'

const argv  = new Set(process.argv.slice(2))
const DRY   = argv.has('--dry')
const RESET = argv.has('--reset')
const FORCE = argv.has('--force')

/* ───────────────────────── helpers ───────────────────────── */
let _s = 20261219
const rnd = () => { _s |= 0; _s = (_s + 0x6D2B79F5) | 0; let t = Math.imul(_s ^ (_s >>> 15), 1 | _s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const rint   = (a, b) => a + Math.floor(rnd() * (b - a + 1))
const chance = (p) => rnd() < p
const pick   = (arr) => arr[Math.floor(rnd() * arr.length)]
const pickW  = (pairs) => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const [v, w] of pairs) { if ((r -= w) <= 0) return v } return pairs[0][0] }
const oid    = () => new mongoose.Types.ObjectId()
const r2     = (n) => Math.round(n * 100) / 100
const pad    = (n) => String(n).padStart(2, '0')

const NOW        = new Date()
const TODAY      = istDateKey(NOW)
const dk         = (offset) => istAddDays(TODAY, offset)          // day key, offset days from today
const at         = (key, hhmm) => istDateTime(key, hhmm)          // IST wall-clock → Date
const dayDate    = (key) => new Date(`${key}T00:00:00.000Z`)      // day-only value used by staff attendance / leave
const keyOf      = (d) => istDateKey(d)
const diffDays   = (a, b) => Math.round((istDateTime(a) - istDateTime(b)) / 86400000)
const hhmm       = (mins) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`

function subtractPlan(date, plan) {
  const d = new Date(date)
  if (plan.durationUnit === 'months') d.setMonth(d.getMonth() - plan.durationValue)
  else d.setDate(d.getDate() - plan.durationValue)
  return d
}

/* ───────────────────────── build ───────────────────────── */
async function build(gymId, ownerUserId) {
  const out = {}
  const hashPw  = await bcrypt.hash(D.DEMO_PASSWORD, 10)
  const hashPin = await bcrypt.hash(D.DEMO_PIN, 10)

  /* ── Staff ── */
  const staff = D.STAFF.map((s) => ({ ...s, _id: s.key === 'owner' && ownerUserId ? ownerUserId : oid() }))
  const S = Object.fromEntries(staff.map((s) => [s.key, s]))
  const trainers = staff.filter((s) => s.role === 'trainer')
  const front    = [S.manager, S.recep1, S.recep2]
  out.users = staff.filter((s) => !(s.key === 'owner' && ownerUserId)).map((s) => ({
    _id: s._id, gymId, name: s.name, email: s.email, phone: s.phone, passwordHash: hashPw, role: s.role,
    isActive: true, ...(s.commission != null ? { ptCommissionPercent: s.commission } : {}),
    ...(s.permissions ? { permissions: s.permissions } : {}), lastLoginAt: at(dk(-rint(0, 2)), `${pad(rint(7, 20))}:${pad(rint(0, 59))}`),
    createdAt: at(dk(-120), '10:00'), updatedAt: at(dk(-120), '10:00'),
  }))

  /* ── Plans ── */
  const plans = D.MEMBERSHIP_PLANS.map((p) => ({ ...p, _id: oid() }))
  const PL = Object.fromEntries(plans.map((p) => [p.key, p]))
  out.plans = plans.map((p) => ({ _id: p._id, gymId, name: p.name, description: p.description, durationUnit: p.durationUnit, durationValue: p.durationValue,
    price: p.price, taxRate: 5, taxInclusive: true, isActive: true, createdAt: at(dk(-150), '10:00'), updatedAt: at(dk(-150), '10:00') }))

  const ptPlans = D.PT_PLANS.map((p, i) => ({ ...p, _id: oid(), trainerId: p.planType === 'individual' ? trainers[i % trainers.length]._id : undefined }))
  const PP = Object.fromEntries(ptPlans.map((p) => [p.key, p]))
  out.ptPlans = ptPlans.map((p) => ({ _id: p._id, gymId, name: p.name, description: p.description, numberOfClasses: p.numberOfClasses, durationDays: p.durationDays,
    fee: p.fee, taxRate: 5, target: p.target, planType: p.planType, maxMembers: p.maxMembers, ...(p.trainerId ? { trainerId: p.trainerId } : {}), isActive: true,
    createdAt: at(dk(-150), '10:05'), updatedAt: at(dk(-150), '10:05') }))

  /* ── Equipment ── */
  const equipment = D.EQUIPMENT.map((e) => ({ ...e, _id: oid(), gymId, isActive: true, createdAt: at(dk(-150), '11:00'), updatedAt: at(dk(-150), '11:00') }))
  out.equipment = equipment

  /* ── Member specs ── */
  const SPECS = []
  const add = (plan, o = {}) => SPECS.push({ plan, ...o })
  // brand-new (joined in the last 10 days)
  add('annual',  { startAgo: 1, src: 'lead' });     add('monthly', { startAgo: 2, src: 'walk-in' }); add('quarter', { startAgo: 4, src: 'lead' })
  add('student', { startAgo: 5, src: 'social' });   add('half',    { startAgo: 7, src: 'lead' });    add('monthly', { startAgo: 9, src: 'referral' })
  // expiring in the next 7 days
  ;[1, 2, 2, 3, 4, 5, 6, 7].forEach((k, i) => add(i % 3 === 0 ? 'quarter' : 'monthly', { expiresIn: k, hist: 1 + (i % 2) }))
  // expired 5–36 days ago
  ;[[-5, 'monthly'], [-8, 'monthly'], [-12, 'student'], [-15, 'monthly'], [-21, 'quarter'], [-28, 'monthly'], [-36, 'monthly']].forEach(([e, p], i) => add(p, { expiresIn: e, hist: i % 2 }))
  // on hold, cancelled
  add('annual', { startAgo: 60, status: 'paused', freezeAgo: 5 }); add('quarter', { startAgo: 40, status: 'paused', freezeAgo: 3 })
  add('monthly', { startAgo: 20, status: 'cancelled' })
  // active
  ;[5, 9, 12, 15, 18, 22, 25, 27].forEach((a) => add('monthly', { startAgo: a, hist: rint(0, 2) }))
  ;[6, 14].forEach((a) => add('student', { startAgo: a, hist: rint(0, 2) }))
  ;[10, 25, 40, 55, 70, 82].forEach((a) => add('quarter', { startAgo: a, hist: rint(0, 2) }))
  ;[20, 45, 75, 110, 150].forEach((a) => add('half', { startAgo: a, hist: rint(0, 1) }))
  ;[15, 40, 90, 140, 200, 260, 320].forEach((a) => add('annual', { startAgo: a, hist: rint(0, 1) }))
  add('couple', { startAgo: 30, coupleOf: 'A' }); add('couple', { startAgo: 30, coupleOf: 'A', partner: true })
  add('couple', { startAgo: 100, coupleOf: 'B' }); add('couple', { startAgo: 100, coupleOf: 'B', partner: true })
  // newest joiners first in the list is fine; shuffle deterministically so the Members page looks natural
  for (let i = SPECS.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [SPECS[i], SPECS[j]] = [SPECS[j], SPECS[i]] }
  // partners must follow their primary: sort couples adjacent
  SPECS.sort((a, b) => (a.coupleOf && b.coupleOf && a.coupleOf === b.coupleOf ? (a.partner ? 1 : -1) : 0))

  /* ── Members, periods, invoices ── */
  const usedNames = new Set(); const members = []; const invoices = []; const redemptions = []
  const couponsByCode = {}
  const coupons = D.COUPONS.map((c) => {
    const doc = { _id: oid(), gymId, code: c.code, description: c.description, type: c.type, value: c.value, ...(c.maxDiscount ? { maxDiscount: c.maxDiscount } : {}),
      minAmount: c.minAmount, appliesTo: c.appliesTo, validFrom: at(dk(c.validFromDays), '00:00'), validTo: at(dk(c.validToDays), '23:59'),
      usageLimit: c.usageLimit, perMemberLimit: c.perMemberLimit, usedCount: 0, isActive: c.isActive !== false,
      createdAt: at(dk(Math.min(c.validFromDays, -1)), '09:00'), updatedAt: at(dk(Math.min(c.validFromDays, -1)), '09:00') }
    couponsByCode[c.code] = doc; return doc
  })
  out.coupons = coupons

  const methodMix = [['upi', 45], ['cash', 25], ['card', 15], ['online', 10], ['netbanking', 5]]
  const seller = { legalName: D.GYM.gst.legalName, address: D.GYM.gst.address, sac: D.GYM.gst.sac }
  const usedCodes = new Set(); const refCode = () => { let c; do { c = 'CF' + Math.random().toString(36).slice(2, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X') } while (usedCodes.has(c) || c.length !== 6); usedCodes.add(c); return c }
  const couponUse = { NEWYEAR20: 0, FIT500: 0, STUDENT15: 0, PTSTART10: 0 }

  function applyCoupon(plan, startKey, memberId, isStudent) {
    const within = (c) => { const from = keyOf(c.validFrom), to = keyOf(c.validTo); return startKey >= from && startKey <= to }
    const cand = []
    if (plan.price >= 3000 && ['quarter', 'half', 'annual'].includes(plan.key) && within(couponsByCode.NEWYEAR20) && couponUse.NEWYEAR20 < 6) cand.push('NEWYEAR20')
    if (['half', 'annual'].includes(plan.key) && within(couponsByCode.FIT500) && couponUse.FIT500 < 4) cand.push('FIT500')
    if (plan.key === 'quarter' && isStudent && within(couponsByCode.STUDENT15) && couponUse.STUDENT15 < 3) cand.push('STUDENT15')
    if (!cand.length || !chance(0.7)) return null
    const code = pick(cand); const c = couponsByCode[code]; couponUse[code]++
    const raw = c.type === 'percent' ? Math.min(plan.price * c.value / 100, c.maxDiscount ?? Infinity) : c.value
    return { coupon: c, discount: Math.round(raw) }
  }

  function makeInvoice({ memberId, type = 'membership', plan, ptPlan, memberPTPlanId, list, discount = 0, coupon, createdAt, status = 'paid', paidFraction = 1, dueKey, notes = '', method, instalments, receivedBy }) {
    const total = r2(list - discount)
    const { baseAmount, taxAmount } = extractTax(total, 5)
    const paid = status === 'paid' ? total : status === 'partial' ? Math.round(total * paidFraction) : 0
    const payments = paid > 0 ? [{ amount: paid, method: method || pickW(methodMix), paidAt: createdAt, receivedBy: receivedBy || pick(front)._id,
      note: status === 'partial' ? 'Part payment' : undefined }] : []
    const inv = { _id: oid(), gymId, memberId, type, ...(plan ? { planId: plan._id } : {}), ...(ptPlan ? { ptPlanId: ptPlan._id } : {}),
      ...(memberPTPlanId ? { memberPTPlanId } : {}), listAmount: list, discountAmount: discount, roundOffAmount: 0,
      ...(coupon ? { couponId: coupon._id, couponCode: coupon.code } : {}), baseAmount, taxRate: 5, taxAmount, totalAmount: total, status,
      ...(payments.length ? { paymentMethod: payments[0].method } : {}), payments, amountPaid: paid, ...(instalments ? { instalments } : {}), seller, fulfilled: true,
      ...(status === 'paid' ? { paidAt: createdAt } : {}), ...(dueKey ? { dueDate: at(dueKey, '23:59') } : {}), notes, createdAt, updatedAt: createdAt }
    invoices.push(inv)
    if (coupon && discount > 0 && status !== 'cancelled') { redemptions.push({ gymId, couponId: coupon._id, memberId, invoiceId: inv._id, discountAmount: discount, createdAt, updatedAt: createdAt }); coupon.usedCount++ }
    return inv
  }

  const firstPool = [], femaleN = D.FEMALE_FIRST.length, maleN = D.MALE_FIRST.length
  let mi = 0, fi = 0, pendingCount = 0, partialCount = 0, overdueExtra = 0
  const primaryByPair = {}
  SPECS.forEach((sp, i) => {
    const female = chance(0.4); const first = female ? D.FEMALE_FIRST[fi++ % femaleN] : D.MALE_FIRST[mi++ % maleN]
    let sur, name, tries = 0; do { sur = D.SURNAMES[(i * 11 + 3 + tries * 5) % D.SURNAMES.length]; name = `${first} ${sur}`; tries++ } while (usedNames.has(name) && tries < 40)
    usedNames.add(name)
    const plan = PL[sp.plan]; const _id = oid()
    // current period start/expiry
    let startDate
    if (sp.expiresIn != null) { const exp = at(dk(sp.expiresIn), `${pad(rint(6, 21))}:${pad(rint(0, 59))}`); startDate = subtractPlan(exp, plan) }
    else startDate = at(dk(-sp.startAgo), `${pad(rint(6, 20))}:${pad(rint(0, 59))}`)
    const expiry = addPlanDuration(startDate, plan)
    // earlier periods (renewals)
    const periods = [{ start: startDate, expiry, plan }]
    const hist = sp.hist || 0
    for (let h = 1; h <= hist; h++) { const s = subtractPlan(periods[0].start, plan); periods.unshift({ start: s, expiry: periods[0].start, plan }) }
    const joinDate = periods[0].start
    const isStudent = plan.key === 'student' || (plan.key === 'quarter' && chance(0.4))
    const status = sp.status || statusForExpiry(expiry)
    const assignedTrainer = trainers[i % trainers.length]
    const age = rint(18, 52); const dob = at(`${Number(TODAY.slice(0, 4)) - age}-${pad(rint(1, 12))}-${pad(rint(1, 28))}`, '00:00')
    if (i % 17 === 4) { const b = dk(rint(-8, 12)); dob.setTime(at(`${Number(TODAY.slice(0, 4)) - age}-${b.slice(5)}`, '00:00').getTime()) }   // a few birthdays around today
    const source = sp.src || pickW([['walk-in', 40], ['referral', 18], ['social', 20], ['online', 12], ['lead', 8], ['other', 2]])
    const m = { _id, gymId, name, phone: `90000${20001 + i}`, joinDate, dob, gender: female ? 'female' : 'male', height: female ? rint(152, 170) : rint(163, 186),
      emergencyContact: { name: `${pick(female ? D.MALE_FIRST : D.FEMALE_FIRST)} ${sur}`, phone: `90000${40001 + i}`, relation: pick(['Parent', 'Spouse', 'Sibling', 'Friend']) },
      healthNotes: pick(D.HEALTH_NOTES), currentPlanId: plan._id, membershipStatus: status, membershipStartDate: startDate, membershipExpiryDate: expiry,
      assignedTrainerId: assignedTrainer._id, source, weeklyGoal: pick([3, 3, 4, 4, 5, 6]), hideFromLeaderboard: chance(0.05),
      autoRenew: { enabled: chance(0.12) }, referralCode: refCode(), isActive: true, createdAt: joinDate, updatedAt: at(dk(-rint(0, 10)), '12:00') }
    if (chance(0.65)) m.email = `${first}.${sur}${i + 1}@mail.clubfit.example`.toLowerCase()
    if (chance(0.6)) m.whatsapp = { optedIn: true, updatedAt: joinDate, source: 'enrolment', history: [{ optedIn: true, at: joinDate, source: 'enrolment' }] }
    if (sp.status === 'paused') {
      const fs = dk(-sp.freezeAgo)
      m.freeze = { startDate: at(fs, '10:00'), endDate: at(dk(rint(7, 20)), '10:00'), reason: pick(['Travel', 'Injury recovery', 'Exam preparation', 'Out of station for work']) }
    }
    m._periods = periods; m._status = status; m._sp = sp; m._isStudent = isStudent; m._trainer = assignedTrainer
    members.push(m)

    // invoices for each period
    periods.forEach((per, idx) => {
      const isLast = idx === periods.length - 1
      const createdAt = new Date(per.start)
      if (sp.partner) return                                           // partner is covered by the primary's couple invoice
      const startKey = keyOf(per.start)
      const cp = applyCoupon(plan, startKey, _id, isStudent)
      let st = 'paid', fraction = 1, due, ins, note = ''
      if (isLast && status !== 'cancelled') {
        if (sp.startAgo != null && sp.startAgo <= 9 && pendingCount < 2 && ['monthly', 'quarter'].includes(plan.key)) { st = 'pending'; pendingCount++; due = dk(rint(2, 5)); note = 'Will pay at the front desk' }
        else if (['annual', 'half'].includes(plan.key) && partialCount < 3 && sp.startAgo != null && sp.startAgo < 160) {
          st = 'partial'; fraction = 0.5; partialCount++; const total = plan.price - (cp?.discount || 0)
          ins = [{ dueDate: at(dk(rint(6, 18)), '23:59'), amount: Math.round(total / 2), payUpTo: total }]; due = dk(rint(6, 18)); note = '2 instalments'
        }
      }
      if (isLast && status === 'cancelled') {
        const inv = makeInvoice({ memberId: _id, plan, list: plan.price, createdAt, status: 'refunded', notes: 'Membership cancelled — refunded after 10 days (member relocated)' })
        inv.paymentMethod = 'upi'; inv.amountPaid = inv.totalAmount; inv.payments = [{ amount: inv.totalAmount, method: 'upi', paidAt: createdAt, receivedBy: S.manager._id }]
        return
      }
      if (plan.key === 'couple' && sp.coupleOf) primaryByPair[sp.coupleOf] = _id
      makeInvoice({ memberId: _id, plan, list: plan.price, discount: cp?.discount || 0, coupon: cp?.coupon, createdAt, status: st, paidFraction: fraction, dueKey: due, instalments: ins,
        notes: note || (plan.key === 'couple' ? 'Couple membership — includes partner' : '') })
    })
    // an unpaid renewal on two lapsed members
    if (status === 'expired' && overdueExtra < 2 && ['monthly'].includes(plan.key)) {
      overdueExtra++; const created = at(keyOf(expiry), '11:30')
      makeInvoice({ memberId: _id, plan, list: plan.price, createdAt: created, status: 'overdue', dueKey: istAddDays(keyOf(expiry), 2), notes: 'Renewal invoice raised — payment pending' })
    }
  })
  firstPool.length = 0

  // freeze fee invoice for the first paused member
  const paused = members.filter((m) => m.membershipStatus === 'paused')
  paused.forEach((m, k) => {
    if (k > 0) return
    const inv = makeInvoice({ memberId: m._id, type: 'fee', list: 300, createdAt: m.freeze.startDate, notes: 'Membership hold fee', method: 'cash' })
    m.freeze.feeInvoiceId = inv._id
  })
  // one cancelled invoice (created in error)
  { const m = members.find((x) => x.membershipStatus === 'active' && x._sp.plan === 'monthly' && !x._sp.partner && (x._sp.startAgo || 99) >= 12)
    if (m) { const when = at(dk(-14), '15:20'); makeInvoice({ memberId: m._id, plan: PL.monthly, list: 1500, createdAt: when, status: 'cancelled', notes: 'Duplicate invoice — cancelled' }) } }

  // referrals: some members were referred by earlier ones
  members.filter((m) => m.source === 'referral').forEach((m, k) => { const ref = members.filter((x) => x !== m && x.joinDate < m.joinDate)[k]; if (ref) m.referredBy = ref._id })

  /* ── PT assignments, sessions, invoices ── */
  const ptMembers = members.filter((m) => m._status === 'active' && !m._sp.partner)
  const ptPicks = [
    ['pt12', 30], ['pt12', 24], ['pt12', 19], ['pt12', 14], ['pt12', 9], ['pt12', 5], ['pt24', 40], ['pt24', 28], ['pt24', 12],
    ['wl8', 36], ['wl8', 21], ['wl8', 7], ['transform', 30], ['pt12', 33], ['wl8', 16], ['pt12', 2],
  ]
  const memberPT = [], sessions = [], slotsBooked = []
  const DAYSETS = [[1, 3, 5], [2, 4, 6], [1, 4], [2, 5], [1, 3, 6]]
  const HOURS = [6, 7, 8, 9, 17, 18, 19, 20]
  const GROUPS = { 'Push day': ['chest', 'shoulders', 'arms'], 'Pull day': ['back', 'arms'], 'Leg day': ['legs', 'core'], 'Full body': ['legs', 'chest', 'back', 'core'], 'Upper body': ['chest', 'back', 'shoulders'], 'Lower body': ['legs', 'core'], 'Fat-burn circuit': ['legs', 'core', 'back'], 'Core & mobility': ['core'] }
  const busy = new Set()   // trainer|date|hour — avoid double-booking a trainer
  ptPicks.forEach(([pk, startAgo], k) => {
    const m = ptMembers[(k * 3 + 1) % ptMembers.length]; const plan = PP[pk]
    const trainer = trainers[k % trainers.length]
    const startKey = dk(-startAgo); const startDate = at(startKey, '07:00')
    const expiryDate = new Date(at(istAddDays(startKey, plan.durationDays), '23:59'))
    const mp = { _id: oid(), gymId, memberId: m._id, ptPlanId: plan._id, name: plan.name, target: plan.target, fee: plan.fee, classesTotal: plan.numberOfClasses, classesUsed: 0,
      trainerId: trainer._id, startDate, expiryDate, status: 'active', trainerCommissionPercent: trainer.commission ?? 40,
      reminders: { threeDaysBefore: false, onExpiry: false, classesFinished: false }, createdAt: startDate, updatedAt: startDate }
    memberPT.push(mp)
    const cp = (k % 5 === 0 && couponUse.PTSTART10 < 3 && plan.fee >= 4000) ? { coupon: couponsByCode.PTSTART10, discount: Math.min(Math.round(plan.fee * 0.1), 1200) } : null
    if (cp) couponUse.PTSTART10++
    const inv = makeInvoice({ memberId: m._id, type: 'pt', ptPlan: plan, memberPTPlanId: mp._id, list: plan.fee, discount: cp?.discount || 0, coupon: cp?.coupon, createdAt: startDate,
      notes: `${plan.name} — trainer ${trainer.name}` })
    // sessions
    const days = DAYSETS[k % DAYSETS.length]; const hour = HOURS[(k * 3) % HOURS.length]
    const off = new Set(trainer.weeklyOff)
    let count = 0, completed = 0, idx = 0; const baseW = m.gender === 'female' ? rint(55, 78) : rint(65, 98)
    for (let off_ = 0; off_ <= plan.durationDays + 14 && count < plan.numberOfClasses; off_++) {
      const key = istAddDays(startKey, off_); if (key > dk(7)) break
      const wd = istDayName(key); const dnum = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(wd)
      if (!days.includes(dnum) || off.has(dnum) || key < startKey) continue
      const bk = `${trainer._id}|${key}|${hour}`; if (busy.has(bk)) continue; busy.add(bk)
      const when = at(key, `${pad(hour)}:00`)
      let status
      if (when > NOW) status = 'scheduled'
      else status = pickW([['completed', 90], ['missed', 5], ['cancelled', 5]])
      const title = pick(D.WORKOUT_TITLES); const groups = GROUPS[title]
      const doc = { _id: oid(), gymId, memberId: m._id, trainerId: trainer._id, date: when, durationMinutes: 60, title, bookingSource: chance(0.2) ? 'member' : 'trainer', status,
        createdAt: new Date(Math.min(when, NOW) - 2 * 86400000), updatedAt: when < NOW ? when : NOW }
      if (status === 'completed') {
        const ex = []; const pool = groups.flatMap((g) => D.EXERCISES[g]); const chosen = [...pool].sort(() => rnd() - 0.5).slice(0, rint(4, 6))
        chosen.forEach(([n, mg]) => ex.push({ name: n, sets: rint(3, 4), reps: pick(['8', '10', '12', '8-10', '12-15']), weight: mg === 'core' ? undefined : rint(4, 22) * (mg === 'legs' ? 5 : 2.5), restSec: pick([45, 60, 90]), muscleGroup: mg }))
        doc.exercises = ex; doc.notes = pick(['Good form today.', 'Increased weights on the main lifts.', 'Focus on tempo and control.', 'Felt tired, kept intensity moderate.', 'Great energy — hit all the reps.', ''])
        doc.bodyWeight = r2(baseW - idx * 0.12 + (rnd() - 0.5) * 0.6); doc.caloriesBurned = rint(240, 460)
        doc.equipment = [pick(equipment)._id, pick(equipment)._id].filter((v, i, a) => a.indexOf(v) === i)
        if (when < new Date(NOW - 2 * 86400000)) { doc.acknowledgedByMember = true; doc.acknowledgedAt = new Date(when.getTime() + 3600000) }
        completed++; count++; idx++
      } else if (status === 'scheduled') count++
      else if (status === 'cancelled') doc.notes = 'Cancelled by member — informed in advance'
      else if (status === 'missed') doc.notes = 'Member did not show up'
      sessions.push(doc)
    }
    mp.classesUsed = Math.min(completed, mp.classesTotal)
    if (mp.classesUsed >= mp.classesTotal) { mp.status = 'completed'; mp.reminders.classesFinished = true
      if (chance(0.7)) mp.trainerPayout = { paid: true, paidAt: new Date(NOW - 86400000), paidBy: S.owner._id } }
    else if (mp.expiryDate < NOW) mp.status = 'expired'
    slotsBooked.push({ trainerId: trainer._id, memberId: m._id, memberPTPlanId: mp._id, days: days.filter((d) => !off.has(d)), hour })
  })
  // two member-requested sessions waiting for the trainer to accept
  { const reqPlans = memberPT.filter((p) => p.status === 'active').slice(0, 2)
    reqPlans.forEach((p, k) => {
      const key = dk(2 + k); const when = at(key, `${pad(HOURS[(k * 2 + 1) % HOURS.length] === 6 ? 7 : HOURS[(k * 2 + 1) % HOURS.length])}:00`)
      sessions.push({ _id: oid(), gymId, memberId: p.memberId, trainerId: p.trainerId, requestedTrainerId: p.trainerId, date: when, durationMinutes: 60, title: 'Extra session request', bookingSource: 'member', status: 'pending',
        notes: 'Member requested an extra slot this week.', createdAt: new Date(NOW - 3600000 * 5), updatedAt: new Date(NOW - 3600000 * 5) })
    }) }

  /* ── Trainer availability + timetable ── */
  const availability = [], slots = []
  trainers.forEach((t) => {
    const wh = {}; ;['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].forEach((d, i) => {
      const dnum = (i + 1) % 7; const isOff = dnum === 0 || t.weeklyOff.includes(dnum)
      wh[d] = { isOff, shifts: [{ start: '06:00', end: '11:00' }, { start: '16:00', end: '21:00' }] }
    })
    availability.push({ gymId, trainerId: t._id, weeklyHours: wh, slotDurationMinutes: 60, createdAt: at(dk(-100), '10:00'), updatedAt: at(dk(-100), '10:00') })
    ;['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].forEach((d, i) => {
      const dnum = i + 1; if (t.weeklyOff.includes(dnum)) return
      ;[6, 7, 8, 9, 10, 16, 17, 18, 19, 20].forEach((h) => {
        const b = slotsBooked.find((s) => String(s.trainerId) === String(t._id) && s.days.includes(dnum) && s.hour === h)
        slots.push({ gymId, trainerId: t._id, weekday: d, startTime: `${pad(h)}:00`, endTime: `${pad(h + 1)}:00`, status: b ? 'booked' : 'empty',
          ...(b ? { memberId: b.memberId, memberPTPlanId: b.memberPTPlanId } : {}), notes: '', createdAt: at(dk(-90), '10:00'), updatedAt: at(dk(-30), '10:00') })
      })
    })
  })
  out.availability = availability; out.slots = slots

  /* ── Gym attendance (last 30 days) ── */
  const attendance = []
  members.forEach((m) => {
    const habit = pickW([['morning', 40], ['evening', 45], ['noon', 15]]); const freq = 0.3 + rnd() * 0.55
    const earliest = m.joinDate; let until = m.membershipExpiryDate
    if (m.membershipStatus === 'paused') until = m.freeze.startDate
    if (m.membershipStatus === 'cancelled') until = new Date(m.membershipStartDate.getTime() + 10 * 86400000)
    for (let back = 29; back >= 0; back--) {
      const key = dk(-back); const dayStart = at(key, '00:00'); const dayEnd = at(key, '23:59')
      if (dayEnd < earliest || dayStart > until) continue
      const wd = istDayName(key); const f = wd === 'sunday' ? 0.35 : wd === 'saturday' ? 0.8 : 1
      if (!chance(Math.min(0.95, freq * f))) continue
      const mins = habit === 'morning' ? rint(330, 570) : habit === 'noon' ? rint(660, 870) : rint(990, 1290)
      let ci = at(key, hhmm(mins)); if (ci < earliest) ci = new Date(earliest.getTime() + 20 * 60000)
      if (ci > NOW || ci > until) continue
      const co = new Date(ci.getTime() + rint(45, 110) * 60000)
      attendance.push({ gymId, memberId: m._id, date: at(key, '00:00'), checkInTime: ci, ...(co < NOW ? { checkOutTime: co } : {}), type: 'gym', method: chance(0.4) ? 'geofence' : 'manual', createdAt: ci, updatedAt: ci })
    }
  })
  out.attendance = attendance

  /* ── Staff attendance, schedules, salaries, leave, reimbursements ── */
  const staffAtt = [], schedules = [], salaries = [], leaves = [], reimb = []
  const mgr = S.manager._id
  staff.forEach((s) => {
    schedules.push({ gymId, staffId: s._id, weeklyOffDays: s.weeklyOff, customOffDates: [], updatedBy: mgr, createdAt: at(dk(-100), '10:00'), updatedAt: at(dk(-100), '10:00') })
    if (s.salary > 0) {
      const sal = { gymId, staffId: s._id, monthlyBaseSalary: s.salary, effectiveFrom: at(dk(-120), '00:00'), updatedBy: S.owner._id, history: [], createdAt: at(dk(-120), '10:00'), updatedAt: at(dk(-120), '10:00') }
      if (s.key === 'trainer2') { sal.monthlyBaseSalary = s.salary; sal.history = [{ monthlyBaseSalary: 22000, changedAt: at(dk(-45), '10:00'), changedBy: S.owner._id }] }
      salaries.push(sal)
    }
    if (s.key === 'owner') return
    for (let back = 29; back >= 0; back--) {
      const key = dk(-back); const dnum = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(istDayName(key))
      if (s.weeklyOff.includes(dnum)) continue
      if (back === 0 && istTimeOfDay(NOW) < '10:00') continue
      let status = 'present'
      if (!chance(s.attendance)) status = pickW([['leave-paid', 40], ['half-day', 25], ['absent', 20], ['leave-unpaid', 15]])
      staffAtt.push({ gymId, staffId: s._id, date: dayDate(key), status, source: 'admin', requestStatus: 'approved', notes: status === 'present' ? '' : pick(['Not well', 'Family function', 'Personal work', 'Informed in advance']),
        submittedBy: mgr, submittedAt: at(key, '10:30'), approvedBy: mgr, approvedAt: at(key, '11:00'), createdAt: at(key, '10:30'), updatedAt: at(key, '11:00') })
    }
  })
  const leaveRow = (key, from, to, type, reason, status, note) => ({ gymId, staffId: S[key]._id, fromDate: dayDate(from), toDate: dayDate(to), days: diffDays(to, from) + 1, leaveType: type, reason, status,
    ...(status !== 'pending' ? { reviewedBy: mgr, reviewedAt: at(dk(-1), '12:00'), reviewNote: note || '' } : {}), createdAt: at(dk(-6), '09:00'), updatedAt: at(dk(-1), '12:00') })
  leaves.push(leaveRow('trainer3', dk(-12), dk(-10), 'paid', 'Cousin’s wedding', 'approved', 'Approved — enjoy!'),
    leaveRow('trainer4', dk(5), dk(6), 'unpaid', 'Personal work at home town', 'pending'),
    leaveRow('recep2', dk(-20), dk(-20), 'paid', 'Doctor appointment', 'rejected', 'Please plan around the 7 AM rush.'))
  D.REIMBURSEMENTS.forEach((r) => reimb.push({ gymId, staffId: S[r.staff]._id, item: r.item, date: at(dk(-r.daysAgo), '00:00'), amount: r.amount, status: r.status,
    ...(r.status !== 'pending' ? { reviewedBy: mgr, reviewedAt: at(dk(-r.daysAgo + 1), '12:00'), reviewNote: r.reviewNote || '' } : {}), ...(r.status === 'paid' ? { paidAt: at(dk(-r.daysAgo + 2), '12:00') } : {}),
    createdAt: at(dk(-r.daysAgo), '12:00'), updatedAt: at(dk(-r.daysAgo + 1), '12:00') }))
  Object.assign(out, { staffAtt, schedules, salaries, leaves, reimb })

  /* ── Leads ── */
  const leads = D.LEADS.map((l, i) => ({ gymId, name: l.name, phone: `90000${60001 + i}`, email: chance(0.5) ? `${l.name.split(' ')[0].toLowerCase()}${i + 1}@mail.clubfit.example` : undefined, interest: l.interest, source: l.source, message: l.message,
    stage: l.stage, assignedTo: pick([S.manager, S.recep1, S.recep2])._id, createdBy: S.recep1._id,
    notes: l.stage === 'new' ? [] : [{ text: pick(D.LEAD_NOTES), createdBy: pick(front)._id, createdAt: at(dk(-Math.max(0, l.daysAgo - 1)), '12:00'), updatedAt: at(dk(-Math.max(0, l.daysAgo - 1)), '12:00') }],
    createdAt: at(dk(-l.daysAgo), `${pad(rint(9, 20))}:${pad(rint(0, 59))}`), updatedAt: at(dk(-Math.max(0, l.daysAgo - 1)), '12:00') }))
  members.filter((m) => m.source === 'lead').slice(0, 5).forEach((m, i) => leads.push({ gymId, name: m.name, phone: `90000${61001 + i}`, interest: 'membership', source: pick(['landing-page', 'walk-in', 'ad']), message: 'Enquired about memberships.',
    stage: 'converted', convertedAt: m.joinDate, assignedTo: S.recep1._id, createdBy: S.recep1._id, notes: [{ text: 'Joined — membership started.', createdBy: S.recep1._id, createdAt: m.joinDate, updatedAt: m.joinDate }],
    createdAt: new Date(m.joinDate.getTime() - 4 * 86400000), updatedAt: m.joinDate }))
  out.leads = leads

  /* ── Articles ── */
  out.articles = D.ARTICLES.map((a) => { const author = S[a.author]; const when = at(dk(-a.daysAgo), '09:00')
    return { gymId, title: a.title, category: a.category, summary: a.summary, blocks: a.blocks.map((t) => ({ type: 'text', text: t })), isPublished: true, publishedAt: when,
      authorId: author._id, authorName: author.name, createdAt: when, updatedAt: when } })

  /* ── Complaints & requests ── */
  const complaintMembers = members.filter((m) => m._status !== 'cancelled')
  out.complaints = D.COMPLAINTS.map((c, i) => { const created = at(dk(-c.daysAgo), `${pad(rint(8, 20))}:${pad(rint(0, 59))}`)
    const responses = (c.replies || []).map((t, k) => ({ text: t, respondedBy: pick(front)._id, createdAt: new Date(created.getTime() + (k + 1) * 6 * 3600000), updatedAt: new Date(created.getTime() + (k + 1) * 6 * 3600000) }))
    return { gymId, memberId: complaintMembers[(i * 5 + 2) % complaintMembers.length]._id, type: c.type, category: c.category, subject: c.subject, message: c.message, status: c.status, priority: c.priority,
      responses, ...(c.status === 'resolved' || c.status === 'closed' ? { resolvedAt: new Date(created.getTime() + 2 * 86400000) } : {}), createdAt: created, updatedAt: responses.length ? responses.at(-1).createdAt : created } })

  /* ── Staff ratings ── */
  const ratings = new Map()
  const addRating = (staffId, m) => {
    const key = `${staffId}|${m._id}`; if (ratings.has(key)) return
    const rating = pickW([[5, 55], [4, 33], [3, 12]]); const when = at(dk(-rint(0, 28)), '19:00')
    ratings.set(key, { gymId, staffId, memberId: m._id, rating, remark: pick(D.RATING_REMARKS[rating]) || undefined, createdAt: when, updatedAt: when })
  }
  memberPT.forEach((p) => addRating(p.trainerId, members.find((m) => String(m._id) === String(p.memberId))))
  members.forEach((m, i) => { if (i % 2 === 0 && m._status !== 'cancelled') addRating(m._trainer._id, m); if (i % 5 === 1) addRating(pick([S.recep1, S.recep2, S.manager])._id, m) })
  out.ratings = [...ratings.values()]

  /* ── Finance: expenses ── */
  const expenses = []
  const monthKey = TODAY.slice(0, 7); const prevDate = new Date(Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 2, 1)); const prevMonth = `${prevDate.getUTCFullYear()}-${pad(prevDate.getUTCMonth() + 1)}`
  ;[prevMonth, monthKey].forEach((mk) => D.MONTHLY_EXPENSES.forEach((e) => {
    const key = `${mk}-${pad(e.day)}`; if (key > TODAY) return
    const wiggle = e.category === 'electricity' ? rint(-1800, 2200) : 0
    expenses.push({ gymId, category: e.category, amount: e.amount + wiggle, date: at(key, '12:00'), note: e.note, createdAt: at(key, '12:00'), updatedAt: at(key, '12:00') })
  }))
  const payroll = staff.reduce((s, x) => s + x.salary, 0); const prevEnd = `${prevMonth}-${pad(new Date(Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1, 0)).getUTCDate())}`
  expenses.push({ gymId, category: 'salaries', amount: payroll, date: at(prevEnd, '17:00'), note: 'Staff salaries', createdAt: at(prevEnd, '17:00'), updatedAt: at(prevEnd, '17:00') })
  D.ONE_OFF_EXPENSES.forEach((e) => expenses.push({ gymId, category: e.category, amount: e.amount, date: at(dk(-e.daysAgo), '15:00'), note: e.note, createdAt: at(dk(-e.daysAgo), '15:00'), updatedAt: at(dk(-e.daysAgo), '15:00') }))
  out.expenses = expenses

  /* ── Announcements & challenges ── */
  out.announcements = D.ANNOUNCEMENTS.map((a) => { const when = at(dk(-a.daysAgo), '10:00'); const reach = members.filter((m) => a.audience === 'all' || (a.audience === 'active' && m._status === 'active') || (a.audience === 'expiring' && m._status === 'active' && m.membershipExpiryDate < new Date(NOW.getTime() + 7 * 86400000))).length
    return { gymId, title: a.title, body: a.body, audience: a.audience, sentTo: reach, important: a.important, whatsappEligible: Math.round(reach * 0.6), whatsappSent: Math.round(reach * 0.6), emailEligible: Math.round(reach * 0.65), emailSent: a.important ? Math.round(reach * 0.65) : 0,
      createdBy: S.manager._id, createdByName: S.manager.name, createdAt: when, updatedAt: when } })
  out.challenges = D.CHALLENGES.map((c) => ({ gymId, title: c.title, description: c.description, metric: c.metric, target: c.target, startDate: dayDate(dk(c.startDays)), endDate: dayDate(dk(c.endDays)), reward: c.reward, isActive: true,
    createdBy: S.manager._id, createdAt: at(dk(c.startDays), '09:00'), updatedAt: at(dk(c.startDays), '09:00') }))

  /* ── Wrap up members / auth / invoices ── */
  invoices.sort((a, b) => a.createdAt - b.createdAt)
  const prefix = 'CLUBFIT'
  invoices.forEach((inv, i) => { inv.invoiceNumber = `${prefix}-${pad5(i + 1)}` })
  out.invoiceSeq = invoices.length
  out.invoices = invoices; out.redemptions = redemptions
  out.memberAuth = members.map((m) => ({ gymId, memberId: m._id, phone: m.phone, email: m.email, pinHash: hashPin, isActive: true, lastLoginAt: m.membershipStatus === 'active' && chance(0.6) ? at(dk(-rint(0, 9)), '08:00') : undefined, createdAt: m.joinDate, updatedAt: m.joinDate }))
  out.members = members.map((m) => { const { _periods, _status, _sp, _isStudent, _trainer, ...clean } = m; return clean })
  out.memberPT = memberPT; out.sessions = sessions
  out.staff = staff
  return out
}
const pad5 = (n) => String(n).padStart(5, '0')

/* ───────────────────────── validate / write ───────────────────────── */
const COLLECTIONS = [
  ['Equipment', Equipment, 'equipment'], ['MembershipPlan', MembershipPlan, 'plans'], ['PTPlan', PTPlan, 'ptPlans'], ['Coupon', Coupon, 'coupons'],
  ['User (staff)', User, 'users'], ['StaffWorkSchedule', StaffWorkSchedule, 'schedules'], ['StaffSalary', StaffSalary, 'salaries'],
  ['Member', Member, 'members'], ['MemberAuth', MemberAuth, 'memberAuth'], ['MemberPTPlan', MemberPTPlan, 'memberPT'],
  ['Invoice', Invoice, 'invoices'], ['CouponRedemption', CouponRedemption, 'redemptions'], ['PTSession', PTSession, 'sessions'],
  ['TrainerAvailability', TrainerAvailability, 'availability'], ['TimetableSlot', TimetableSlot, 'slots'],
  ['Attendance', Attendance, 'attendance'], ['StaffAttendance', StaffAttendance, 'staffAtt'], ['LeaveRequest', LeaveRequest, 'leaves'], ['Reimbursement', Reimbursement, 'reimb'],
  ['Lead', Lead, 'leads'], ['Article', Article, 'articles'], ['Complaint', Complaint, 'complaints'], ['StaffRating', StaffRating, 'ratings'],
  ['Expense', Expense, 'expenses'], ['Announcement', Announcement, 'announcements'], ['Challenge', Challenge, 'challenges'],
]

function checkUnique(out) {
  const problems = []
  const dup = (label, keys) => { const seen = new Set(); for (const k of keys) { if (seen.has(k)) problems.push(`duplicate ${label}: ${k}`); seen.add(k) } }
  dup('member phone', out.members.map((m) => m.phone.slice(-10))); dup('invoice number', out.invoices.map((i) => i.invoiceNumber))
  dup('member email', out.members.filter((m) => m.email).map((m) => m.email)); dup('referral code', out.members.map((m) => m.referralCode))
  dup('attendance (member/day)', out.attendance.map((a) => `${a.memberId}|${a.date.toISOString()}|${a.type}`))
  dup('staff attendance', out.staffAtt.map((a) => `${a.staffId}|${a.date.toISOString()}`)); dup('timetable slot', out.slots.map((s) => `${s.trainerId}|${s.weekday}|${s.startTime}`))
  dup('lead phone', out.leads.map((l) => l.phone)); dup('rating', out.ratings.map((r) => `${r.staffId}|${r.memberId}`)); dup('staff email', out.users.map((u) => u.email))
  return problems
}

async function validateAll(out) {
  let bad = 0
  for (const [label, Model, key] of COLLECTIONS) {
    for (const [i, doc] of out[key].entries()) {
      try { await new Model(doc).validate() } catch (e) { if (bad++ < 12) console.error(`  ✗ ${label}[${i}]: ${e.message}`) }
    }
  }
  return bad
}

function summary(out) {
  const by = (arr, f) => arr.reduce((a, x) => ((a[f(x)] = (a[f(x)] || 0) + 1), a), {})
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0)
  console.log('\n┌ Seed summary ─────────────────────────────')
  for (const [label, , key] of COLLECTIONS) console.log(`│ ${label.padEnd(22)} ${String(out[key].length).padStart(5)}`)
  console.log('├───────────────────────────────────────────')
  console.log('│ members by status      ', JSON.stringify(by(out.members, (m) => m.membershipStatus)))
  console.log('│ invoices by status     ', JSON.stringify(by(out.invoices, (i) => i.status)))
  console.log('│ PT sessions by status  ', JSON.stringify(by(out.sessions, (s) => s.status)))
  console.log('│ collected (all time)   ₹' + Math.round(sum(out.invoices, (i) => i.amountPaid)).toLocaleString('en-IN'))
  console.log('│ expenses (2 months)    ₹' + Math.round(sum(out.expenses, (e) => e.amount)).toLocaleString('en-IN'))
  console.log('└───────────────────────────────────────────')
}

async function wipe(gymId) {
  console.log('🧹 --reset: deleting this gym’s existing records (owner account is kept)…')
  const models = [Attendance, StaffAttendance, LeaveRequest, Reimbursement, StaffSalary, StaffWorkSchedule, StaffRating, Complaint, Article, Announcement, Challenge, CouponRedemption, Coupon,
    Invoice, PTSession, TimetableSlot, TrainerAvailability, MemberPTPlan, PTPlan, MembershipPlan, MemberAuth, Member, Lead, Expense, Equipment]
  for (const M of models) await M.deleteMany({ gymId })
  await User.deleteMany({ gymId, role: { $ne: 'owner' } })
}

async function main() {
  console.log(`🌱 CLUBFIT seed — ${DRY ? 'DRY RUN (nothing is written)' : 'writing to the database'} — today is ${TODAY} (IST)`)
  let gymId, ownerUserId
  if (DRY) { gymId = oid() }
  else {
    await import('../config/env.js')
    if (RESET && process.env.NODE_ENV === 'production' && !FORCE) { console.error('Refusing --reset with NODE_ENV=production. Add --force if you really mean it.'); process.exit(1) }
    await mongoose.connect(process.env.MONGO_URI); console.log('✅ MongoDB connected')
    const { ensureGym } = await import('../services/gym.service.js')
    const gym = await ensureGym(); gymId = gym._id
    if (RESET) await wipe(gymId)
    else if (await Member.countDocuments({ gymId }) > 0) { console.error('\nThis gym already has members. Re-run with --reset to wipe and re-seed (destructive), or leave the data alone.'); await mongoose.disconnect(); process.exit(1) }
    const owner = await User.findOne({ gymId, role: 'owner' }).select('_id email')
    ownerUserId = owner?._id
    const clash = await User.findOne({ gymId, email: { $in: D.STAFF.map((s) => s.email) }, role: { $ne: 'owner' } }).select('email')
    if (clash) { console.error(`A staff account with ${clash.email} already exists — use --reset.`); await mongoose.disconnect(); process.exit(1) }
  }

  const out = await build(gymId, ownerUserId)
  const problems = checkUnique(out); if (problems.length) { console.error('✗ Data problems:\n  ' + problems.slice(0, 10).join('\n  ')); process.exit(1) }
  const bad = await validateAll(out); if (bad) { console.error(`✗ ${bad} document(s) failed schema validation`); process.exit(1) }
  summary(out)
  const dumpArg = process.argv.find((a) => a.startsWith('--dump='))
  if (dumpArg) { (await import('fs')).writeFileSync(dumpArg.slice(7), JSON.stringify(out, null, 1)); console.log(`  (dumped generated data to ${dumpArg.slice(7)})`) }
  if (DRY) { console.log('\n✅ Dry run OK — all documents are valid.'); return }

  // owner (if the server has never started, there is no owner yet)
  if (!ownerUserId) {
    const o = out.staff.find((s) => s.key === 'owner')
    const doc = await User.create({ _id: o._id, gymId, name: process.env.OWNER_NAME || o.name, email: process.env.OWNER_EMAIL || o.email, phone: o.phone, passwordHash: process.env.OWNER_PASSWORD || D.DEMO_PASSWORD, role: 'owner' })
    await Gym.updateOne({ _id: gymId }, { $set: { ownerUserId: doc._id } }); out.ownerEmail = doc.email
  }
  for (const [label, Model, key] of COLLECTIONS) {
    if (!out[key].length) continue
    if (Model === Article) { for (const a of out[key]) await Article.create(a) }                 // runs the read-time hook
    else await Model.insertMany(out[key])
    console.log(`  ✓ ${label}: ${out[key].length}`)
  }
  await Gym.updateOne({ _id: gymId }, { $set: {
    name: D.GYM.name, slug: 'clubfit', invoicePrefix: 'CLUBFIT', phone: D.GYM.phone, address: D.GYM.address, city: D.GYM.city, state: D.GYM.state, location: D.GYM.location,
    openingHours: D.GYM.openingHours, invoiceSeq: out.invoiceSeq, 'settings.gst.legalName': D.GYM.gst.legalName, 'settings.gst.address': D.GYM.gst.address, 'settings.gst.sac': D.GYM.gst.sac,
    'settings.referral.enabled': true, 'settings.referral.referrerRewardDays': 7, 'settings.referral.refereeDiscountPercent': 10,
  } })
  try { const { seedPrebuiltPlansForGym } = await import('../utils/seedPrebuiltPlans.js'); const r = await seedPrebuiltPlansForGym(gymId); console.log(`  ✓ Starter workout/diet library: +${r.workoutsAdded}/${r.dietsAdded}`) } catch (e) { console.warn('  (starter plans skipped:', e.message + ')') }

  console.log('\n✅ Done. Demo logins')
  console.log('   Staff dashboard (password for all: ' + D.DEMO_PASSWORD + ')')
  out.staff.forEach((s) => console.log(`     ${s.role.padEnd(13)} ${(s.key === 'owner' && out.ownerEmail ? out.ownerEmail : s.email).padEnd(28)} ${s.name}`))
  console.log(`   Member portal: phone + PIN ${D.DEMO_PIN}, e.g. ${out.members[0].phone} (${out.members[0].name}) — phones run 9000020001–${out.members.at(-1).phone}`)
  await mongoose.disconnect()
}

main().catch(async (e) => { console.error('❌ Seed failed:', e); try { await mongoose.disconnect() } catch {} process.exit(1) })
