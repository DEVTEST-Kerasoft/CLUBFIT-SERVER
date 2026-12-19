// Run: npm run test:whatsapp   (no database, no network)
import assert from 'node:assert/strict'
import {
  toWhatsAppNumber, cleanParam, fmtAmount, parseOptCommand, blockReason, nextStatus, statusFromEvent, templateIdFor,
  resolveTemplateId, WA_TYPES,
} from '../utils/whatsapp.js'
import { WA_TEMPLATE_CATALOG, renderTemplate, isValidTemplateId } from '../utils/whatsappTemplates.js'

let n = 0
const t = (name, fn) => { fn(); n++; console.log('  ✓', name) }

t('phone numbers normalise', () => {
  assert.equal(toWhatsAppNumber('98765 43210'), '919876543210')
  assert.equal(toWhatsAppNumber('098765-43210'), '919876543210')
  assert.equal(toWhatsAppNumber('+91 98765 43210'), '919876543210')
  assert.equal(toWhatsAppNumber('0091 98765 43210'), '919876543210')
  assert.equal(toWhatsAppNumber('+44 7911 123456'), '447911123456')
  assert.equal(toWhatsAppNumber('1234567890'), null)      // not an Indian mobile
  assert.equal(toWhatsAppNumber('12345'), null)
  assert.equal(toWhatsAppNumber(''), null)
  assert.equal(toWhatsAppNumber('4155550123', '1'), '14155550123')
})

t('params are flattened and never empty', () => {
  assert.equal(cleanParam('Line1\nLine2\t  x     y'), 'Line1 Line2 x y')
  assert.equal(cleanParam('   '), '-')
  assert.equal(cleanParam(null), '-')
  assert.equal(cleanParam(3), '3')
  assert.equal(cleanParam('a'.repeat(50), 10).length, 10)
})

t('amounts', () => {
  assert.equal(fmtAmount(1500), '1,500')
  assert.equal(fmtAmount(1499.5), '1,499.50')
  assert.equal(fmtAmount(125000), '1,25,000')
})

t('STOP / START parsing', () => {
  for (const x of ['STOP', 'stop', ' Stop! ', 'Unsubscribe', 'opt out', 'OPT-OUT']) assert.equal(parseOptCommand(x), 'stop', x)
  for (const x of ['START', 'start.', 'Subscribe', 'opt in']) assert.equal(parseOptCommand(x), 'start', x)
  for (const x of ['yes', 'ok', 'please do not stop the class', 'stop sending me offers please', '', null]) assert.equal(parseOptCommand(x), null, String(x))
})

const base = {
  configured: true, templateId: 'tpl', planAllows: true, gymSettings: { enabled: true, renewal: true },
  type: 'renewal', member: { isActive: true, whatsapp: { optedIn: true } }, to: '919876543210',
}
t('block reasons, in order', () => {
  assert.equal(blockReason(base), null)
  assert.equal(blockReason({ ...base, configured: false }), 'not_configured')
  assert.equal(blockReason({ ...base, templateId: '' }), 'template_missing')
  assert.equal(blockReason({ ...base, planAllows: false }), 'plan')
  assert.equal(blockReason({ ...base, gymSettings: { enabled: false } }), 'gym_disabled')
  assert.equal(blockReason({ ...base, gymSettings: { enabled: true, renewal: false } }), 'type_disabled')
  assert.equal(blockReason({ ...base, member: { isActive: false, whatsapp: { optedIn: true } } }), 'member_inactive')
  assert.equal(blockReason({ ...base, to: null }), 'bad_number')
})
t('consent is required: missing / false / non-boolean all block', () => {
  for (const w of [undefined, {}, { optedIn: false }, { optedIn: 'true' }, { optedIn: 1 }]) {
    assert.equal(blockReason({ ...base, member: { isActive: true, whatsapp: w } }), 'not_opted_in')
  }
  assert.equal(blockReason({ ...base, member: { isActive: true } }), 'not_opted_in')
})

t('delivery status only moves forward', () => {
  assert.equal(nextStatus('submitted', 'sent'), 'sent')
  assert.equal(nextStatus('read', 'delivered'), 'read')
  assert.equal(nextStatus('delivered', 'sent'), 'delivered')
  assert.equal(nextStatus('sent', 'failed'), 'failed')
  assert.equal(nextStatus('delivered', 'failed'), 'delivered')
  assert.equal(nextStatus('submitted', 'bogus'), 'submitted')
  assert.equal(statusFromEvent('enqueued'), 'submitted')
  assert.equal(statusFromEvent('READ'), 'read')
  assert.equal(statusFromEvent('x'), null)
})

t('template ids come from env', () => {
  assert.equal(templateIdFor('renewal', { GUPSHUP_TPL_RENEWAL: ' abc ' }), 'abc')
  assert.equal(templateIdFor('invoice', {}), '')
})

t('dashboard template id beats the env variable', () => {
  const env = { GUPSHUP_TPL_RENEWAL: 'from-env' }
  assert.equal(resolveTemplateId('renewal', { templates: { renewal: ' from-dash ' } }, env), 'from-dash')
  assert.equal(resolveTemplateId('renewal', { templates: { renewal: '' } }, env), 'from-env')
  assert.equal(resolveTemplateId('renewal', undefined, env), 'from-env')
  assert.equal(resolveTemplateId('invoice', {}, {}), '')
})

t('sample templates cover every kind and have matching parameters', () => {
  assert.deepEqual(WA_TEMPLATE_CATALOG.map((x) => x.type).sort(), [...WA_TYPES].sort())
  for (const tpl of WA_TEMPLATE_CATALOG) {
    const used = [...new Set([...tpl.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b)
    assert.deepEqual(used, tpl.params.map((_, i) => i + 1), `${tpl.type}: {{n}} must be 1..${tpl.params.length}`)
    assert.ok(!/\{\{\d+\}\}/.test(renderTemplate(tpl)), `${tpl.type}: preview still has a placeholder`)
    assert.ok(tpl.body.includes('STOP'), `${tpl.type}: must tell members how to opt out`)
  }
  assert.equal(renderTemplate({ body: 'Hi {{1}}, {{2}}', params: [] }, ['A', 'B']), 'Hi A, B')
})

t('template id validation', () => {
  for (const ok of ['', 'abc-123_X', '  abc  ', 'a1b2c3d4-e5f6-7890-abcd-ef1234567890']) assert.ok(isValidTemplateId(ok), ok)
  for (const bad of ['a b', 'x'.repeat(101), '<script>', 'id;drop', null, 5]) assert.ok(!isValidTemplateId(bad), String(bad))
})

console.log(`\n${n} groups passed`)
