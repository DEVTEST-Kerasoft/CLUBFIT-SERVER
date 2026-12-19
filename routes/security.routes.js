import { Router } from 'express'
import User from '../models/User.js'
import StaffSession from '../models/StaffSession.js'
import BlockedDevice from '../models/BlockedDevice.js'
import { protect, authorize } from '../middleware/auth.js'
import { revokeSessions } from '../services/session.service.js'
import { DEVICE_ID_RE } from '../utils/sessionTokens.js'
import { deviceDetail } from '../utils/deviceInfo.js'

const router = Router()
const OBJECT_ID = /^[a-f0-9]{24}$/

// Everything here is owner only: who is signed in where, and the power to end it.
router.use(protect, authorize('owner'))

/**
 * GET /api/security/sessions
 * → { currentSessionId, currentDeviceId, staff: [{ _id, name, role, secondaryRole, isActive, lastLoginAt, sessions: [...] }], blocked: [...] }
 * Every staff member is listed (even with no signed-in device); each session is a device they are signed in on right now.
 */
router.get('/sessions', async (req, res, next) => {
  try {
    const gymId = req.gymId
    const [users, sessions, blocked] = await Promise.all([
      User.find({ gymId }).select('name email role secondaryRole isActive lastLoginAt').lean(),
      StaffSession.find({ gymId, revokedAt: null, expiresAt: { $gt: new Date() } })
        .select('-refreshHash -prevRefreshHash -prevValidUntil').sort({ lastActiveAt: -1 }).lean(),
      BlockedDevice.find({ gymId }).sort({ createdAt: -1 }).lean(),
    ])

    const blockedIds = new Set(blocked.map((b) => b.deviceId))
    const byUser = new Map()
    for (const s of sessions) {
      const k = String(s.userId)
      if (!byUser.has(k)) byUser.set(k, [])
      byUser.get(k).push({
        _id: s._id, deviceId: s.deviceId, deviceName: s.deviceName, browser: s.browser, os: s.os, deviceType: s.deviceType,
        label: s.label, detail: deviceDetail(s), ip: s.ip, signedInAt: s.createdAt, lastActiveAt: s.lastActiveAt,
        current: String(s._id) === String(req.authSession.id),
        blocked: blockedIds.has(s.deviceId),
      })
    }

    const roleOrder = { owner: 0, manager: 1, trainer: 2, receptionist: 3 }
    const staff = users
      .map((u) => ({ ...u, sessions: byUser.get(String(u._id)) || [] }))
      .filter((u) => u.isActive !== false || u.sessions.length)
      .sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9) || String(a.name).localeCompare(String(b.name)))

    res.json({
      currentSessionId: req.authSession.id, currentDeviceId: req.authSession.deviceId,
      staff,
      blocked: blocked.map((b) => ({ _id: b._id, deviceId: b.deviceId, label: b.label, detail: b.detail, lastUser: b.lastUser, note: b.note, blockedByName: b.blockedByName, blockedAt: b.createdAt })),
    })
  } catch (err) { next(err) }
})

// DELETE /api/security/sessions/:id — sign one device out.
router.delete('/sessions/:id', async (req, res, next) => {
  try {
    if (!OBJECT_ID.test(req.params.id)) return res.status(400).json({ message: 'Invalid device session.' })
    if (String(req.params.id) === String(req.authSession.id)) {
      return res.status(400).json({ message: 'That is the device you are using right now. Use Sign out in the menu instead.' })
    }
    const n = await revokeSessions({ _id: req.params.id, gymId: req.gymId }, 'owner')
    if (!n) return res.status(404).json({ message: 'That device is no longer signed in.' })
    res.json({ message: 'Signed out', revoked: n })
  } catch (err) { next(err) }
})

// POST /api/security/staff/:userId/sign-out-all — sign a person out of every device (the owner's own current device is kept).
router.post('/staff/:userId/sign-out-all', async (req, res, next) => {
  try {
    if (!OBJECT_ID.test(req.params.userId)) return res.status(400).json({ message: 'Invalid staff member.' })
    const user = await User.findOne({ _id: req.params.userId, gymId: req.gymId }).select('name')
    if (!user) return res.status(404).json({ message: 'Staff member not found' })
    const filter = { userId: user._id }
    if (String(user._id) === String(req.user._id)) filter._id = { $ne: req.authSession.id }
    const n = await revokeSessions(filter, 'owner')
    res.json({ message: n ? `Signed ${user.name} out of ${n} device${n === 1 ? '' : 's'}` : `${user.name} was not signed in anywhere`, revoked: n })
  } catch (err) { next(err) }
})

// POST /api/security/devices/:deviceId/block { note? } — nobody can sign in from this device until it is unblocked; live sessions end now.
router.post('/devices/:deviceId/block', async (req, res, next) => {
  try {
    const { deviceId } = req.params
    if (!DEVICE_ID_RE.test(deviceId) && !/^s-[a-f0-9]{24}$/.test(deviceId)) return res.status(400).json({ message: 'Invalid device.' })
    if (deviceId === req.authSession.deviceId) return res.status(400).json({ message: 'You can’t block the device you are using right now.' })

    const last = await StaffSession.findOne({ gymId: req.gymId, deviceId }).sort({ lastActiveAt: -1 }).populate('userId', 'name').lean()
    if (!last) return res.status(404).json({ message: 'Device not found.' })

    await BlockedDevice.findOneAndUpdate(
      { gymId: req.gymId, deviceId },
      { $set: {
          label: last.label, detail: deviceDetail(last), lastUser: last.userId?.name,
          note: String(req.body?.note || '').trim().slice(0, 120) || undefined,
          blockedBy: req.user._id, blockedByName: req.user.name,
      } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    )
    const n = await revokeSessions({ gymId: req.gymId, deviceId }, 'blocked')
    res.json({ message: 'Device blocked', revoked: n })
  } catch (err) { next(err) }
})

// DELETE /api/security/devices/:deviceId/block — allow the device to sign in again.
router.delete('/devices/:deviceId/block', async (req, res, next) => {
  try {
    const r = await BlockedDevice.deleteOne({ gymId: req.gymId, deviceId: req.params.deviceId })
    if (!r.deletedCount) return res.status(404).json({ message: 'That device is not blocked.' })
    res.json({ message: 'Device unblocked' })
  } catch (err) { next(err) }
})

export default router
