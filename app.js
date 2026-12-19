import 'dotenv/config'   // loads + validates .env — must be first
import express from 'express'
import mongoose from 'mongoose'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import rateLimit from 'express-rate-limit'
import * as rateLimitPkg from 'express-rate-limit' // for ipKeyGenerator (v8+); absent on v7, handled below
import jwt from 'jsonwebtoken'

import connectDB from './config/db.js'
import { ensureGym, ensureOwner } from './services/gym.service.js'
import errorHandler from './middleware/errorHandler.js'
import { isMaintenance } from './utils/maintenance.js'
import { getRestoreJob } from './services/dbRestore.service.js'
import { startRenewalReminderJob } from './jobs/renewalReminders.js'
import { startBirthdayJob } from './jobs/birthdayGreetings.js'
import { startPTPlanReminderJob } from './jobs/ptPlanReminders.js'
import { startHydrationRemindersJob } from './jobs/hydrationReminders.js'
import { startFreezeAutoResumeJob } from './jobs/freezeAutoResume.js'

// ── Routes ────────────────────────────────────────────────────────────────
import authRoutes from './routes/auth.routes.js'
import leadRoutes from './routes/lead.routes.js'
import memberRoutes from './routes/member.routes.js'
import planRoutes from './routes/plan.routes.js'
import ptPlanRoutes from './routes/ptPlan.routes.js'
import memberPTPlanRoutes from './routes/memberPTPlan.routes.js'
import trainerAvailabilityRoutes from './routes/trainerAvailability.routes.js'
import invoiceRoutes from './routes/invoice.routes.js'
import attendanceRoutes from './routes/attendance.routes.js'
import dashboardRoutes from './routes/dashboard.routes.js'
import analyticsRoutes from './routes/analytics.routes.js'
import financeRoutes from './routes/finance.routes.js'
import memberPortalCrowdRoutes from './routes/memberPortal.crowd.routes.js'
import { startDuesReminderJob } from './jobs/duesReminders.js'
import workoutRoutes from './routes/workout.routes.js'
import staffRoutes from './routes/staff.routes.js'
import staffPayrollRoutes from './routes/staffPayroll.routes.js'
import gymRoutes from './routes/gym.routes.js'
import memberPortalAuthRoutes from './routes/memberPortal.auth.routes.js'
import memberPortalRoutes from './routes/memberPortal.routes.js'
import memberPortalChatRoutes from './routes/memberPortal.chat.routes.js'
import ptSessionRoutes from './routes/ptSession.routes.js'
import workoutLogRoutes from './routes/workoutLog.routes.js'
import memberLogsRoutes from './routes/memberLogs.routes.js'
import memberPortalLogSharingRoutes from './routes/memberPortal.logSharing.routes.js'
import memberPortalPTRoutes from './routes/memberPortal.ptSession.routes.js'
import equipmentRoutes from './routes/equipment.routes.js'
import articleRoutes from './routes/article.routes.js'
import memberPortalArticleRoutes from './routes/memberPortal.articles.routes.js'
import workoutLibraryRoutes from './routes/workoutLibrary.routes.js'
import memberPortalEquipmentRoutes from './routes/memberPortal.equipment.routes.js'
import exerciseCatalogRoutes from './routes/exerciseCatalog.routes.js'
import memberPortalExerciseCatalogRoutes from './routes/memberPortal.exerciseCatalog.routes.js'
import memberPortalWorkoutLibraryRoutes from './routes/memberPortal.workoutLibrary.routes.js'
import memberPortalPushRoutes from './routes/memberPortal.push.routes.js'
import staffPushRoutes from './routes/push.routes.js'
import memberPortalFoodScanRoutes from './routes/memberPortal.foodScan.routes.js'
import memberPortalPTPlanRoutes from './routes/memberPortal.ptPlan.routes.js'
import memberPortalAttendanceCheckinRoutes from './routes/memberPortal.attendanceCheckin.routes.js'
import memberPortalWorkoutLogRoutes from './routes/memberPortal.workoutLog.routes.js'
import memberPortalExercisePRRoutes from './routes/memberPortal.exercisePR.routes.js'
import exercisePRRoutes from './routes/exercisePR.routes.js'
import memberPortalPaymentRoutes from './routes/memberPortal.payment.routes.js'
import webhookRoutes from './routes/webhook.routes.js'
import couponRoutes from './routes/coupon.routes.js'
import waiverRoutes from './routes/waiver.routes.js'
import permissionsRoutes from './routes/permissions.routes.js'
import auditRoutes from './routes/audit.routes.js'
import securityRoutes from './routes/security.routes.js'
import exportRoutes from './routes/export.routes.js'
import memberPortalWaiverRoutes from './routes/memberPortal.waiver.routes.js'
import devRoutes from './routes/dev.routes.js'
import { auditTrail } from './middleware/audit.js'
import announcementRoutes from './routes/announcement.routes.js'
import whatsappRoutes from './routes/whatsapp.routes.js'
import memberPortalWhatsAppRoutes from './routes/memberPortal.whatsapp.routes.js'
import gupshupWebhookRoutes from './routes/gupshup.webhook.routes.js'
import challengeRoutes from './routes/challenge.routes.js'
import memberPortalProgressRoutes from './routes/memberPortal.progress.routes.js'
import memberPortalEngagementRoutes from './routes/memberPortal.engagement.routes.js'
import memberPortalNotificationRoutes from './routes/memberPortal.notifications.routes.js'
import memberPortalAutoRenewRoutes from './routes/memberPortal.autoRenew.routes.js'
import { startAutoRenewJob } from './jobs/autoRenew.js'
import { startBackupReminderJob } from './jobs/backupReminder.js'
import backupRoutes from './routes/backup.routes.js'
import memberPortalReferralRoutes from './routes/memberPortal.referral.routes.js'
import complaintRoutes from './routes/complaint.routes.js'
import memberPortalComplaintRoutes from './routes/memberPortal.complaint.routes.js'
import staffRatingRoutes from './routes/staffRating.routes.js'
import memberPortalStaffRatingRoutes from './routes/memberPortal.staffRating.routes.js'
import leaveRoutes from './routes/leave.routes.js'
import reimbursementRoutes from './routes/reimbursement.routes.js'
import timetableRoutes from './routes/timetable.routes.js'
import ptEarningsRoutes from './routes/ptEarnings.routes.js'
import memberPortalTimetableRoutes from './routes/memberPortal.timetable.routes.js'
import memberPortalTransformationRoutes from './routes/memberPortal.transformation.routes.js'
import memberPortalMealLogRoutes from './routes/memberPortal.mealLog.routes.js'
import memberPortalHydrationRoutes from './routes/memberPortal.hydration.routes.js'
import memberPortalFormcoachRoutes from './routes/memberPortal.formcoach.routes.js'
import formcoachRoutes from './routes/formcoach.routes.js'
import { devOr } from './utils/errors.js'

// ── Connect DB ────────────────────────────────────────────────────────────
await connectDB()

// CLUBFIT is a single gym: make sure its record (and first owner login) exists.
const gym = await ensureGym()
await ensureOwner(gym)

const app = express()

// Render (and most PaaS hosts) sit the app behind a reverse proxy, so
// without this, req.ip resolves to the proxy's own address for every
// request — which would make the IP-based rate limiters below treat all
// traffic as coming from one single "IP" instead of each visitor's real
// one. `1` trusts exactly one hop (the platform's own proxy).
app.set('trust proxy', 1)

// A fresh value every time the process boots — the simplest reliable signal
// that "the server was redeployed", without needing a manual version bump.
// It is sent on EVERY response as an `X-Server-Version` header (below); the
// frontends watch it and prompt to reload if it changes since the page loaded,
// covering server-side code updates with zero polling. GET /api/version remains
// as a slow fallback for clients that haven't seen the header yet.
const SERVER_BOOT_VERSION = String(Date.now())

// ── Security & logging ────────────────────────────────────────────────────
app.use(helmet())
app.use((_req, res, next) => { res.setHeader('X-Server-Version', SERVER_BOOT_VERSION); next() })
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'))

// ── Maintenance mode (a database restore is running) ──────────────────────
// Every API request is refused with 503 meanwhile, so nothing writes into a database that is being
// replaced. Razorpay / Gupshup retry on 503, so webhooks aren't lost.
const maintenanceGuard = (_req, res, next) => {
  if (!isMaintenance()) return next()
  res.set('Retry-After', '60')
  res.status(503).json({ message: 'CLUBFIT is being restored from a backup. Please try again in a few minutes.' })
}
app.use('/api/webhooks', maintenanceGuard)

// ── Webhook MUST be mounted before express.json() (needs raw body) ────────
app.use('/api/webhooks/razorpay', webhookRoutes)

// ── Gupshup (WhatsApp) callbacks: delivery receipts + STOP/START replies ─────
// Server-to-server, so it sits before CORS and the per-user rate limiter, with its own JSON parser.
// Protected by a secret token in the URL (see routes/gupshup.webhook.routes.js).
app.use('/api/webhooks/gupshup', express.json({ limit: '1mb' }), gupshupWebhookRoutes)

// ── CORS ──────────────────────────────────────────────────────────────────
app.use(cors({
  origin: [process.env.CLIENT_URL, process.env.MEMBER_PORTAL_URL, process.env.MEMBER_PORTAL_URL_VERCEL, process.env.CLIENT_URL_VERCEL, process.env.FORMCOACH_URL, 'http://localhost:5175', 'http://localhost:5173', 'http://192.168.0.112:8081', 'http://192.168.0.112:5174', 'http://localhost:8081', 'http://192.168.0.105:8081', 'exp://192.168.0.105:8081'],
  credentials: true,
  exposedHeaders: ['X-Server-Version'], // lets the frontends read the header cross-origin
}))

// ── Body parsers ──────────────────────────────────────────────────────────
app.use(express.json({ limit: '5mb' }))
app.use(express.urlencoded({ extended: true }))

// ── Server version (fallback poll) ────────────────────────────────────────
// Deliberately mounted BEFORE rate limiting, auth and DB-dependent logic —
// it must always respond fast, even if the database is briefly down, and a
// frontend's version check must never be what pushes someone over the limit.
// Normally unused: frontends read the X-Server-Version header instead.
// No auth required — works for a logged-out/expired session too.
app.get('/api/version', (_req, res) => {
  res.json({ version: SERVER_BOOT_VERSION })
})

// Progress of a database restore. Public on purpose: while it runs the users collection is being replaced,
// so nobody can be signed in. The job id is a random 128-bit value only the person who started the restore
// has, and the answer holds no data — just a phase name, counts and a message.
app.get('/api/restore-progress/:jobId', (req, res) => {
  const job = getRestoreJob(String(req.params.jobId))
  if (!job) return res.status(404).json({ message: 'Unknown restore job.' })
  res.set('Cache-Control', 'no-store').json(job)
})
app.use('/api', maintenanceGuard)

// ── Rate limiters ─────────────────────────────────────────────────────────
// The general limiter buckets by SIGNED-IN USER (staff or member), falling
// back to client IP for anyone without a valid token. Keying on IP alone
// meant every member on the gym WiFi — one public IP — shared a single
// 200-request bucket, so a few phones with the app open could lock the whole
// gym out. The token's signature is verified here, so a forged or garbage
// token can't be used to dodge the limit; it simply lands in the IP bucket.
// The auth limiter below stays on plain IP: it guards login/OTP brute-forcing
// before anyone is signed in.
const rateLimitHandler = (req, res, _next, options) => {
  res.status(options.statusCode).json({ message: options.message })
}

// v8+ of express-rate-limit wants IPv6 addresses collapsed to a subnet; v7 has no such helper.
const ipKey = (ip) => (typeof rateLimitPkg.ipKeyGenerator === 'function' ? rateLimitPkg.ipKeyGenerator(ip) : ip)

function rateLimitKey(req) {
  const header = req.headers.authorization
  if (header?.startsWith('Bearer ')) {
    const token = header.slice(7)
    // Member tokens use MEMBER_JWT_SECRET (or JWT_SECRET when unset); staff tokens use JWT_SECRET.
    for (const secret of [process.env.MEMBER_JWT_SECRET, process.env.JWT_SECRET]) {
      if (!secret) continue
      try {
        const { id } = jwt.verify(token, secret)
        if (id) return `u:${id}`
      } catch { /* wrong secret / expired / malformed — try the next, else fall back to IP */ }
    }
  }
  return `ip:${ipKey(req.ip)}`
}

app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000, max: process.env.NODE_ENV === 'development' ? 5000 : 200,
  keyGenerator: rateLimitKey,
  standardHeaders: true, legacyHeaders: false,
  message: 'Too many requests, please try again later.',
  handler: rateLimitHandler,
}))

// Auth attempts stay tighter — brute-forcing logins/OTPs is the actual
// risk here, and legitimate retries from a shared gym IP are rare enough
// that this doesn't need the same headroom as general API traffic.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20,
  message: 'Too many auth attempts, please try again later.',
  handler: rateLimitHandler,
})

// ── Mount routes ──────────────────────────────────────────────────────────
app.use('/api/auth', authLimiter, authRoutes)
// Audit trail: records sensitive staff actions after they succeed (see middleware/audit.js).
app.use('/api', auditTrail)
app.use('/api/leads', leadRoutes)
app.use('/api/members', memberRoutes)
app.use('/api/plans', planRoutes)
app.use('/api/pt-plans', ptPlanRoutes)
app.use('/api/member-pt-plans', memberPTPlanRoutes)
app.use('/api/trainer-availability', trainerAvailabilityRoutes)
app.use('/api/invoices', invoiceRoutes)
app.use('/api/coupons', couponRoutes)
app.use('/api/waivers', waiverRoutes)
app.use('/api/permissions', permissionsRoutes)
app.use('/api/audit-logs', auditRoutes)
app.use('/api/security', securityRoutes)
// The developer's own sessions/activity (see routes/dev.routes.js) — separate from, and never
// mixed into, the owner-facing audit log and security sessions above.
app.use('/api/dev', devRoutes)
app.use('/api/export', exportRoutes)
app.use('/api/backup', backupRoutes)
app.use('/api/announcements', announcementRoutes)
app.use('/api/whatsapp', whatsappRoutes)
app.use('/api/challenges', challengeRoutes)
app.use('/api/attendance', attendanceRoutes)
app.use('/api/dashboard', dashboardRoutes)
app.use('/api/analytics', analyticsRoutes)
app.use('/api/finance', financeRoutes)
app.use('/api/workout-plans', workoutRoutes)
app.use('/api/staff', staffRoutes)
app.use('/api/staff-payroll', staffPayrollRoutes)
app.use('/api/gym', gymRoutes)
// Specific sub-paths FIRST, catch-all /api/member-portal LAST
app.use('/api/member-portal/auth', memberPortalAuthRoutes)
app.use('/api/member-portal/chat', memberPortalChatRoutes)
app.use('/api/member-portal/pt-sessions', memberPortalPTRoutes)
app.use('/api/member-portal/equipment', memberPortalEquipmentRoutes)
app.use('/api/member-portal/articles', memberPortalArticleRoutes)
app.use('/api/member-portal/push', memberPortalPushRoutes)
app.use('/api/push', staffPushRoutes)
app.use('/api/member-portal/food-scan', memberPortalFoodScanRoutes)
app.use('/api/member-portal/pt-plans', memberPortalPTPlanRoutes)
app.use('/api/member-portal/attendance', memberPortalAttendanceCheckinRoutes)
app.use('/api/member-portal/workout-logs', memberPortalWorkoutLogRoutes)
app.use('/api/member-portal/exercise-prs', memberPortalExercisePRRoutes)
app.use('/api/member-portal/payments', memberPortalPaymentRoutes)
app.use('/api/member-portal/referral', memberPortalReferralRoutes)
app.use('/api/member-portal/waiver', memberPortalWaiverRoutes)
app.use('/api/member-portal/progress', memberPortalProgressRoutes)
app.use('/api/member-portal/engagement', memberPortalEngagementRoutes)
app.use('/api/member-portal/notifications', memberPortalNotificationRoutes)
app.use('/api/member-portal/auto-renew', memberPortalAutoRenewRoutes)
app.use('/api/member-portal/complaints', memberPortalComplaintRoutes)
app.use('/api/member-portal/staff-ratings', memberPortalStaffRatingRoutes)
app.use('/api/member-portal/timetable', memberPortalTimetableRoutes)
app.use('/api/member-portal/transformation', memberPortalTransformationRoutes)
app.use('/api/member-portal/meal-log', memberPortalMealLogRoutes)
app.use('/api/member-portal/log-sharing', memberPortalLogSharingRoutes)
app.use('/api/member-portal/hydration', memberPortalHydrationRoutes)
// FormCoach hand-off: the portal asks for a launch ticket; the FormCoach site (own subdomain) exchanges it. Before the catch-all below.
app.use('/api/member-portal/formcoach', memberPortalFormcoachRoutes)
app.use('/api/formcoach', formcoachRoutes)
app.use('/api/member-portal/whatsapp', memberPortalWhatsAppRoutes)
app.use('/api/member-portal', memberPortalCrowdRoutes)
app.use('/api/member-portal', memberPortalRoutes)
app.use('/api/pt-sessions', ptSessionRoutes)
app.use('/api/workout-logs', workoutLogRoutes)
app.use('/api/exercise-prs', exercisePRRoutes)
app.use('/api/member-logs', memberLogsRoutes)
app.use('/api/equipment', equipmentRoutes)
app.use('/api/articles', articleRoutes)
app.use('/api/workout-library', workoutLibraryRoutes)
app.use('/api/exercise-catalog', exerciseCatalogRoutes)
app.use('/api/member-portal/exercise-catalog', memberPortalExerciseCatalogRoutes)
app.use('/api/member-portal/workout-library', memberPortalWorkoutLibraryRoutes)
app.use('/api/complaints', complaintRoutes)
app.use('/api/staff-ratings', staffRatingRoutes)
app.use('/api/leave', leaveRoutes)
app.use('/api/reimbursements', reimbursementRoutes)
app.use('/api/timetable', timetableRoutes)
app.use('/api/pt-earnings', ptEarningsRoutes)

// ── Health check ──────────────────────────────────────────────────────────
// Used by uptime pingers (see deployment notes) to keep a Render free-tier
// instance from spinning down after 15 minutes of inactivity.
app.get('/health', (_req, res) => {
  const dbStates = ['disconnected', 'connected', 'connecting', 'disconnecting']
  res.json({
    status: 'ok',
    time: new Date().toISOString(),
    uptime: Math.floor(process.uptime()),   // seconds since this process started
    db: dbStates[mongoose.connection.readyState] || 'unknown',
    environment: process.env.NODE_ENV || 'development',
  })
})

// ── 404 ───────────────────────────────────────────────────────────────────
app.use((req, res) => res.status(404).json({
  message: devOr(`Route not found: ${req.method} ${req.originalUrl}`, 'We couldn\u2019t find what you were looking for.'),
}))

// ── Global error handler (must be last) ───────────────────────────────────
app.use(errorHandler)

// A rejected promise nobody caught (e.g. a fire-and-forget task) must be logged, not take the whole server down.
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason instanceof Error ? reason.stack : reason)
})

// ── Cron jobs ─────────────────────────────────────────────────────────────
if (process.env.NODE_ENV !== 'test') {
  startRenewalReminderJob()
  startBirthdayJob()
  startPTPlanReminderJob()
  startHydrationRemindersJob()
  startFreezeAutoResumeJob()
  startAutoRenewJob()
  startBackupReminderJob()
  startDuesReminderJob()
}

// ── Start server ──────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000
app.listen(PORT, () => {
  console.log(`🚀 CLUBFIT server running on port ${PORT} [${process.env.NODE_ENV || 'development'}]`)
})

export default app
