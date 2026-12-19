import Member from '../models/Member.js'
import Lead from '../models/Lead.js'
import User from '../models/User.js'
import Gym from '../models/Gym.js'
import Attendance from '../models/Attendance.js'
import PTPlan from '../models/PTPlan.js'
import MemberPTPlan from '../models/MemberPTPlan.js'
import PTSession from '../models/PTSession.js'
import Invoice from '../models/Invoice.js'
import Coupon from '../models/Coupon.js'
import CouponRedemption from '../models/CouponRedemption.js'
import TimetableSlot from '../models/TimetableSlot.js'
import BodyMeasurement from '../models/BodyMeasurement.js'
import ChatUsage from '../models/ChatUsage.js'
import Complaint from '../models/Complaint.js'
import FoodScan from '../models/FoodScan.js'
import HydrationSchedule from '../models/HydrationSchedule.js'
import MealLog from '../models/MealLog.js'
import MemberAuth from '../models/MemberAuth.js'
import MemberBadge from '../models/MemberBadge.js'
import MemberWaiver from '../models/MemberWaiver.js'
import MemberWorkoutLog from '../models/MemberWorkoutLog.js'
import Notification from '../models/Notification.js'
import PushSubscription from '../models/PushSubscription.js'
import StaffRating from '../models/StaffRating.js'
import TransformationPhoto from '../models/TransformationPhoto.js'
import WhatsAppMessage from '../models/WhatsAppMessage.js'
import DietPlan from '../models/DietPlan.js'
import WorkoutPlan from '../models/WorkoutPlan.js'
import StaffSession from '../models/StaffSession.js'
import StaffSalary from '../models/StaffSalary.js'
import StaffAttendance from '../models/StaffAttendance.js'
import StaffWorkSchedule from '../models/StaffWorkSchedule.js'
import LeaveRequest from '../models/LeaveRequest.js'
import Reimbursement from '../models/Reimbursement.js'
import TrainerAvailability from '../models/TrainerAvailability.js'
import TrainerTimeOff from '../models/TrainerTimeOff.js'
import { deleteAsset } from './cloudinaryUpload.service.js'
import { syncMemberPTPlans } from './ptPlanSync.service.js'

/**
 * DEVELOPER-ONLY permanent deletion, for clearing out test data (see routes/dev.routes.js —
 * every route there is behind `requireDeveloper`, so the owner and staff can never reach this).
 *
 * The normal app only ARCHIVES members / deactivates staff / cancels PT plans, so nothing is ever
 * really removed. This does the real thing, and takes everything that hangs off the record with it.
 *
 * How it works: for each kind of record, `plan()` returns a list of STEPS (what to delete, what to
 * unlink). The preview endpoint just COUNTS each step; the delete endpoint RUNS the same steps. So
 * what the developer is shown before confirming is exactly what gets removed.
 *
 * Order matters: dependants first, the main record LAST. There are no transactions here (the
 * app doesn't rely on a replica set), so if something fails half-way the main record is still
 * there and the delete can simply be run again — nothing is left orphaned and invisible.
 *
 * Step:  { label, model, filter, op: 'delete' | 'update', update?, assets?, releaseCoupons? }
 *   assets          { field, type }  — Cloudinary public ids to remove after the rows are gone
 *   releaseCoupons  true             — give back the coupon uses these redemptions consumed
 */

export const KINDS = ['member', 'lead', 'attendance', 'pt-plan', 'member-pt-plan', 'pt-session', 'staff']

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '—')
const del = (label, model, filter, extra = {}) => ({ label, model, filter, op: 'delete', ...extra })
const upd = (label, model, filter, update) => ({ label, model, filter, op: 'update', update })

/** Member ids whose name matches a search box (used by the lists that show a member's name). */
async function memberIdsMatching(gymId, search) {
  const rows = await Member.find({ gymId, name: new RegExp(esc(search), 'i') }).select('_id').limit(500).lean()
  return rows.map((r) => r._id)
}

/* ── Member ───────────────────────────────────────────────────────────────── */

const memberSteps = (m) => {
  const memberId = m._id
  return [
    // Everything the member owns
    del('Attendance records', Attendance, { memberId }),
    del('PT sessions', PTSession, { memberId }),
    del('Assigned PT plans', MemberPTPlan, { memberId }),
    del('Invoices', Invoice, { memberId }),
    del('Coupon redemptions', CouponRedemption, { memberId }, { releaseCoupons: true }),
    del('Signed waivers', MemberWaiver, { memberId }),
    del('Body measurements', BodyMeasurement, { memberId }),
    del('Workout logs', MemberWorkoutLog, { memberId }),
    del('Meal logs (and photos)', MealLog, { memberId }, { assets: { field: 'photoPublicId', type: 'image' } }),
    del('Food scans (and photos)', FoodScan, { memberId }, { assets: { field: 'imagePublicId', type: 'image' } }),
    del('Transformation photos', TransformationPhoto, { memberId }, { assets: { field: 'photoPublicId', type: 'image' } }),
    del('Complaints', Complaint, { memberId }),
    del('Staff ratings given', StaffRating, { memberId }),
    del('Badges', MemberBadge, { memberId }),
    del('Notifications', Notification, { memberId }),
    del('Push subscriptions', PushSubscription, { memberId }),
    del('WhatsApp message log', WhatsAppMessage, { memberId }),
    del('AI chat usage', ChatUsage, { memberId }),
    del('Hydration schedule', HydrationSchedule, { memberId }),
    del('Member app login', MemberAuth, { memberId }),
    // Links from other records — cleared, the other records themselves stay
    upd('Timetable slots freed up', TimetableSlot, { memberId }, { $set: { status: 'empty', memberId: null, memberPTPlanId: null } }),
    upd('Timetable slot requests withdrawn', TimetableSlot, { 'pendingRequest.memberId': memberId }, { $unset: { pendingRequest: 1 } }),
    upd('Diet plans unassigned', DietPlan, { assignedTo: memberId }, { $pull: { assignedTo: memberId } }),
    upd('Workout plans unassigned', WorkoutPlan, { assignedTo: memberId }, { $pull: { assignedTo: memberId } }),
    upd('Other members\u2019 referral links cleared', Member, { referredBy: memberId }, { $unset: { referredBy: 1 } }),
    // The member — last
    del('Member record (and profile photo)', Member, { _id: memberId }, { assets: { field: 'photoPublicId', type: 'image' } }),
  ]
}

/* ── Staff ────────────────────────────────────────────────────────────────── */

const staffSteps = (u) => {
  const id = u._id
  return [
    del('Signed-in sessions', StaffSession, { userId: id }),
    del('Salary records', StaffSalary, { staffId: id }),
    del('Staff attendance', StaffAttendance, { staffId: id }),
    del('Leave requests', LeaveRequest, { staffId: id }),
    del('Reimbursement requests', Reimbursement, { staffId: id }),
    del('Ratings received', StaffRating, { staffId: id }),
    del('Work schedule', StaffWorkSchedule, { staffId: id }),
    del('Trainer availability', TrainerAvailability, { trainerId: id }),
    del('Trainer time off', TrainerTimeOff, { trainerId: id }),
    del('Timetable slots', TimetableSlot, { trainerId: id }),
    del('Push subscriptions', PushSubscription, { userId: id }),
    // Links from other records — cleared, those records stay (members, sessions and plans are kept)
    upd('Members\u2019 assigned trainer cleared', Member, { assignedTrainerId: id }, { $unset: { assignedTrainerId: 1 } }),
    upd('Members\u2019 log-sharing trainer lists', Member, { 'logSharing.trainerIds': id }, { $pull: { 'logSharing.trainerIds': id } }),
    upd('Leads unassigned', Lead, { assignedTo: id }, { $unset: { assignedTo: 1 } }),
    upd('PT sessions left without a trainer', PTSession, { trainerId: id }, { $unset: { trainerId: 1 } }),
    upd('PT session requests cleared', PTSession, { requestedTrainerId: id }, { $unset: { requestedTrainerId: 1 } }),
    upd('PT assignments left without a trainer', MemberPTPlan, { trainerId: id }, { $unset: { trainerId: 1 } }),
    upd('PT plans left without a trainer', PTPlan, { trainerId: id }, { $unset: { trainerId: 1 } }),
    upd('Attendance records trainer cleared', Attendance, { trainerId: id }, { $unset: { trainerId: 1 } }),
    del('Staff account', User, { _id: id }),
  ]
}

/* ── PT plan assignments & PT plan catalogue entries ─────────────────────── */

/** What goes with a set of PT assignments: their invoices (+coupon uses) and the timetable slots they hold. */
async function assignmentSteps(assignmentIds, { extraInvoiceFilter } = {}) {
  const invoiceFilter = extraInvoiceFilter
    ? { $or: [{ memberPTPlanId: { $in: assignmentIds } }, extraInvoiceFilter] }
    : { memberPTPlanId: { $in: assignmentIds } }
  const invoiceIds = (await Invoice.find(invoiceFilter).select('_id').lean()).map((i) => i._id)
  return [
    del('Coupon redemptions', CouponRedemption, { invoiceId: { $in: invoiceIds } }, { releaseCoupons: true }),
    del('Invoices', Invoice, { _id: { $in: invoiceIds } }),
    upd('Timetable slots freed up', TimetableSlot, { memberPTPlanId: { $in: assignmentIds } }, { $set: { status: 'empty', memberId: null, memberPTPlanId: null } }),
    upd('Timetable slot requests withdrawn', TimetableSlot, { 'pendingRequest.memberPTPlanId': { $in: assignmentIds } }, { $unset: { pendingRequest: 1 } }),
  ]
}

/* ── The kinds ────────────────────────────────────────────────────────────── */

const DEFS = {
  member: {
    singular: 'member',
    async list({ gymId, search, skip, limit }) {
      const filter = { gymId }   // archived members included — they are exactly what is left behind by "delete"
      if (search) filter.$or = [{ name: new RegExp(esc(search), 'i') }, { phone: new RegExp(esc(search), 'i') }, { email: new RegExp(esc(search), 'i') }]
      const [rows, total] = await Promise.all([
        Member.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).select('name phone email isActive membershipExpiryDate').lean(),
        Member.countDocuments(filter),
      ])
      return { total, rows: rows.map((r) => ({ _id: r._id, title: r.name, subtitle: [r.phone, r.email].filter(Boolean).join(' · '), badge: r.isActive === false ? 'Archived' : '' })) }
    },
    load: (id, gymId) => Member.findOne({ _id: id, gymId }).select('name phone photoPublicId').lean(),
    title: (d) => d.name,
    async plan(d) { return { steps: memberSteps(d), warnings: [] } },
  },

  lead: {
    singular: 'lead',
    async list({ gymId, search, skip, limit }) {
      const filter = { gymId }
      if (search) filter.$or = [{ name: new RegExp(esc(search), 'i') }, { phone: new RegExp(esc(search), 'i') }, { email: new RegExp(esc(search), 'i') }]
      const [rows, total] = await Promise.all([
        Lead.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).select('name phone stage').lean(),
        Lead.countDocuments(filter),
      ])
      return { total, rows: rows.map((r) => ({ _id: r._id, title: r.name, subtitle: `${r.phone} · ${r.stage}` })) }
    },
    load: (id, gymId) => Lead.findOne({ _id: id, gymId }).select('name').lean(),
    title: (d) => d.name,
    async plan(d) { return { steps: [del('Lead (with its notes)', Lead, { _id: d._id })], warnings: [] } },
  },

  attendance: {
    singular: 'attendance record',
    async list({ gymId, search, skip, limit }) {
      const filter = { gymId }
      if (search) filter.memberId = { $in: await memberIdsMatching(gymId, search) }
      const [rows, total] = await Promise.all([
        Attendance.find(filter).sort({ date: -1, checkInTime: -1 }).skip(skip).limit(limit).populate('memberId', 'name').lean(),
        Attendance.countDocuments(filter),
      ])
      return { total, rows: rows.map((r) => ({ _id: r._id, title: r.memberId?.name || '(deleted member)', subtitle: `${day(r.date)} · ${r.type}${r.method === 'geofence' ? ' · self check-in' : ''}` })) }
    },
    load: (id, gymId) => Attendance.findOne({ _id: id, gymId }).populate('memberId', 'name').lean(),
    title: (d) => `${d.memberId?.name || 'Member'} — ${day(d.date)}`,
    async plan(d) { return { steps: [del('Attendance record', Attendance, { _id: d._id })], warnings: [] } },
  },

  'pt-plan': {
    singular: 'PT plan',
    async list({ gymId, search, skip, limit }) {
      const filter = { gymId }
      if (search) filter.name = new RegExp(esc(search), 'i')
      const [rows, total] = await Promise.all([
        PTPlan.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).select('name isActive').lean(),
        PTPlan.countDocuments(filter),
      ])
      return { total, rows: rows.map((r) => ({ _id: r._id, title: r.name, subtitle: 'PT plan (catalogue)', badge: r.isActive === false ? 'Deactivated' : '' })) }
    },
    load: (id, gymId) => PTPlan.findOne({ _id: id, gymId }).select('name').lean(),
    title: (d) => d.name,
    // A PT plan in the catalogue takes with it every assignment of it to a member.
    async plan(d) {
      const assignmentIds = (await MemberPTPlan.find({ ptPlanId: d._id }).select('_id').lean()).map((a) => a._id)
      const steps = [
        ...(await assignmentSteps(assignmentIds, { extraInvoiceFilter: { ptPlanId: d._id } })),
        del('Assignments to members', MemberPTPlan, { _id: { $in: assignmentIds } }),
        del('PT plan', PTPlan, { _id: d._id }),
      ]
      return { steps, warnings: assignmentIds.length ? ['Members who were on this plan lose it. Their PT sessions are kept.'] : [] }
    },
  },

  'member-pt-plan': {
    singular: 'assigned PT plan',
    async list({ gymId, search, skip, limit }) {
      const filter = { gymId }
      if (search) filter.$or = [{ name: new RegExp(esc(search), 'i') }, { memberId: { $in: await memberIdsMatching(gymId, search) } }]
      const [rows, total] = await Promise.all([
        MemberPTPlan.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('memberId', 'name').select('name status memberId').lean(),
        MemberPTPlan.countDocuments(filter),
      ])
      return { total, rows: rows.map((r) => ({ _id: r._id, title: `${r.memberId?.name || '(deleted member)'} — ${r.name}`, subtitle: `Assigned PT plan · ${r.status}` })) }
    },
    load: (id, gymId) => MemberPTPlan.findOne({ _id: id, gymId }).populate('memberId', 'name').lean(),
    title: (d) => `${d.memberId?.name || 'Member'} — ${d.name}`,
    async plan(d) {
      const steps = [
        ...(await assignmentSteps([d._id])),
        del('Assigned PT plan', MemberPTPlan, { _id: d._id }),
      ]
      return { steps, warnings: ['The member\u2019s PT sessions are kept. Use “PT sessions” to remove those.'] }
    },
  },

  'pt-session': {
    singular: 'PT session',
    async list({ gymId, search, skip, limit }) {
      const filter = { gymId }
      if (search) filter.memberId = { $in: await memberIdsMatching(gymId, search) }
      const [rows, total] = await Promise.all([
        PTSession.find(filter).sort({ date: -1 }).skip(skip).limit(limit).populate('memberId', 'name').populate('trainerId', 'name').lean(),
        PTSession.countDocuments(filter),
      ])
      return { total, rows: rows.map((r) => ({ _id: r._id, title: r.memberId?.name || '(deleted member)', subtitle: `${day(r.date)} · ${r.status}${r.trainerId?.name ? ` · ${r.trainerId.name}` : ''}` })) }
    },
    load: (id, gymId) => PTSession.findOne({ _id: id, gymId }).populate('memberId', 'name').lean(),
    title: (d) => `${d.memberId?.name || 'Member'} — ${day(d.date)}`,
    async plan(d) { return { steps: [del('PT session', PTSession, { _id: d._id })], warnings: [] } },
    // A completed session counts toward the member's PT plan; recount once it's gone (same as the normal delete).
    async after(d, gymId) {
      if (d.status === 'completed') await syncMemberPTPlans(gymId, d.memberId?._id || d.memberId)
    },
  },

  staff: {
    singular: 'staff account',
    async list({ gymId, search, skip, limit }) {
      const filter = { gymId }
      if (search) filter.$or = [{ name: new RegExp(esc(search), 'i') }, { email: new RegExp(esc(search), 'i') }]
      const [rows, total] = await Promise.all([
        User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).select('name email role isActive').lean(),
        User.countDocuments(filter),
      ])
      return { total, rows: rows.map((r) => ({ _id: r._id, title: r.name, subtitle: `${r.role} · ${r.email}`, badge: r.isActive === false ? 'Inactive' : '', locked: r.role === 'owner' })) }
    },
    load: (id, gymId) => User.findOne({ _id: id, gymId }).select('name role').lean(),
    title: (d) => d.name,
    // The gym owner's account can never be removed this way — the gym hangs off it.
    async guard(d, gymId) {
      if (d.role === 'owner') return 'The gym owner’s account can’t be deleted here.'
      const gym = await Gym.findById(gymId).select('ownerUserId').lean()
      if (gym?.ownerUserId && String(gym.ownerUserId) === String(d._id)) return 'The gym owner’s account can’t be deleted here.'
      return null
    },
    async plan(d) {
      return { steps: staffSteps(d), warnings: ['Their members, PT sessions and PT plans are kept — just no longer linked to this person.'] }
    },
  },
}

/* ── Public API ───────────────────────────────────────────────────────────── */

export const isKind = (k) => Object.prototype.hasOwnProperty.call(DEFS, k)

export async function listRecords(kind, { gymId, search = '', page = 1, limit = 25 }) {
  const skip = (page - 1) * limit
  const { rows, total } = await DEFS[kind].list({ gymId, search: String(search).trim().slice(0, 80), skip, limit })
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / limit)) }
}

/** What would be removed — counts only, nothing is touched. */
export async function previewDelete(kind, id, gymId) {
  const def = DEFS[kind]
  const doc = await def.load(id, gymId)
  if (!doc) return null
  const blocked = def.guard ? await def.guard(doc, gymId) : null
  const { steps, warnings } = await def.plan(doc)
  const counts = await Promise.all(steps.map(async (s) => ({ label: s.label, op: s.op, count: await s.model.countDocuments(s.filter) })))
  return { kind, title: def.title(doc), singular: def.singular, blocked, warnings, items: counts.filter((c) => c.count > 0) }
}

/** Runs the plan. Returns what was removed, or null when the record isn't there. */
export async function runDelete(kind, id, gymId) {
  const def = DEFS[kind]
  const doc = await def.load(id, gymId)
  if (!doc) return null
  const blocked = def.guard ? await def.guard(doc, gymId) : null
  if (blocked) { const e = new Error(blocked); e.status = 400; e.userMessage = blocked; throw e }

  const { steps } = await def.plan(doc)
  const removed = []
  const assets = []   // Cloudinary files to remove once the database rows are confirmed gone

  for (const s of steps) {
    if (s.op === 'delete') {
      if (s.assets) {
        const rows = await s.model.find(s.filter).select(s.assets.field).lean()
        for (const r of rows) if (r[s.assets.field]) assets.push({ id: r[s.assets.field], type: s.assets.type })
      }
      if (s.releaseCoupons) {
        // Each redemption used one of its coupon's limited uses — hand them back.
        const perCoupon = await CouponRedemption.aggregate([{ $match: s.filter }, { $group: { _id: '$couponId', n: { $sum: 1 } } }])
        for (const c of perCoupon) await Coupon.updateOne({ _id: c._id, usedCount: { $gte: c.n } }, { $inc: { usedCount: -c.n } })
      }
      const r = await s.model.deleteMany(s.filter)
      if (r.deletedCount) removed.push({ label: s.label, count: r.deletedCount })
    } else {
      const r = await s.model.updateMany(s.filter, s.update)
      if (r.modifiedCount) removed.push({ label: s.label, count: r.modifiedCount, op: 'update' })
    }
  }

  for (const a of assets) await deleteAsset(a.id, a.type)   // never throws; logs its own failures
  if (def.after) { try { await def.after(doc, gymId) } catch (e) { console.error('[dev-cleanup] follow-up failed:', e.message) } }

  return { title: def.title(doc), singular: def.singular, removed }
}
