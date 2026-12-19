import { Router } from 'express'
import DevSession from '../models/DevSession.js'
import AuditLog from '../models/AuditLog.js'
import { protect, requireDeveloper } from '../middleware/auth.js'
import { revokeDevSessions } from '../services/devAuth.service.js'
import { deviceDetail } from '../utils/deviceInfo.js'
import { KINDS, isKind, listRecords, previewDelete, runDelete } from '../services/devDataCleanup.service.js'

const router = Router()
const OBJECT_ID = /^[a-f0-9]{24}$/

/**
 * Everything here is the developer's OWN view of their own devices and activity — the
 * counterpart to routes/security.routes.js and routes/audit.routes.js, but never merged into
 * what those show the gym owner. Only a signed-in developer (see middleware/auth.js `protect`'s
 * dev-token branch) may use any of this.
 */
router.use(protect, requireDeveloper)

/**
 * GET /api/dev/sessions
 * → { currentSessionId, sessions: [...] } — every device the developer is currently signed in on.
 */
router.get('/sessions', async (req, res, next) => {
  try {
    const sessions = await DevSession.find({ revokedAt: null, expiresAt: { $gt: new Date() } })
      .select('-refreshHash -prevRefreshHash -prevValidUntil').sort({ lastActiveAt: -1 }).lean()

    res.json({
      currentSessionId: req.authSession.id,
      sessions: sessions.map((s) => ({
        _id: s._id, deviceId: s.deviceId, deviceName: s.deviceName, browser: s.browser, os: s.os, deviceType: s.deviceType,
        label: s.label, detail: deviceDetail(s), ip: s.ip, signedInAt: s.createdAt, lastActiveAt: s.lastActiveAt,
        current: String(s._id) === String(req.authSession.id),
      })),
    })
  } catch (err) { next(err) }
})

// DELETE /api/dev/sessions/:id — sign one of the developer's own OTHER devices out.
router.delete('/sessions/:id', async (req, res, next) => {
  try {
    if (!OBJECT_ID.test(req.params.id)) return res.status(400).json({ message: 'Invalid device session.' })
    if (String(req.params.id) === String(req.authSession.id)) {
      return res.status(400).json({ message: 'That is the device you are using right now.' })
    }
    const n = await revokeDevSessions({ _id: req.params.id }, 'logout')
    if (!n) return res.status(404).json({ message: 'That device is no longer signed in.' })
    res.json({ message: 'Signed out', revoked: n })
  } catch (err) { next(err) }
})

/**
 * GET /api/dev/audit-logs — the developer's own activity only (flagged isDeveloper: true by
 * middleware/audit.js). This never appears on GET /api/audit-logs, the owner's Security → Audit
 * log, whoever is signed in when that's called.
 * ?page &limit(≤100)
 */
router.get('/audit-logs', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50))
    const filter = { isDeveloper: true }

    const [logs, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      AuditLog.countDocuments(filter),
    ])

    res.json({ logs, total, page, pages: Math.max(1, Math.ceil(total / limit)) })
  } catch (err) { next(err) }
})

/* ── Test-data cleanup ────────────────────────────────────────────────────────
 * Permanently deletes members, leads, attendance, PT plans / assignments / sessions and staff
 * accounts, with everything attached to them. Developer login only (router.use above) — for
 * clearing out test records. The normal app only archives; this really removes.
 *
 *   GET    /api/dev/data/:kind?search&page&limit   → { rows, total, page, pages }
 *   GET    /api/dev/data/:kind/:id/preview         → what WOULD be removed (counts), nothing touched
 *   DELETE /api/dev/data/:kind/:id                 → does it; body-less, the UI asks for confirmation first
 * kind: member | lead | attendance | pt-plan | member-pt-plan | pt-session | staff
 */
router.use('/data/:kind', (req, res, next) => {
  if (!isKind(req.params.kind)) return res.status(404).json({ message: `Unknown record type. Use one of: ${KINDS.join(', ')}.` })
  next()
})

router.get('/data/:kind', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25))
    res.json(await listRecords(req.params.kind, { gymId: req.gymId, search: req.query.search || '', page, limit }))
  } catch (err) { next(err) }
})

router.get('/data/:kind/:id/preview', async (req, res, next) => {
  try {
    if (!OBJECT_ID.test(req.params.id)) return res.status(400).json({ message: 'Invalid record id.' })
    const preview = await previewDelete(req.params.kind, req.params.id, req.gymId)
    if (!preview) return res.status(404).json({ message: 'That record no longer exists.' })
    res.json(preview)
  } catch (err) { next(err) }
})

router.delete('/data/:kind/:id', async (req, res, next) => {
  try {
    if (!OBJECT_ID.test(req.params.id)) return res.status(400).json({ message: 'Invalid record id.' })
    const result = await runDelete(req.params.kind, req.params.id, req.gymId)
    if (!result) return res.status(404).json({ message: 'That record no longer exists.' })

    // Recorded in the developer's own log only (isDeveloper: true) — never in the owner's audit log.
    const total = result.removed.reduce((n, r) => n + r.count, 0)
    await AuditLog.create({
      gymId: req.gymId, actorName: req.user.name, actorRole: req.user.role, isDeveloper: true,
      action: `dev.delete_${req.params.kind.replace(/-/g, '_')}`, entityType: req.params.kind, entityId: req.params.id,
      summary: `Permanently deleted ${result.singular} “${result.title}” (${total} record${total === 1 ? '' : 's'} affected)`.slice(0, 500),
      details: { removed: result.removed },
      ip: req.ip, deviceId: req.authSession?.deviceId, device: req.authSession?.label, deviceDetail: req.authSession?.detail,
    }).catch((e) => console.error('[dev-cleanup] audit failed:', e.message))

    res.json({ message: `Deleted ${result.singular} “${result.title}”.`, removed: result.removed })
  } catch (err) { next(err) }
})

export default router
