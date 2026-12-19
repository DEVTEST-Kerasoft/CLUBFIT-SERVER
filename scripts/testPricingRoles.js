// Run: npm run test:pricing   (no database, no network)
import assert from 'node:assert/strict'
import { priceInvoice, parseRoundOff, computeDiscount } from '../utils/pricing.js'
import { extractTax, GST_RATES, DEFAULT_GST_RATE } from '../utils/tax.js'
import { rolesOf, hasRole, hasAnyRole, isScopedTrainer, withRole, secondaryRoleError } from '../utils/roles.js'
import { PERMISSIONS, defaultsFor } from '../utils/permissionCatalog.js'
import MembershipPlan from '../models/MembershipPlan.js'
import PTPlan from '../models/PTPlan.js'
import Member from '../models/Member.js'
import { isTenDigitPhone, isValidEmail, emailKey } from '../utils/identity.js'
import Invoice from '../models/Invoice.js'
import User from '../models/User.js'

let n = 0
const t = (name, fn) => { fn(); n++; console.log('  ✓', name) }

t('GST defaults to 5% everywhere', () => {
  assert.equal(DEFAULT_GST_RATE, 5)
  assert.ok(GST_RATES.includes(0) && GST_RATES.includes(5) && GST_RATES.includes(18))
  assert.equal(new MembershipPlan({}).taxRate, 5)
  assert.equal(new Invoice({}).taxRate, 5)
  assert.deepEqual(extractTax(1050), { baseAmount: 1000, taxAmount: 50, totalAmount: 1050 })     // no rate given → 5%
  assert.equal(priceInvoice(1050).taxAmount, 50)
  assert.equal(priceInvoice(1180, 18).taxAmount, 180)                                           // other rates still work
  assert.equal(priceInvoice(1000, 0).taxAmount, 0)                                              // 0% is respected, not turned into the default
})

t('round off is an extra discount; GST is charged on what is finally paid', () => {
  const a = priceInvoice(2100, 5, 100, 0)
  assert.equal(a.totalAmount, 2000); assert.equal(a.roundOffAmount, 0)
  const b = priceInvoice(2100, 5, 100, 50)                       // coupon ₹100 + desk round off ₹50
  assert.equal(b.listAmount, 2100); assert.equal(b.discountAmount, 100); assert.equal(b.roundOffAmount, 50)
  assert.equal(b.totalAmount, 1950); assert.equal(b.baseAmount + b.taxAmount, 1950)
  assert.equal(b.taxAmount, Math.round((1950 - 1950 / 1.05) * 100) / 100)
  const c = priceInvoice(1000, 5, 0, 20.5)
  assert.equal(c.totalAmount, 979.5)
})

t('round off can never push the amount below zero', () => {
  const x = priceInvoice(500, 5, 400, 9999)
  assert.equal(x.roundOffAmount, 100); assert.equal(x.totalAmount, 0)
  assert.equal(priceInvoice(500, 5, 0, -50).roundOffAmount, 0)            // negative ignored
  assert.equal(priceInvoice(500, 5, 0, 'abc').roundOffAmount, 0)
})

t('typed round off is validated', () => {
  assert.deepEqual(parseRoundOff('', 1000), { value: 0 })
  assert.deepEqual(parseRoundOff(undefined, 1000), { value: 0 })
  assert.deepEqual(parseRoundOff('50', 1000), { value: 50 })
  assert.deepEqual(parseRoundOff(12.345, 1000), { value: 12.35 })
  assert.deepEqual(parseRoundOff(1000, 1000), { value: 1000 })
  assert.match(parseRoundOff(1000.01, 1000).error, /more than the amount payable/)
  assert.match(parseRoundOff(-1, 1000).error, /0 or more/)
  assert.match(parseRoundOff('x', 1000).error, /number of rupees/)
})

t('coupon maths is unchanged', () => {
  assert.equal(computeDiscount({ type: 'percent', value: 10 }, 1000), 100)
  assert.equal(computeDiscount({ type: 'flat', value: 5000 }, 1000), 1000)
})

t('plans and PT plans are permissions the owner can switch per role; managers have them by default', () => {
  for (const key of ['plans.manage', 'ptplans.manage']) {
    const p = PERMISSIONS.find((x) => x.key === key)
    assert.ok(p, key); assert.deepEqual(p.defaults, ['manager'])
    assert.ok(defaultsFor('manager').includes(key)); assert.ok(!defaultsFor('receptionist').includes(key))
  }
})

t('two roles: helpers treat a person as holding both', () => {
  const both = { role: 'receptionist', secondaryRole: 'trainer' }
  assert.deepEqual(rolesOf(both), ['receptionist', 'trainer'])
  assert.deepEqual(rolesOf({ role: 'manager' }), ['manager'])
  assert.ok(hasRole(both, 'trainer') && hasRole(both, 'receptionist') && !hasRole(both, 'manager'))
  assert.ok(hasAnyRole(both, ['owner', 'trainer'])); assert.ok(!hasAnyRole(both, ['owner', 'manager']))
  assert.deepEqual(withRole('trainer'), { $or: [{ role: 'trainer' }, { secondaryRole: 'trainer' }] })
})

t('a trainer who is also a manager keeps the manager view; trainer + receptionist stays scoped', () => {
  assert.equal(isScopedTrainer({ role: 'trainer' }), true)
  assert.equal(isScopedTrainer({ role: 'receptionist', secondaryRole: 'trainer' }), true)
  assert.equal(isScopedTrainer({ role: 'trainer', secondaryRole: 'receptionist' }), true)
  assert.equal(isScopedTrainer({ role: 'manager', secondaryRole: 'trainer' }), false)
  assert.equal(isScopedTrainer({ role: 'owner' }), false)
  assert.equal(isScopedTrainer({ role: 'receptionist' }), false)
})

t('second-role validation', () => {
  assert.equal(secondaryRoleError('trainer', 'receptionist'), null)
  assert.equal(secondaryRoleError('trainer', ''), null)
  assert.equal(secondaryRoleError('trainer', null), null)
  assert.match(secondaryRoleError('trainer', 'trainer'), /different/)
  assert.match(secondaryRoleError('trainer', 'owner'), /Invalid/)
  assert.match(secondaryRoleError('trainer', 'admin'), /Invalid/)
  assert.match(secondaryRoleError('owner', 'trainer'), /owner/)
})

t('the User model accepts a second role and rejects a bad one', () => {
  assert.equal(new User({ secondaryRole: 'trainer' }).validateSync()?.errors?.secondaryRole, undefined)
  assert.ok(new User({ secondaryRole: 'owner' }).validateSync()?.errors?.secondaryRole)
})

t('PT plans carry GST (5% default); the fee is GST-inclusive', () => {
  assert.equal(new PTPlan({}).taxRate, 5)
  const r = priceInvoice(8000, new PTPlan({ fee: 8000 }).taxRate, 0)
  assert.equal(r.totalAmount, 8000)
  assert.equal(r.baseAmount, 7619.05)
  assert.equal(r.taxAmount, 380.95)
  assert.equal(priceInvoice(8000, 0, 0).taxAmount, 0)   // 0% (exempt) still works
})

t('member phone must be exactly 10 digits; email must look right and has one comparison key', () => {
  assert.ok(isTenDigitPhone('9876543210'))
  for (const bad of ['98765 43210', '+919876543210', '987654321', '98765432101', '98765-43210', 'abcdefghij', '', null]) assert.equal(isTenDigitPhone(bad), false, String(bad))
  assert.ok(isValidEmail('sam@example.com') && !isValidEmail('sam@example') && !isValidEmail('sam @example.com') && !isValidEmail('sam'))
  assert.equal(emailKey('S.am+gym@GoogleMail.com'), emailKey('sam@gmail.com'))   // same inbox = same key
  const m = new Member({ name: 'A', phone: '9876543210', email: 'Sam@Example.com' }); m.validateSync()
  assert.equal(m.emailKey, 'sam@example.com')
  const none = new Member({ name: 'B', phone: '9876543211' }); none.validateSync()
  assert.equal(none.emailKey, undefined)
})

console.log(`\n${n} groups passed`)
