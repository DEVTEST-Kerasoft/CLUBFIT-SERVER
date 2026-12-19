import { Router }   from 'express'
import jwt          from 'jsonwebtoken'
import crypto       from 'crypto'
import bcrypt        from 'bcryptjs'
import { body, validationResult } from 'express-validator'
import Gym  from '../models/Gym.js'
import User from '../models/User.js'
import { protect } from '../middleware/auth.js'
import { getEffectivePermissions } from '../services/permissions.service.js'
import { sendPasswordResetEmail } from '../services/email.service.js'
import { BRAND } from '../config/brand.js'
import StaffSession from '../models/StaffSession.js'
import DevSession from '../models/DevSession.js'
import { startSession, rotateSession, revokeSessions, findBlockedDevice } from '../services/session.service.js'
import { verifyDevCredentials, startDevSession, rotateDevSession, revokeDevSessions } from '../services/devAuth.service.js'
import { getGym } from '../services/gym.service.js'
import { cleanDeviceId, refreshMatches, sessionEndedMessage } from '../utils/sessionTokens.js'

const router = Router()

function validate(req, res) {
  const errors = validationResult(req)
  if (!errors.isEmpty()) { res.status(400).json({ message: errors.array()[0].msg }); return false }
  return true
}

// POST /api/auth/login
router.post('/login',
  [
    body('email').isEmail().withMessage('Valid email required'),
    body('password').notEmpty().withMessage('Password is required'),
  ],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const { email, password } = req.body

      // Developer login: a separate credential pair kept only in server/.env (never a User
      // document), so there's no staff row for the gym owner to ever notice. Checked first since
      // this email will never match a real account. Gets full owner-level access on this
      // dashboard, but on its own session (DevSession) and audit trail (isDeveloper: true) —
      // both kept out of anything the owner sees (see routes/security.routes.js, routes/audit.routes.js).
      if (await verifyDevCredentials(email, password)) {
        const deviceId = cleanDeviceId(req.body.deviceId)
        const gym = await getGym('name slug logo')
        const { accessToken, refreshToken } = await startDevSession({ req, deviceId })
        return res.json({
          accessToken, refreshToken,
          user: {
            id: 'developer', name: process.env.DEV_LOGIN_NAME || 'Developer', email: process.env.DEV_LOGIN_EMAIL,
            role: 'owner', secondaryRole: null, gymId: gym?._id, isDeveloper: true,
            access: await getEffectivePermissions(gym?._id, 'owner'),
          },
          gym,
        })
      }

      const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash')

      if (!user || !(await user.comparePassword(password))) {
        return res.status(401).json({ message: 'Invalid email or password' })
      }
      if (!user.isActive) return res.status(403).json({ message: 'Account is deactivated' })

      const gym = await Gym.findById(user.gymId).select('name slug logo')

      // A device the owner has blocked can't sign in (checked after the password, so it says nothing to strangers).
      const deviceId = cleanDeviceId(req.body.deviceId)
      if (await findBlockedDevice(user.gymId, deviceId)) {
        return res.status(403).json({ message: sessionEndedMessage('blocked'), code: 'DEVICE_BLOCKED' })
      }

      user.lastLoginAt = new Date()
      await user.save({ validateBeforeSave: false })
      const { accessToken, refreshToken } = await startSession({ user, req, deviceId })

      res.json({
        accessToken, refreshToken,
        user: {
          id: user._id, name: user.name, email: user.email, role: user.role, secondaryRole: user.secondaryRole || null, gymId: user.gymId,
          access: await getEffectivePermissions(user.gymId, user.role, user.secondaryRole), // what this role may do (owner-configurable)
        },
        gym,
      })
    } catch (err) { next(err) }
  }
)

// POST /api/auth/refresh
router.post('/refresh', async (req, res, next) => {
  const { refreshToken } = req.body
  const expired = { message: 'Your session has expired. Please sign in again.', code: 'SESSION_ENDED' }
  if (!refreshToken) return res.status(401).json(expired)
  try {
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET)
    if (!decoded.sid) return res.status(401).json(expired)   // issued before sessions existed

    if (decoded.dev === true) {
      const devSession = await DevSession.findOne({ _id: decoded.sid }).select('+refreshHash +prevRefreshHash +prevValidUntil')
      if (!devSession || !refreshMatches(devSession, refreshToken)) return res.status(401).json(expired)
      if (devSession.revokedAt || devSession.expiresAt <= new Date()) {
        return res.status(401).json({ message: sessionEndedMessage(devSession.revokedReason), code: 'SESSION_ENDED' })
      }
      return res.json(await rotateDevSession(devSession, req))
    }

    const session = await StaffSession.findOne({ _id: decoded.sid, userId: decoded.id }).select('+refreshHash +prevRefreshHash +prevValidUntil')
    if (!session || !refreshMatches(session, refreshToken)) return res.status(401).json(expired)
    if (session.revokedAt || session.expiresAt <= new Date()) {
      return res.status(401).json({ message: sessionEndedMessage(session.revokedReason), code: 'SESSION_ENDED' })
    }

    const user = await User.findById(decoded.id).select('isActive gymId')
    if (!user || !user.isActive) return res.status(401).json({ message: sessionEndedMessage('deactivated'), code: 'SESSION_ENDED' })
    if (await findBlockedDevice(user.gymId, session.deviceId)) {
      await revokeSessions({ _id: session._id }, 'blocked')
      return res.status(401).json({ message: sessionEndedMessage('blocked'), code: 'SESSION_ENDED' })
    }

    res.json(await rotateSession(session, req))
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') return res.status(401).json(expired)
    next(err)
  }
})

// POST /api/auth/logout
router.post('/logout', protect, async (req, res, next) => {
  try {
    if (req.authSession.isDeveloper) await revokeDevSessions({ _id: req.authSession.id }, 'logout')
    else await revokeSessions({ _id: req.authSession.id }, 'logout')
    res.json({ message: 'Logged out' })
  } catch (err) { next(err) }
})

// PATCH /api/auth/change-password — signed-in user changes their own password
router.patch('/change-password',
  protect,
  [
    body('currentPassword').notEmpty().withMessage('Current password is required'),
    body('newPassword').isLength({ min: 6 }).withMessage('New password must be at least 6 characters'),
  ],
  async (req, res, next) => {
    if (!validate(req, res)) return
    if (req.user.isDeveloper) {
      return res.status(400).json({ message: 'The developer login\u2019s password is set in the server\u2019s environment configuration, not from the dashboard.' })
    }
    try {
      const user = await User.findById(req.user._id).select('+passwordHash')
      const ok = await user.comparePassword(req.body.currentPassword)
      if (!ok) return res.status(401).json({ message: 'Current password is incorrect' })

      // User.passwordHash isn't auto-hashed by a pre-save hook in this
      // schema, so hash it explicitly here to match comparePassword's
      // bcrypt.compare usage.
      user.passwordHash = await bcrypt.hash(req.body.newPassword, 10)
      await user.save({ validateBeforeSave: false })
      // Every OTHER device is signed out; this one stays signed in.
      await revokeSessions({ userId: user._id, _id: { $ne: req.authSession.id } }, 'password')

      res.json({ message: 'Password changed successfully' })
    } catch (err) { next(err) }
  }
)

// POST /api/auth/forgot-password — request a reset link by email
router.post('/forgot-password',
  [body('email').isEmail().withMessage('Valid email required')],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const user = await User.findOne({ email: req.body.email.toLowerCase() })

      // Always respond the same way whether or not the email exists, so
      // this endpoint can't be used to enumerate registered accounts.
      const genericResponse = { message: 'If an account exists for that email, a reset link has been sent.' }
      if (!user) return res.json(genericResponse)

      const rawToken = crypto.randomBytes(32).toString('hex')
      user.resetPasswordToken = crypto.createHash('sha256').update(rawToken).digest('hex')
      user.resetPasswordExpires = new Date(Date.now() + 60 * 60 * 1000) // 1 hour
      await user.save({ validateBeforeSave: false })

      const gym = await Gym.findById(user.gymId).select('name')
      const resetUrl = `${process.env.CLIENT_URL || ''}/reset-password/${rawToken}`

      sendPasswordResetEmail({ to: user.email, gymName: gym?.name, resetUrl })
        .catch((e) => console.error('[forgot-password] Failed to send email:', e.message))

      res.json(genericResponse)
    } catch (err) { next(err) }
  }
)

// POST /api/auth/reset-password/:token — set a new password using a reset link
router.post('/reset-password/:token',
  [body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters')],
  async (req, res, next) => {
    if (!validate(req, res)) return
    try {
      const hashedToken = crypto.createHash('sha256').update(req.params.token).digest('hex')
      const user = await User.findOne({
        resetPasswordToken: hashedToken,
        resetPasswordExpires: { $gt: new Date() },
      }).select('+resetPasswordToken +resetPasswordExpires')

      if (!user) return res.status(400).json({ message: 'This reset link is invalid or has expired' })

      user.passwordHash = await bcrypt.hash(req.body.password, 10)
      user.resetPasswordToken = undefined
      user.resetPasswordExpires = undefined
      await user.save({ validateBeforeSave: false })
      await revokeSessions({ userId: user._id }, 'password') // sign out every device

      res.json({ message: 'Password reset successfully. You can now sign in.' })
    } catch (err) { next(err) }
  }
)

// GET /api/auth/me
router.get('/me', protect, async (req, res) => {
  const gym = await Gym.findById(req.gymId).select('name slug logo')
  const access = await getEffectivePermissions(req.gymId, req.user.role, req.user.secondaryRole)
  const user = typeof req.user.toObject === 'function' ? req.user.toObject() : req.user
  res.json({ user: { ...user, access }, gym })
})

export default router
