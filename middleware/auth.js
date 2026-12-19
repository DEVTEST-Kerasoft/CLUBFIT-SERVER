import jwt from 'jsonwebtoken'
import User from '../models/User.js'
import StaffSession from '../models/StaffSession.js'
import DevSession from '../models/DevSession.js'
import { sessionEndedMessage } from '../utils/sessionTokens.js'
import { deviceDetail } from '../utils/deviceInfo.js'
import { devOr } from '../utils/errors.js'
import { hasAnyRole } from '../utils/roles.js'
import { getGymId } from '../services/gym.service.js'

/**
 * The developer has no row in the Users collection (see services/devAuth.service.js) — this
 * builds the same shape `req.user` would have for a real owner, purely in memory, so every
 * existing owner-gated route/UI treats the developer as a full owner. `isDeveloper: true` is how
 * the rest of the app (middleware/audit.js, routes/audit.routes.js, routes/security.routes.js)
 * knows to keep it out of anything the gym owner sees.
 */
function devUser(gymId) {
  return {
    name: process.env.DEV_LOGIN_NAME || 'Developer',
    email: process.env.DEV_LOGIN_EMAIL || '',
    role: 'owner',
    secondaryRole: undefined,
    isActive: true,
    isDeveloper: true,
    gymId,
    permissions: { payroll: { view: true, edit: true, approve: true, delete: true } },
  }
}

export async function protect(req, res, next) {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Please sign in to continue.' })
  }

  const token = header.split(' ')[1]

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    // Tokens issued before sessions existed carry no session id: sign in again once.
    if (!decoded.sid) return res.status(401).json({ message: 'Your session has expired. Please sign in again.', code: 'SESSION_ENDED' })

    // Developer token (see routes/auth.routes.js "/login" dev-credentials branch): its session
    // lives in DevSession, not StaffSession, and there is no User document to load.
    if (decoded.dev === true) {
      const session = await DevSession.findOne({ _id: decoded.sid }).select('-refreshHash -prevRefreshHash -prevValidUntil').lean()
      if (!session || session.revokedAt || session.expiresAt <= new Date()) {
        return res.status(401).json({ message: sessionEndedMessage(session?.revokedReason), code: 'SESSION_ENDED' })
      }

      req.user  = devUser(getGymId())
      req.gymId = req.user.gymId
      req.authSession = { id: session._id, deviceId: session.deviceId, label: session.label, detail: deviceDetail(session), isDeveloper: true }

      if (!session.lastActiveAt || Date.now() - new Date(session.lastActiveAt).getTime() > 5 * 60 * 1000) {
        DevSession.updateOne({ _id: session._id }, { $set: { lastActiveAt: new Date(), ip: req.ip } }).catch(() => {})
      }
      return next()
    }

    const [user, session] = await Promise.all([
      User.findById(decoded.id).select('-passwordHash -refreshToken'),
      StaffSession.findOne({ _id: decoded.sid, userId: decoded.id }).select('-refreshHash -prevRefreshHash -prevValidUntil').lean(),
    ])

    if (!user || !user.isActive) {
      return res.status(401).json({ message: 'This account is no longer active. Please contact the gym owner.' })
    }
    // The owner can end a session (sign out / block a device) at any time; it stops working immediately.
    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      return res.status(401).json({ message: sessionEndedMessage(session?.revokedReason), code: 'SESSION_ENDED' })
    }

    req.user  = user
    req.gymId = user.gymId
    // Which device this request came from (used by Security → Devices and the audit log).
    req.authSession = { id: session._id, deviceId: session.deviceId, label: session.label, detail: deviceDetail(session) }

    // "Last active" shown to the owner: refreshed at most every 5 minutes, never blocks the request.
    if (!session.lastActiveAt || Date.now() - new Date(session.lastActiveAt).getTime() > 5 * 60 * 1000) {
      StaffSession.updateOne({ _id: session._id }, { $set: { lastActiveAt: new Date(), ip: req.ip } }).catch(() => {})
    }
    next()
  } catch {
    return res.status(401).json({ message: 'Your session has expired. Please sign in again.' })
  }
}

export function authorize(...roles) {
  return (req, res, next) => {
    if (!hasAnyRole(req.user, roles)) {
      return res.status(403).json({
        message: devOr(`Role '${req.user.role}' is not allowed to access this resource`, 'You don\u2019t have permission to do that.'),
      })
    }
    next()
  }
}

/** Route guard for routes/dev.routes.js — only a signed-in developer may pass. */
export function requireDeveloper(req, res, next) {
  if (!req.user?.isDeveloper) {
    return res.status(403).json({ message: devOr('Developer-only route', 'You don\u2019t have permission to do that.') })
  }
  next()
}

/**
 * Staff self-service routes ("my attendance", "my leave requests", "my reimbursements", ...)
 * assume the signed-in user has their own staff record to attach things to — and some of those
 * fields (e.g. LeaveRequest.staffId) are required. The developer login has no such record (see
 * devUser() above, where `_id` is deliberately left unset), so block these up front with a clear
 * message instead of a confusing validation error deep inside the route. Mount with
 * `router.use('/my', blockDeveloperSelfService)` ahead of the self-service sub-routes — see
 * routes/leave.routes.js, routes/reimbursement.routes.js, routes/staffPayroll.routes.js.
 */
export function blockDeveloperSelfService(req, res, next) {
  if (req.user?.isDeveloper) {
    return res.status(400).json({ message: 'The developer login has no staff record of its own, so it can\u2019t use staff self-service features like this one.' })
  }
  next()
}
