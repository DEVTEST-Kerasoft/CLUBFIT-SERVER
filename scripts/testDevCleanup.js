/**
 * Integration test for services/devDataCleanup.service.js — run with `npm run test:devcleanup`.
 *
 * Needs a MongoDB to talk to (default mongodb://127.0.0.1:27017, override with TEST_MONGO_URI).
 * It works in its OWN throw-away database (clubfit_devcleanup_test_<timestamp>) and drops it at the end —
 * it never touches your real data, whatever MONGODB_URI says.
 *
 * What it proves: after a permanent delete, NOTHING anywhere in the database still mentions the deleted
 * record (a full scan of every collection), and unrelated records (a second member, etc.) are untouched.
 */
import mongoose from 'mongoose'
import assert from 'node:assert/strict'
import * as svc from '../services/devDataCleanup.service.js'

const base = (process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017').replace(/\/+$/, '')
const dbName = `clubfit_devcleanup_test_${Date.now()}`
const oid = () => new mongoose.Types.ObjectId()
const models = () => Object.fromEntries(mongoose.modelNames().map((n) => [n, mongoose.model(n)]))
const M = (name) => mongoose.model(name)
const put = async (name, doc) => { const _id = doc._id || oid(); await M(name).collection.insertOne({ ...doc, _id }); return _id }

let passed = 0
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log(`  ✓ ${msg}`) }

/** Every collection, every document: does its JSON mention this id anywhere? */
async function mentions(id) {
  const hits = []
  const db = mongoose.connection.db
  for (const c of await db.listCollections().toArray()) {
    if (c.name === 'auditlogs') continue
    for (const d of await db.collection(c.name).find({}).toArray()) {
      if (JSON.stringify(d).includes(String(id))) hits.push(`${c.name}:${d._id}`)
    }
  }
  return hits
}
const count = (name, filter = {}) => M(name).countDocuments(filter)

async function main() {
  await mongoose.connect(`${base}/${dbName}`)
  // make sure every model is registered
  const fs = await import('node:fs'); const path = await import('node:path'); const url = await import('node:url')
  const dir = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '../models')
  for (const f of fs.readdirSync(dir)) await import(`../models/${f}`)

  const gymId = oid()
  const ownerId = await put('User', { gymId, name: 'Owner', email: 'o@x.com', role: 'owner', isActive: true })
  await put('Gym', { _id: gymId, name: 'Test Gym', ownerUserId: ownerId })
  const trainerId = await put('User', { gymId, name: 'Trainer T', email: 't@x.com', role: 'trainer', isActive: true })

  /* ── seed: member A (to be deleted) and member B (bystander) ── */
  const A = await put('Member', { gymId, name: 'Test Member A', phone: '9000000001', photoPublicId: 'pub/a', assignedTrainerId: trainerId, logSharing: { trainerIds: [trainerId] } })
  const B = await put('Member', { gymId, name: 'Real Member B', phone: '9000000002', referredBy: A })
  const ptPlanId = await put('PTPlan', { gymId, name: 'Gold PT', trainerId })
  const asgA = await put('MemberPTPlan', { gymId, memberId: A, ptPlanId, name: 'Gold PT', trainerId })
  const asgB = await put('MemberPTPlan', { gymId, memberId: B, ptPlanId, name: 'Gold PT' })
  const coupon = await put('Coupon', { gymId, code: 'TEST', usedCount: 2 })
  const invA = await put('Invoice', { gymId, memberId: A, memberPTPlanId: asgA, ptPlanId, totalAmount: 100, baseAmount: 100 })
  const invB = await put('Invoice', { gymId, memberId: B, memberPTPlanId: asgB, ptPlanId, totalAmount: 100, baseAmount: 100 })
  await put('CouponRedemption', { gymId, couponId: coupon, memberId: A, invoiceId: invA, discountAmount: 10 })
  await put('CouponRedemption', { gymId, couponId: coupon, memberId: B, invoiceId: invB, discountAmount: 10 })
  for (const n of ['Attendance', 'PTSession', 'MemberWaiver', 'BodyMeasurement', 'MemberWorkoutLog', 'Complaint', 'StaffRating', 'MemberBadge', 'Notification', 'PushSubscription', 'WhatsAppMessage', 'ChatUsage', 'HydrationSchedule', 'MemberAuth']) {
    await put(n, { gymId, memberId: A, ...(n === 'StaffRating' ? { staffId: trainerId } : {}), ...(n === 'PTSession' || n === 'Attendance' ? { trainerId, date: new Date() } : {}) })
  }
  await put('MealLog', { gymId, memberId: A, photoPublicId: 'pub/meal' })
  await put('FoodScan', { gymId, memberId: A, imagePublicId: 'pub/scan' })
  await put('TransformationPhoto', { gymId, memberId: A, photoPublicId: 'pub/tr' })
  const slotA = await put('TimetableSlot', { gymId, trainerId, weekday: 'mon', startTime: '06:00', endTime: '07:00', memberId: A, memberPTPlanId: asgA, status: 'booked' })
  const slotReq = await put('TimetableSlot', { gymId, trainerId, weekday: 'tue', startTime: '06:00', endTime: '07:00', status: 'empty', pendingRequest: { memberId: A, memberPTPlanId: asgA } })
  const diet = await put('DietPlan', { gymId, name: 'D', assignedTo: [A, B] })
  const workout = await put('WorkoutPlan', { gymId, name: 'W', assignedTo: [A, B] })
  const sessB = await put('PTSession', { gymId, memberId: B, trainerId, date: new Date() })
  const attB = await put('Attendance', { gymId, memberId: B, date: new Date() })

  console.log('\nMember delete')
  const pv = await svc.previewDelete('member', String(A), gymId)
  ok(pv.title === 'Test Member A' && !pv.blocked, 'preview names the member and is not blocked')
  ok(pv.items.find((i) => i.label === 'Invoices')?.count === 1, 'preview counts the invoice')
  ok(await count('Member', { _id: A }) === 1 && await count('Invoice', { memberId: A }) === 1, 'preview deletes nothing')

  const res = await svc.runDelete('member', String(A), gymId)
  ok(res.removed.length > 15, `delete reports what it removed (${res.removed.length} kinds of record)`)
  const left = await mentions(A)
  ok(left.length === 0, `no collection still mentions the deleted member${left.length ? ': ' + left.join(', ') : ''}`)
  ok(await count('Coupon', { _id: coupon, usedCount: 1 }) === 1, 'coupon use given back (2 → 1), the other member\u2019s use kept')
  ok(await count('Member', { _id: B }) === 1 && !(await M('Member').findById(B).lean()).referredBy, 'other member kept; their referral link to the deleted member cleared')
  ok(await count('Invoice', { _id: invB }) === 1 && await count('MemberPTPlan', { _id: asgB }) === 1, 'other member\u2019s invoice and PT plan kept')
  ok(await count('PTSession', { _id: sessB }) === 1 && await count('Attendance', { _id: attB }) === 1, 'other member\u2019s sessions and attendance kept')
  const dp = await M('DietPlan').findById(diet).lean(); const wp = await M('WorkoutPlan').findById(workout).lean()
  ok(dp.assignedTo.length === 1 && String(dp.assignedTo[0]) === String(B) && wp.assignedTo.length === 1, 'diet / workout plans stay, just unassigned from the deleted member')
  const s1 = await M('TimetableSlot').findById(slotA).lean(); const s2 = await M('TimetableSlot').findById(slotReq).lean()
  ok(s1.status === 'empty' && !s1.memberId && !s1.memberPTPlanId && !s2.pendingRequest, 'timetable slot freed and pending request withdrawn')
  ok(await svc.previewDelete('member', String(A), gymId) === null, 'deleted member is really gone (preview → not found)')

  console.log('\nPT plan assignment delete')
  const A2 = await put('Member', { gymId, name: 'Member C', phone: '9000000003' })
  const asgC = await put('MemberPTPlan', { gymId, memberId: A2, ptPlanId, name: 'Gold PT' })
  const invC = await put('Invoice', { gymId, memberId: A2, memberPTPlanId: asgC, totalAmount: 50, baseAmount: 50 })
  const sessC = await put('PTSession', { gymId, memberId: A2, date: new Date() })
  await svc.runDelete('member-pt-plan', String(asgC), gymId)
  ok(await count('MemberPTPlan', { _id: asgC }) === 0 && await count('Invoice', { _id: invC }) === 0, 'assignment and its invoice removed')
  ok(await count('PTSession', { _id: sessC }) === 1 && await count('Member', { _id: A2 }) === 1, 'member and their session kept')

  console.log('\nPT plan (catalogue) delete')
  await svc.runDelete('pt-plan', String(ptPlanId), gymId)
  ok(await count('PTPlan', { _id: ptPlanId }) === 0 && await count('MemberPTPlan', { ptPlanId }) === 0 && await count('Invoice', { ptPlanId }) === 0, 'plan, every assignment of it and their invoices removed')
  ok(await count('Member', { _id: B }) === 1 && await count('PTSession', { _id: sessB }) === 1, 'members and sessions kept')

  console.log('\nPT session / attendance / lead delete')
  await svc.runDelete('pt-session', String(sessB), gymId)
  await svc.runDelete('attendance', String(attB), gymId)
  const lead = await put('Lead', { gymId, name: 'Test Lead', phone: '9111111111', notes: [{ text: 'hi' }] })
  await svc.runDelete('lead', String(lead), gymId)
  ok(await count('PTSession', { _id: sessB }) === 0 && await count('Attendance', { _id: attB }) === 0 && await count('Lead', { _id: lead }) === 0, 'each removed')

  console.log('\nStaff delete')
  await put('StaffSession', { userId: trainerId, gymId }); await put('StaffSalary', { gymId, staffId: trainerId, monthlyBaseSalary: 1 })
  await put('StaffAttendance', { gymId, staffId: trainerId, date: new Date() }); await put('LeaveRequest', { gymId, staffId: trainerId })
  await put('Reimbursement', { gymId, staffId: trainerId }); await put('StaffWorkSchedule', { gymId, staffId: trainerId })
  await put('TrainerAvailability', { gymId, trainerId }); await put('TrainerTimeOff', { gymId, trainerId }); await put('PushSubscription', { userId: trainerId })
  await put('TimetableSlot', { gymId, trainerId, weekday: 'wed', startTime: '06:00', endTime: '07:00' })
  const sessT = await put('PTSession', { gymId, memberId: B, trainerId, requestedTrainerId: trainerId, date: new Date() })
  const leadT = await put('Lead', { gymId, name: 'L2', phone: '9222222222', assignedTo: trainerId })
  await svc.runDelete('staff', String(trainerId), gymId)
  const leftT = await mentions(trainerId)
  ok(leftT.length === 0, `no collection still mentions the deleted trainer${leftT.length ? ': ' + leftT.join(', ') : ''}`)
  ok(await count('PTSession', { _id: sessT }) === 1 && await count('Lead', { _id: leadT }) === 1 && await count('Member', { _id: B }) === 1, 'their sessions / leads / members kept, just unlinked')

  console.log('\nGuards')
  const pvOwner = await svc.previewDelete('staff', String(ownerId), gymId)
  ok(!!pvOwner.blocked, 'owner account is flagged as not deletable in the preview')
  await assert.rejects(() => svc.runDelete('staff', String(ownerId), gymId), /owner/); passed++; console.log('  ✓ owner account refuses to be deleted')
  ok(await count('User', { _id: ownerId }) === 1, 'owner still exists')
  ok(await svc.runDelete('member', String(oid()), gymId) === null, 'unknown id → not found, nothing thrown')
  const otherGym = oid(); const C = await put('Member', { gymId, name: 'Z', phone: '9333333333' })
  ok(await svc.runDelete('member', String(C), otherGym) === null && await count('Member', { _id: C }) === 1, 'a record from another gym can\u2019t be deleted')

  const list = await svc.listRecords('member', { gymId, search: 'member', page: 1, limit: 10 })
  ok(list.total >= 2 && list.rows.every((r) => r.title), 'list + search work')

  console.log(`\nAll ${passed} checks passed.`)
}

main().catch((e) => { console.error('\n✗ FAILED:', e.message); process.exitCode = 1 })
  .finally(async () => { try { await mongoose.connection.dropDatabase() } catch {} await mongoose.disconnect() })
