/**
 * Pure helpers for the WhatsApp (Gupshup) integration — no database, no network —
 * so the rules that matter (who may be messaged, what a number looks like, how a
 * "STOP" is read) can be unit-tested on their own. See scripts/testWhatsapp.js.
 */

/** Message kinds. Each one has its own approved template (env GUPSHUP_TPL_<KIND>) and its own gym on/off switch. */
export const WA_TYPES = ['renewal', 'birthday', 'invoice', 'announcement', 'welcome']

export const templateEnvKey = (type) => `GUPSHUP_TPL_${String(type).toUpperCase()}`
export const templateIdFor = (type, env = process.env) => String(env[templateEnvKey(type)] || '').trim()

/**
 * The template to use for `type`: the ID saved in the dashboard (gym settings) wins, otherwise the
 * GUPSHUP_TPL_* environment variable. Empty string when neither is set.
 */
export const resolveTemplateId = (type, gymWhatsAppSettings, env = process.env) =>
  String(gymWhatsAppSettings?.templates?.[type] || '').trim() || templateIdFor(type, env)

/**
 * Member-typed phone → the E.164 digits WhatsApp wants (no "+"), or null when it
 * can't be a WhatsApp number.
 *   "98765 43210" / "098765-43210" / "+91 98765 43210" / "0091 98765 43210" → "919876543210"
 * A bare 10-digit number gets `defaultCc`. For India (91) it must also look like a
 * mobile (starts 6–9); anything with 11–15 digits is assumed to carry its own country code.
 */
export function toWhatsAppNumber(phone, defaultCc = '91') {
  let d = String(phone ?? '').replace(/\D/g, '')
  if (!d) return null
  if (d.startsWith('00')) d = d.slice(2)                       // 0091… international prefix
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1) // 098765…  trunk prefix
  if (d.length === 10) {
    if (defaultCc === '91' && !/^[6-9]/.test(d)) return null    // not an Indian mobile
    return `${defaultCc}${d}`
  }
  if (d.length >= 11 && d.length <= 15) return d
  return null
}

/**
 * Template parameter hygiene. WhatsApp rejects a parameter that is empty, contains
 * line breaks / tabs, or has 4+ spaces in a row — and a rejected parameter means the
 * whole message is lost — so every value is flattened and never left blank.
 */
export function cleanParam(value, max = 1000) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim()
  return s || '-'
}

/** "Rs"-free rupee amount for templates that carry the ₹ symbol themselves: 1500 → "1,500", 1499.5 → "1,499.50". */
export function fmtAmount(n) {
  const v = Number(n) || 0
  return v.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })
}

const STOP_WORDS = new Set(['stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit', 'optout', 'opt out', 'opt-out'])
// Opting IN by reply is deliberately strict: no "yes"/"ok", which could be an answer to anything.
const START_WORDS = new Set(['start', 'subscribe', 'unstop', 'optin', 'opt in', 'opt-in'])

/** A member's reply → 'stop' | 'start' | null. Whole-message match only, so "please don't stop the class" is ignored. */
export function parseOptCommand(text) {
  const t = String(text ?? '').toLowerCase().replace(/[^a-z\s-]/g, ' ').replace(/\s+/g, ' ').trim()
  if (STOP_WORDS.has(t)) return 'stop'
  if (START_WORDS.has(t)) return 'start'
  return null
}

/**
 * Why a message can't be sent right now, or null if it can. The order is the order
 * of "who to blame" — platform setup first, then the gym, then the member.
 */
export function blockReason({ configured, templateId, planAllows, gymSettings, type, member, to }) {
  if (!configured) return 'not_configured'
  if (!templateId) return 'template_missing'
  if (!planAllows) return 'plan'
  const s = gymSettings || {}
  if (s.enabled === false) return 'gym_disabled'
  if (type && s[type] === false) return 'type_disabled'
  if (!member || member.isActive === false) return 'member_inactive'
  if (member.whatsapp?.optedIn !== true) return 'not_opted_in'
  if (!to) return 'bad_number'
  return null
}

/** Delivery states in the order they happen. 'failed' is handled separately. */
const RANK = { queued: 0, submitted: 1, sent: 2, delivered: 3, read: 4 }

/**
 * Webhook events can arrive out of order ("read" before "delivered"), so a status only
 * ever moves forward. A late "failed" can still override anything short of delivered.
 */
export function nextStatus(current, incoming) {
  if (incoming === 'failed') return (RANK[current] ?? 0) >= RANK.delivered ? current : 'failed'
  if (!(incoming in RANK)) return current
  if (current === 'failed') return incoming === 'delivered' || incoming === 'read' ? incoming : current
  return (RANK[incoming] > (RANK[current] ?? 0)) ? incoming : current
}

/** Gupshup message-event type → our status ("enqueued" means Gupshup accepted it: that is 'submitted'). */
export function statusFromEvent(type) {
  switch (String(type || '').toLowerCase()) {
    case 'enqueued': return 'submitted'
    case 'sent': return 'sent'
    case 'delivered': return 'delivered'
    case 'read': return 'read'
    case 'failed': return 'failed'
    default: return null
  }
}
