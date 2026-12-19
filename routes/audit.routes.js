import { Router } from 'express'
import AuditLog from '../models/AuditLog.js'
import User from '../models/User.js'
import { protect, authorize } from '../middleware/auth.js'

const router = Router()
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * GET /api/audit-logs — owner only.
 * ?page &limit(≤100) &action (exact, or a prefix ending in '.') &actorId &entityType &from &to &q (text in the summary)
 */
router.get('/', protect, authorize('owner'), async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50))
    // The developer login's own actions are never shown here, however this route is reached
    // (even if the developer themselves is signed in, with owner-level access) — they're flagged
    // isDeveloper by middleware/audit.js and have their own feed at GET /api/dev/audit-logs.
    const filter = { gymId: req.gymId, isDeveloper: { $ne: true } }

    const { action, actorId, entityType, from, to, q } = req.query
    if (action) filter.action = String(action).endsWith('.') ? new RegExp(`^${escapeRe(String(action))}`) : String(action)
    if (actorId && /^[a-f0-9]{24}$/.test(actorId)) filter.actorId = actorId
    if (entityType) filter.entityType = String(entityType)
    if (q) filter.summary = new RegExp(escapeRe(String(q).slice(0, 80)), 'i')
    if (from || to) {
      filter.createdAt = {}
      if (from && !Number.isNaN(new Date(from).getTime())) filter.createdAt.$gte = new Date(from)
      if (to && !Number.isNaN(new Date(to).getTime())) { const e = new Date(to); e.setHours(23, 59, 59, 999); filter.createdAt.$lte = e }
      if (!Object.keys(filter.createdAt).length) delete filter.createdAt
    }

    const [logs, total, actions, pastActors, staff] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      AuditLog.countDocuments(filter),
      AuditLog.distinct('action', { gymId: req.gymId }),
      AuditLog.aggregate([
        { $match: { gymId: req.gymId, actorId: { $exists: true } } },
        { $group: { _id: '$actorId', name: { $last: '$actorName' } } },
        { $sort: { name: 1 } },
      ]),
      User.find({ gymId: req.gymId }).select('name role isActive').lean(),
    ])

    // WHO: every staff member of the gym (even one who hasn't done anything yet), plus anyone who has
    // acted before but has since been removed, so their history can still be filtered.
    const actors = staff.map((u) => ({ _id: u._id, name: u.name, role: u.role, active: u.isActive !== false }))
    const known = new Set(actors.map((a) => String(a._id)))
    for (const a of pastActors) if (!known.has(String(a._id))) actors.push({ _id: a._id, name: a.name, role: '', active: false, removed: true })
    actors.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))

    res.json({ logs, total, page: Math.max(1, page), pages: Math.max(1, Math.ceil(total / limit)), actions: actions.sort(), actors })
  } catch (err) { next(err) }
})

export default router
