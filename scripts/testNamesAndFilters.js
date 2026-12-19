/**
 * Integration test — `npm run test:names` (needs a MongoDB; default mongodb://127.0.0.1:27017, override with
 * TEST_MONGO_URI). Works in its own throw-away database and drops it at the end.
 *
 * Proves:  names/emails are normalised on EVERY kind of write (create, save, update, upsert, bulk insert) ·
 *          the dashboard "pending" figure includes part-paid invoices (balance only) ·
 *          the new Settings permissions work (default, grant, edit ⇒ view, owner always).
 */
import mongoose from 'mongoose'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import url from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'
import http from 'node:http'

process.env.JWT_SECRET = 's3cret'
const base = (process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017').replace(/\/+$/, '')
let passed = 0
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log(`  ✓ ${msg}`) }
const eq = (a, b, msg) => { assert.deepEqual(a, b, `${msg} — got ${JSON.stringify(a)}`); passed++; console.log(`  ✓ ${msg}`) }

async function main() {
  await mongoose.connect(`${base}/clubfit_names_test_${Date.now()}`)
  const dir = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..')
  for (const f of fs.readdirSync(path.join(dir, 'models'))) await import(`../models/${f}`)
  const { formatPersonName, formatEmail, formatSenderEmail, formatHeading } = await import('../utils/textFormat.js')
  const M = (n) => mongoose.model(n)
  const { ensureGym, getGymId } = await import('../services/gym.service.js')
  await ensureGym(); const gymId = getGymId()

  console.log('\nFormatter')
  eq(formatPersonName('  jOHN   mcdonald '), 'John Mcdonald', 'mixed case + extra spaces')
  eq(formatPersonName('PRIYA RAJ KUMAR'), 'Priya Raj Kumar', 'ALL CAPS first / middle / last')
  eq(formatPersonName("anne-marie o'neil"), "Anne-Marie O'Neil", 'hyphen and apostrophe')
  eq(formatPersonName('k. ravi'), 'K. Ravi', 'initials')
  eq(formatPersonName('ÉLODIE müller'), 'Élodie Müller', 'accented letters')
  eq(formatEmail('  Priya.R@GMAIL.Com '), 'priya.r@gmail.com', 'email lower-cased and trimmed')
  eq(formatSenderEmail('CLUBFIT Gym <Hello@CLUBFIT.IN>'), 'CLUBFIT Gym <hello@clubfit.in>', 'sender keeps its display name, address lower-cased')
  eq(formatSenderEmail('Hello@CLUBFIT.IN'), 'hello@clubfit.in', 'plain sender address lower-cased')

  console.log('\nHeadings (names of things)')
  eq(formatHeading('  full body   beginner '), 'Full Body Beginner', 'plan name capitalised, spaces tidied')
  eq(formatHeading('pull up and push up'), 'Pull Up and Push Up', 'small words stay lower case inside a heading')
  eq(formatHeading('the big lift'), 'The Big Lift', '…but not at the start')
  eq([formatHeading('HIIT cardio'), formatHeading('TRX row')], ['HIIT Cardio', 'TRX Row'], 'acronyms keep the capitals typed')
  eq([formatHeading('21s'), formatHeading('tricep push-down (bar)')], ['21s', 'Tricep Push-down (bar)'], 'words not starting with a letter are left alone')
  const dc = await import('../utils/exerciseCatalogDefaults.js'); const pp = await import('../data/prebuiltPlans.js')
  const seeded = [...dc.DEFAULT_CATEGORIES.map((c) => c.label), ...Object.values(dc.DEFAULT_EXERCISES).flat()]
  const walk = (o) => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (['name', 'label', 'title'].includes(k) && typeof v === 'string') seeded.push(v); else walk(v) } }
  Object.values(pp).forEach(walk)
  eq(seeded.filter((n) => formatHeading(n) !== n), [], `none of the ${seeded.length} seeded plan / exercise / category names change (so the seeders can't create duplicates)`)
  eq(new (M('MembershipPlan'))({ gymId: new mongoose.Types.ObjectId(), name: 'gold   annual plan' }).name, 'Gold Annual Plan', 'MembershipPlan.name setter')
  eq(new (M('Equipment'))({ gymId: new mongoose.Types.ObjectId(), name: 'olympic barbell' }).name, 'Olympic Barbell', 'Equipment.name setter')
  eq(new (M('Announcement'))({ gymId: new mongoose.Types.ObjectId(), title: 'new batch timings' }).title, 'New Batch Timings', 'Announcement.title setter')
  const eqId = (await M('Equipment').collection.insertOne({ gymId, name: 'old bench' })).insertedId
  await M('Equipment').updateOne({ _id: eqId }, { $set: { name: 'adjustable BENCH' } })
  eq((await M('Equipment').findById(eqId).lean()).name, 'Adjustable BENCH', 'heading applied on update too')
  const nested = new (M('WorkoutPlan'))({ gymId: new mongoose.Types.ObjectId(), name: 'my plan', days: [{ day: 'mon', exercises: [{ name: 'bench press' }] }] })
  eq([nested.name, nested.days[0].exercises[0].name], ['My Plan', 'bench press'], 'the plan name is formatted but exercise names inside it are left as typed')

  console.log('\nEvery way of writing a name / email')
  const m = await M('Member').create({ gymId, name: 'rOHAN sharma', phone: '9000000001', email: ' Rohan@Mail.COM ', emergencyContact: { name: 'MEERA sharma', phone: '9' } })
  eq([m.name, m.email, m.emergencyContact.name], ['Rohan Sharma', 'rohan@mail.com', 'Meera Sharma'], 'create()')
  m.name = 'rohan KUMAR sharma'; await m.save()
  eq((await M('Member').findById(m._id).lean()).name, 'Rohan Kumar Sharma', 'save() after edit — first, middle, last')
  await M('Member').updateOne({ _id: m._id }, { $set: { name: 'aRJUN rao', email: 'ARJUN@X.COM' } })
  let r = await M('Member').findById(m._id).lean(); eq([r.name, r.email], ['Arjun Rao', 'arjun@x.com'], 'updateOne($set)')
  await M('Member').findByIdAndUpdate(m._id, { name: 'vikram SINGH' })
  eq((await M('Member').findById(m._id).lean()).name, 'Vikram Singh', 'findByIdAndUpdate()')
  await M('Member').updateMany({ _id: m._id }, { 'emergencyContact.name': 'SUNITA devi' })
  eq((await M('Member').findById(m._id).lean()).emergencyContact.name, 'Sunita Devi', 'updateMany() on a nested name')
  const ins = await M('Lead').insertMany([{ gymId, name: 'new LEAD one', phone: '9111111111', email: 'LEAD@X.COM' }])
  eq([ins[0].name, ins[0].email], ['New Lead One', 'lead@x.com'], 'insertMany()')
  const up = await M('Lead').findOneAndUpdate({ gymId, phone: '9222222222' }, { $set: { name: 'upsert PERSON', stage: 'new' } }, { upsert: true, new: true })
  eq(up.name, 'Upsert Person', 'upsert')
  const u = await M('User').create({ gymId, name: 'trainer TOM', email: 'Tom@GYM.com', role: 'trainer', passwordHash: 'x' })
  eq([u.name, u.email], ['Trainer Tom', 'tom@gym.com'], 'staff (User)')
  eq((await M('User').findOne({ email: 'TOM@GYM.COM' }))?.name, 'Trainer Tom', 'sign-in lookup by an upper-case email still finds the account')
  const w = await M('MemberWaiver').create({ gymId, memberId: m._id, signedName: 'rohan SHARMA', guardianName: 'PARENT name', version: 1, textSnapshot: 't' }).catch(() => null)
  if (w) eq([w.signedName, w.guardianName], ['Rohan Sharma', 'Parent Name'], 'signed waiver names')

  console.log('\nSearching by name still works (the setter must not break search regexes)')
  const found = await M('Member').find({ gymId, $or: [{ name: { $regex: 'vik', $options: 'i' } }, { email: { $regex: 'VIK', $options: 'i' } }] })
  ok(found.length === 1, 'case-insensitive regex search finds "Vikram Singh" from "vik"')
  ok((await M('Member').find({ gymId, name: { $regex: '9000', $options: 'i' } })).length === 0, 'digits in a search are untouched')

  console.log('\nDashboard figures')
  const now = new Date(); const day = 864e5
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastMonth = new Date(monthStart.getTime() - day)
  const mk = (over) => M('Member').collection.insertOne({ gymId, isActive: true, phone: String(Math.random()).slice(2, 12), createdAt: now, ...over })
  await mk({ name: 'A1', membershipStatus: 'active', membershipExpiryDate: new Date(now.getTime() + 3 * day) })
  await mk({ name: 'A2', membershipStatus: 'active', membershipExpiryDate: new Date(now.getTime() + 20 * day) })
  await mk({ name: 'A3', membershipStatus: 'active', membershipExpiryDate: new Date(now.getTime() + 90 * day), createdAt: lastMonth })
  await mk({ name: 'E1', membershipStatus: 'expired', membershipExpiryDate: new Date(now.getTime() - 5 * day), createdAt: lastMonth })

  // invoices: pending 1000, partial 1000 (400 received), paid this month 500, paid last month 700, cancelled 300
  const inv = (over) => M('Invoice').collection.insertOne({ gymId, memberId: m._id, type: 'membership', totalAmount: 0, amountPaid: 0, createdAt: now, ...over })
  await inv({ status: 'pending', totalAmount: 1000 })
  await inv({ status: 'partial', totalAmount: 1000, amountPaid: 400 })
  await inv({ status: 'paid', totalAmount: 500, amountPaid: 500, paidAt: now })
  await inv({ status: 'paid', totalAmount: 700, amountPaid: 700, paidAt: lastMonth })
  await inv({ status: 'cancelled', totalAmount: 300 })
  await inv({ status: 'pending', totalAmount: 250, type: 'pt' })
  await M('Lead').collection.insertMany([{ gymId, name: 'L1', phone: '1', stage: 'contacted' }, { gymId, name: 'L2', phone: '2', stage: 'lost' }])
  await M('Complaint').collection.insertMany([{ gymId, status: 'open' }, { gymId, status: 'in-progress' }, { gymId, status: 'resolved' }])

  // real routes, mounted in a mini app with a real signed-in owner
  const owner = await M('User').create({ gymId, name: 'Boss', email: 'boss@x.com', role: 'owner', passwordHash: 'x', isActive: true })
  const mgr = await M('User').create({ gymId, name: 'Mgr', email: 'mgr@x.com', role: 'manager', passwordHash: 'x', isActive: true })
  const rec = await M('User').create({ gymId, name: 'Rec', email: 'rec@x.com', role: 'receptionist', passwordHash: 'x', isActive: true })
  const sess = async (user, deviceId) => (await M('StaffSession').collection.insertOne({ userId: user._id, deviceId, expiresAt: new Date(Date.now() + 9e8), createdAt: new Date() })).insertedId
  const tok = async (user, d) => jwt.sign({ id: String(user._id), sid: String(await sess(user, d)) }, 's3cret')
  const [tOwner, tMgr, tRec] = [await tok(owner, 'o'), await tok(mgr, 'm'), await tok(rec, 'r')]
  const app = express(); app.use(express.json())
  const mount = async (p, f) => app.use(p, (await import(`../routes/${f}.js`)).default)
  await mount('/api/dashboard', 'dashboard.routes'); await mount('/api/gym', 'gym.routes'); await mount('/api/permissions', 'permissions.routes')
  app.use((err, req, res, next) => res.status(err.status || 500).json({ message: err.message }))
  const srv = http.createServer(app).listen(0); const port = srv.address().port
  const call = async (method, p, t, body) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${p}`, { method, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    return [res.status, await res.json().catch(() => ({}))]
  }

  const [, dash] = await call('GET', '/dashboard', tOwner)
  eq(dash.revenue.pendingCount, 3, 'dashboard pending count = pending + part-paid (3 invoices)')
  eq(dash.revenue.pendingAmount, 1000 + 600 + 250, 'pending amount = 1000 + (1000 − 400 received) + 250 — only the balance of a part-paid invoice')

  console.log('\nSettings permissions')
  const [, perms] = await call('GET', '/permissions', tOwner)
  ok(perms.catalog.some((p) => p.key === 'settings.view') && perms.catalog.some((p) => p.key === 'settings.edit'), 'both appear in the owner\u2019s permission list')
  eq([perms.roles.manager.includes('settings.view'), perms.roles.manager.includes('settings.edit')], [true, false], 'default: manager can open Settings, not change it (as before)')
  eq(perms.roles.receptionist.includes('settings.view'), false, 'default: receptionist can\u2019t open Settings')
  let [s1] = await call('PATCH', '/gym/settings', tMgr, { phone: '1' }); eq(s1, 403, 'manager (default) is refused when saving settings')
  let [s2] = await call('PATCH', '/gym/settings', tRec, { phone: '1' }); eq(s2, 403, 'receptionist is refused when saving settings')
  const [s3] = await call('PATCH', '/gym/settings', tOwner, { phone: '9876543210', settings: { replyTo: 'Hello@GYM.IN', emailFrom: 'CLUBFIT <Info@GYM.IN>' } }); eq(s3, 200, 'owner can save')
  const g = await M('Gym').findById(gymId).lean(); eq([g.settings.replyTo, g.settings.emailFrom], ['hello@gym.in', 'CLUBFIT <info@gym.in>'], 'gym reply-to / from stored lower-case')
  await call('PUT', '/permissions', tOwner, { roles: { manager: ['settings.edit'] } })
  const [, me] = await call('GET', '/permissions/me', tMgr)
  ok(me.access.includes('settings.edit') && me.access.includes('settings.view'), 'granting "change" also gives "open" (edit ⇒ view)')
  const [s4] = await call('PATCH', '/gym/settings', tMgr, { phone: '9000011111' }); eq(s4, 200, 'manager can save once the owner grants it')
  const [s5, b5] = await call('PATCH', '/gym/settings', tMgr, { settings: { rolePermissions: { manager: ['settings.edit', 'members.manage'] } } })
  const g2 = await M('Gym').findById(gymId).lean()
  ok(s5 === 200 && JSON.stringify(g2.settings.rolePermissions.manager) === JSON.stringify(['settings.edit']), 'a manager can NOT escalate by writing permissions through the settings endpoint')
  await call('PUT', '/permissions', tOwner, { roles: { receptionist: ['settings.view'] } })
  const [, me2] = await call('GET', '/permissions/me', tRec); eq(me2.access, ['settings.view'], 'owner can give a receptionist the Settings page')
  await call('POST', '/permissions/reset', tOwner)

  srv.close()
  console.log(`\nAll ${passed} checks passed.`)
}

main().catch((e) => { console.error('\n✗ FAILED:', e.message); process.exitCode = 1 })
  .finally(async () => { try { await mongoose.connection.dropDatabase() } catch {} await mongoose.disconnect() })
