import Gym from '../models/Gym.js'
import Member from '../models/Member.js'
import WhatsAppMessage from '../models/WhatsAppMessage.js'
import { fmtDate } from '../utils/dateFormat.js'
import {
  WA_TYPES, templateIdFor, resolveTemplateId, toWhatsAppNumber, cleanParam, fmtAmount,
  blockReason, nextStatus, statusFromEvent, parseOptCommand,
} from '../utils/whatsapp.js'
import { setConsentByPhone } from './whatsappConsent.service.js'

/**
 * WhatsApp via Gupshup (self-serve WhatsApp API, template messages).
 * Setup, template wording and the webhook URL are in server/WHATSAPP.md.
 *
 * Every business-initiated WhatsApp message must be a pre-approved template, and may
 * only go to someone who opted in. Both rules live in dispatch(), so no caller can
 * forget them: callers just say "send this kind of message to this member" and
 * dispatch() decides whether it is allowed.
 *
 * Nothing here ever throws into the caller — a WhatsApp problem must never break an
 * enrolment, a payment or a cron run. Failures are logged and (for real send attempts)
 * recorded on the WhatsAppMessage row.
 */

// CLUBFIT is a single gym with no plan tiers, so WhatsApp is available whenever it is configured and
// switched on in Settings → WhatsApp. (The gate still takes a `planAllows` flag; it is always true here.)
const PLAN_ALLOWS = true
const GYM_FIELDS = 'name settings.whatsapp'
const TIMEOUT_MS = 15_000

const cfg = () => ({
  apiKey:      String(process.env.GUPSHUP_API_KEY || '').trim(),
  appName:     String(process.env.GUPSHUP_APP_NAME || '').trim(),
  source:      String(process.env.GUPSHUP_SOURCE || '').replace(/\D/g, ''),
  baseUrl:     String(process.env.GUPSHUP_API_URL || 'https://api.gupshup.io/wa/api/v1').trim().replace(/\/+$/, ''),
  countryCode: String(process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '91').replace(/\D/g, '') || '91',
})

/** True when the platform-level Gupshup credentials are all present. */
export function isWhatsAppConfigured() {
  const c = cfg()
  return !!(c.apiKey && c.appName && c.source)
}

/* ── Wallet balance ───────────────────────────────────────────────────────── */
// Below this, WhatsApp sends can start failing for lack of funds — see getWalletBalance() and
// routes/whatsapp.routes.js GET /wallet-balance. Shown in Settings → WhatsApp (owner, manager,
// developer) and as a dashboard banner once it drops below this, same idea as the backup reminder.
export const WALLET_LOW_BALANCE_USD = 2.5

// Gupshup's wallet-balance endpoint (v1 doesn't exist — it 404s). It is an ACCOUNT-level API: it wants the
// Gupshup *portal account's* API key, which can differ from the app key used for sending messages
// (GUPSHUP_API_KEY). A message-sending key gets "401 Portal User Not Found With APIKey". So the wallet check
// uses GUPSHUP_WALLET_API_KEY when set, and falls back to GUPSHUP_API_KEY.
const walletUrls = () => [...new Set([String(process.env.GUPSHUP_WALLET_URL || '').trim(), 'https://api.gupshup.io/sm/api/v2/wallet/balance'].filter(Boolean))]
const walletKey = () => String(process.env.GUPSHUP_WALLET_API_KEY || '').trim() || cfg().apiKey
const WALLET_CACHE_MS = 5 * 60 * 1000        // Gupshup's balance barely moves minute to minute; don't hammer it every poll.
const WALLET_FAIL_CACHE_MS = 30 * 1000       // …but a FAILURE is only remembered briefly, so a fix is picked up almost at once.
const WALLET_ERROR = 'Couldn’t reach Gupshup to check the balance. Please try again shortly.'
let walletCache = null   // { at, result }

const clip = (s, n = 160) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** One attempt at one URL → { balance, currency } or { problem } (a short, log-safe reason). */
async function fetchWallet(url, apiKey) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { headers: { apikey: apiKey, Accept: 'application/json' }, signal: ctrl.signal })
    const text = await res.text()
    let data; try { data = JSON.parse(text) } catch { data = null }
    // Gupshup has returned the figure at the top level and nested under walletResponse.
    const raw = data?.balance ?? data?.walletResponse?.balance ?? data?.wallet?.balance
    const balance = typeof raw === 'string' ? Number(raw.replace(/[^0-9.\-]/g, '')) : Number(raw)
    if (res.ok && raw !== undefined && raw !== null && raw !== '' && Number.isFinite(balance)) {
      return { balance, currency: data?.currency || data?.walletResponse?.currency || data?.wallet?.currency || 'USD' }
    }
    return { problem: res.ok ? `HTTP ${res.status} but no balance in the reply: ${clip(text)}` : `HTTP ${res.status}: ${clip(text)}` }
  } catch (e) {
    return { problem: e.name === 'AbortError' ? `timed out after ${TIMEOUT_MS / 1000}s` : `${e.cause?.code || e.name}: ${clip(e.message)}` }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Current Gupshup wallet balance, or an explanation of why it can't be shown right now. Never
 * throws. Cached briefly since several staff can have the dashboard open polling this at once.
 * On failure `error` is the plain-language message for everyone; `detail` is the technical reason
 * (which URL, what Gupshup answered) — routes/whatsapp.routes.js only passes that on to the developer login.
 */
export async function getWalletBalance({ fresh = false } = {}) {
  if (!isWhatsAppConfigured()) return { configured: false }
  const ttl = walletCache?.result?.error ? WALLET_FAIL_CACHE_MS : WALLET_CACHE_MS
  if (!fresh && walletCache && Date.now() - walletCache.at < ttl) return walletCache.result

  const c = cfg()
  const problems = []
  let result
  for (const url of walletUrls()) {
    const r = await fetchWallet(url, walletKey())
    if (!r.problem) {
      result = { configured: true, balance: r.balance, currency: r.currency, low: r.balance < WALLET_LOW_BALANCE_USD, checkedAt: new Date().toISOString() }
      break
    }
    problems.push(`${url} → ${r.problem}`)
  }
  if (!result) {
    console.warn('[gupshup] wallet balance check failed:\n  ' + problems.join('\n  '))
    const hint = /HTTP 401/.test(problems.join('\n')) && !process.env.GUPSHUP_WALLET_API_KEY
      ? '\nHint: the wallet API needs your Gupshup portal account API key — set GUPSHUP_WALLET_API_KEY in server/.env.' : ''
    result = { configured: true, error: WALLET_ERROR, detail: problems.join('\n') + hint }
  }

  walletCache = { at: Date.now(), result }
  return result
}

const mask = (to) => `••••${String(to).slice(-4)}`

/* ── Gupshup HTTP ─────────────────────────────────────────────────────────── */

async function gupshupPost(path, fields) {
  const c = cfg()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${c.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', apikey: c.apiKey },
      body: new URLSearchParams(fields).toString(),
      signal: ctrl.signal,
    })
    const text = await res.text()
    let data
    try { data = JSON.parse(text) } catch { data = { raw: text.slice(0, 300) } }
    return { ok: res.ok && data?.status !== 'error', status: res.status, data }
  } finally {
    clearTimeout(timer)
  }
}

const sendTemplateRaw = ({ to, templateId, params }) => {
  const c = cfg()
  return gupshupPost('/template/msg', {
    channel: 'whatsapp',
    source: c.source,
    destination: to,
    'src.name': c.appName,
    template: JSON.stringify({ id: templateId, params }),
  })
}

/** Free-form reply, allowed only inside the 24h window after the member messaged us (used for STOP / START confirmations). */
async function sendSessionText(to, text) {
  try {
    const c = cfg()
    await gupshupPost('/msg', {
      channel: 'whatsapp',
      source: c.source,
      destination: to,
      'src.name': c.appName,
      message: JSON.stringify({ type: 'text', text }),
    })
  } catch (e) {
    console.error('[WhatsApp] session reply failed:', e.message)
  }
}

/* ── Gate + send ──────────────────────────────────────────────────────────── */

async function resolveGym(gym, gymId) {
  if (gym && gym.settings !== undefined) return gym
  return Gym.findById(gym?._id || gymId).select(GYM_FIELDS)
}

/**
 * Can WhatsApp be used for `type` at all (Gupshup set up, template ready, gym switch on)?
 * Doesn't look at any member. `type` may be omitted to check only the setup / master switch.
 * Returns { available, reason }.
 */
export async function getAvailability(gymOrId, type = null) {
  const gym = typeof gymOrId === 'object' && gymOrId?.settings !== undefined
    ? gymOrId
    : await Gym.findById(gymOrId?._id || gymOrId).select(GYM_FIELDS)
  const reason = blockReason({
    configured: isWhatsAppConfigured(),
    templateId: type ? resolveTemplateId(type, gym?.settings?.whatsapp) : 'n/a',
    planAllows: PLAN_ALLOWS,
    gymSettings: gym?.settings?.whatsapp,
    type,
    member: { isActive: true, whatsapp: { optedIn: true } },
    to: 'n/a',
  })
  return { available: !reason, reason }
}

/**
 * The gatekeeper every message goes through.
 *   member     – Member doc (needs phone, isActive, whatsapp)
 *   gym        – optional Gym doc; reloaded if it lacks settings
 *   type       – one of WA_TYPES
 *   build      – (gym) => string[]   template parameters, in template order
 *   dedupeKey  – optional; a second dispatch with the same key is dropped
 * Resolves to { sent, reason?, messageId? } and never rejects.
 */
export async function dispatch({ member, gym, type, build, dedupeKey }) {
  try {
    if (!WA_TYPES.includes(type)) return { sent: false, reason: 'bad_type' }

    gym = await resolveGym(gym, member?.gymId)
    const c = cfg()
    const templateId = resolveTemplateId(type, gym?.settings?.whatsapp)
    const to = toWhatsAppNumber(member?.phone, c.countryCode)

    const reason = blockReason({
      configured: isWhatsAppConfigured(),
      templateId,
      planAllows: PLAN_ALLOWS,
      gymSettings: gym?.settings?.whatsapp,
      type, member, to,
    })
    if (reason) return { sent: false, reason }

    const params = build(gym).map((v) => cleanParam(v))

    let log
    try {
      log = await WhatsAppMessage.create({
        gymId: member.gymId, memberId: member._id, type, to, templateId, params,
        status: 'queued', ...(dedupeKey ? { dedupeKey } : {}),
      })
    } catch (e) {
      if (e?.code === 11000) return { sent: false, reason: 'duplicate' }
      throw e
    }

    let res
    try {
      res = await sendTemplateRaw({ to, templateId, params })
    } catch (e) {
      res = { ok: false, data: { message: e.name === 'AbortError' ? 'Gupshup timed out' : e.message } }
    }

    if (res.ok) {
      await WhatsAppMessage.updateOne({ _id: log._id }, { $set: { status: 'submitted', gupshupMessageId: res.data?.messageId } })
      return { sent: true, messageId: res.data?.messageId }
    }

    const error = String(res.data?.message || res.data?.raw || `HTTP ${res.status}`).slice(0, 300)
    console.error(`[WhatsApp] ${type} to ${mask(to)} failed:`, error)
    // Free the dedupe key: the message never left, so a retry must be allowed.
    await WhatsAppMessage.updateOne({ _id: log._id }, { $set: { status: 'failed', error }, $unset: { dedupeKey: 1 } })
    return { sent: false, reason: 'send_failed', error }
  } catch (err) {
    console.error(`[WhatsApp] ${type} dispatch error:`, err.message)
    return { sent: false, reason: 'error', error: err.message }
  }
}

/* ── The messages ─────────────────────────────────────────────────────────── */

const isoDay = (d) => new Date(d).toISOString().slice(0, 10)

function portalLink(path = '') {
  const base = String(process.env.MEMBER_PORTAL_URL || '').trim().replace(/\/+$/, '')
  return base ? `${base}${path}` : 'your member app → Billing'
}

/** 3-days-before renewal reminder. Template params: name, gym, days left, expiry date. */
export function sendRenewalReminderWA({ member, gym, daysLeft, expiryDate }) {
  const expiry = expiryDate || fmtDate(member.membershipExpiryDate)
  return dispatch({
    member, gym, type: 'renewal',
    dedupeKey: `renewal:${member._id}:${isoDay(member.membershipExpiryDate)}`,
    build: (g) => [member.name, g.name, daysLeft, expiry],
  })
}

/** Birthday greeting. Template params: name, gym. */
export function sendBirthdayWA({ member, gym }) {
  return dispatch({
    member, gym, type: 'birthday',
    dedupeKey: `birthday:${member._id}:${new Date().getFullYear()}`,
    build: (g) => [member.name, g.name],
  })
}

/** Invoice / payment receipt. Template params: name, gym, invoice no., plan, amount, link. One per invoice, ever. */
export function sendInvoiceWA({ member, gym, invoice, planName }) {
  return dispatch({
    member, gym, type: 'invoice',
    dedupeKey: `invoice:${invoice._id}`,
    build: (g) => [member.name, g.name, invoice.invoiceNumber, planName || 'Membership', fmtAmount(invoice.totalAmount), portalLink('/billing')],
  })
}

/** Welcome after enrolment. Template params: name, gym, plan, valid-until date. */
export function sendWelcomeWA({ member, gym, planName, expiryDate }) {
  return dispatch({
    member, gym, type: 'welcome',
    dedupeKey: `welcome:${member._id}`,
    build: (g) => [member.name, g.name, planName || 'Membership', expiryDate || fmtDate(member.membershipExpiryDate)],
  })
}

/** One important announcement to one member. Template params: name, gym, title, message. */
export function sendAnnouncementWA({ member, gym, announcement }) {
  return dispatch({
    member, gym, type: 'announcement',
    dedupeKey: `announcement:${announcement._id}:${member._id}`,
    build: (g) => [member.name, g.name, announcement.title, announcement.body],
  })
}

/**
 * Sends an important announcement to the opted-in members among `memberIds`, ten at a
 * time so a big gym doesn't open hundreds of connections at once.
 * Resolves to { eligible, sent }.
 */
export async function broadcastAnnouncementWA({ gym, announcement, memberIds }) {
  gym = await resolveGym(gym, announcement.gymId)
  const { available } = await getAvailability(gym, 'announcement')
  if (!available) return { eligible: 0, sent: 0 }

  const members = await Member.find({ _id: { $in: memberIds }, 'whatsapp.optedIn': true, isActive: { $ne: false } })
  let sent = 0
  for (let i = 0; i < members.length; i += 10) {
    const results = await Promise.all(members.slice(i, i + 10).map((member) => sendAnnouncementWA({ member, gym, announcement })))
    sent += results.filter((r) => r.sent).length
  }
  return { eligible: members.length, sent }
}

/* ── Gupshup webhook (delivery receipts + STOP / START replies) ───────────── */

async function applyDeliveryEvent(p) {
  const status = statusFromEvent(p?.type)
  // enqueued / failed carry the Gupshup id in `id`; sent / delivered / read carry it in `gsId` (and the WhatsApp id in `id`).
  const gsId = p?.gsId || p?.id
  if (!status || !gsId) return { ignored: true }

  const log = await WhatsAppMessage.findOne({ gupshupMessageId: gsId }).select('status')
  if (!log) return { ignored: true }

  const next = nextStatus(log.status, status)
  if (next === log.status) return { ignored: true }

  const $set = { status: next }
  if (next === 'failed') {
    const code = p?.payload?.code
    const reason = p?.payload?.reason
    $set.error = [code, reason].filter(Boolean).join(' — ').slice(0, 300) || 'Delivery failed'
  }
  await WhatsAppMessage.updateOne({ _id: log._id }, { $set })
  return { updated: true }
}

const STOP_REPLY  = 'You’ve been unsubscribed from WhatsApp updates from your gym. Reply START any time to turn them back on.'
const START_REPLY = 'WhatsApp updates are back on. Reply STOP any time to turn them off.'

async function applyInboundMessage(p) {
  if (p?.type !== 'text') return { ignored: true }
  const command = parseOptCommand(p?.payload?.text)
  if (!command) return { ignored: true }

  const phone = p?.source || p?.sender?.phone
  const optedIn = command === 'start'
  const { matched, changed } = await setConsentByPhone(phone, optedIn, 'whatsapp_reply')
  if (matched > 0) await sendSessionText(String(phone).replace(/\D/g, ''), optedIn ? START_REPLY : STOP_REPLY)
  return { command, matched, changed }
}

async function applyUserEvent(p) {
  // Gupshup's own opt-out signal is always honoured. Its "opted-in" is not treated as consent
  // here: we only record an opt-in the member actually asked for (portal toggle, START, or staff).
  if (p?.type === 'opted-out' && p?.phone) {
    const { changed } = await setConsentByPhone(p.phone, false, 'whatsapp_reply')
    return { optedOut: changed }
  }
  return { ignored: true }
}

/** Entry point for POST /api/webhooks/gupshup. Never throws. */
export async function handleGupshupEvent(body) {
  try {
    switch (body?.type) {
      case 'message-event': return await applyDeliveryEvent(body.payload)
      case 'message':       return await applyInboundMessage(body.payload)
      case 'user-event':    return await applyUserEvent(body.payload)
      default:              return { ignored: true }
    }
  } catch (err) {
    console.error('[WhatsApp] webhook handling failed:', err.message)
    return { error: true }
  }
}

/* ── Status for the Settings screen ───────────────────────────────────────── */

export async function getGymStatus(gymId) {
  const [gym, optedIn, total] = await Promise.all([
    Gym.findById(gymId).select(GYM_FIELDS).lean(),
    Member.countDocuments({ gymId, isActive: { $ne: false }, 'whatsapp.optedIn': true }),
    Member.countDocuments({ gymId, isActive: { $ne: false } }),
  ])
  return {
    configured: isWhatsAppConfigured(),
    planAllows: PLAN_ALLOWS,
    templatesReady: Object.fromEntries(WA_TYPES.map((t) => [t, !!resolveTemplateId(t, gym?.settings?.whatsapp)])),
    optedIn,
    totalActive: total,
  }
}

/* ── Message templates screen ─────────────────────────────────────────────── */

/** For each kind: where its template ID comes from — 'dashboard', 'server' (env) or null — and the dashboard-saved ID. */
export async function getTemplateSetup(gymId) {
  const gym = await Gym.findById(gymId).select(GYM_FIELDS).lean()
  const saved = gym?.settings?.whatsapp?.templates || {}
  return Object.fromEntries(WA_TYPES.map((type) => {
    const dashboardId = String(saved[type] || '').trim()
    const source = dashboardId ? 'dashboard' : templateIdFor(type) ? 'server' : null
    return [type, { source, templateId: dashboardId }]
  }))
}

/**
 * Sends ONE template with its sample values to a number the owner types in — to check a freshly approved
 * template before going live. Not tied to a member (so no opt-in is needed: the owner is messaging their own
 * phone) and not written to the member delivery log. Resolves to { ok, error? } and never rejects.
 */
export async function sendTestTemplate({ gymId, type, phone, params }) {
  try {
    if (!WA_TYPES.includes(type)) return { ok: false, error: 'Unknown template.' }
    if (!isWhatsAppConfigured()) return { ok: false, error: 'WhatsApp isn’t set up on the server yet (Gupshup keys missing).' }
    const gym = await Gym.findById(gymId).select(GYM_FIELDS).lean()
    const templateId = resolveTemplateId(type, gym?.settings?.whatsapp)
    if (!templateId) return { ok: false, error: 'Save this template’s ID first.' }
    const to = toWhatsAppNumber(phone, cfg().countryCode)
    if (!to) return { ok: false, error: 'That doesn’t look like a valid mobile number.' }
    const res = await sendTemplateRaw({ to, templateId, params: params.map((v) => cleanParam(v)) })
    if (res.ok) return { ok: true }
    return { ok: false, error: String(res.data?.message || res.data?.raw || `HTTP ${res.status}`).slice(0, 300) }
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'Gupshup timed out' : err.message }
  }
}
