import { Router } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import mongoose from 'mongoose'
import multer from 'multer'
import rateLimit from 'express-rate-limit'
import { generateAuthenticationOptions, generateRegistrationOptions, verifyRegistrationResponse } from '@simplewebauthn/server'
import AuditLog from '../models/AuditLog.js'
import { getRpIdAndOrigin, WEBAUTHN_CHALLENGE_TTL_MS } from '../config/webauthn.js'
import { devPasskeyConfig, enrollmentOpen, enrollSecretMatches, verifyDevAssertion, ExpiringStore, randomToken } from '../utils/devPasskey.js'
import { generateTotpSecret, verifyTotp, otpauthUri } from '../utils/totp.js'
import { isTotpConfigured, saveTotpSecret, checkTotpCode } from '../services/devMfa.service.js'
import { inspectBackup, currentDatabaseSummary, startRestore, isRestoreBusy, RESTORE_DIR } from '../services/dbRestore.service.js'
import { protect, authorize } from '../middleware/auth.js'
import Gym from '../models/Gym.js'
import { backupState, BACKUP_INTERVAL_DAYS } from '../utils/backupSchedule.js'
import { streamDatabaseBackup, recordBackup } from '../services/dbBackup.service.js'
import { contactEmail } from '../config/brand.js'

const router = Router()
// Owner only, and not configurable: the file holds every member's and staff member's data.
router.use(protect, authorize('owner'))

// GET /api/backup/status — when the last backup was taken and whether one is due
router.get('/status', async (req, res, next) => {
  try {
    const gym = await Gym.findById(req.gymId).select('createdAt backup').populate('backup.lastBy', 'name')
    const state = backupState({ lastAt: gym?.backup?.lastAt, createdAt: gym?.createdAt })
    res.json({
      ...state,
      intervalDays: BACKUP_INTERVAL_DAYS,
      lastBy: gym?.backup?.lastBy?.name || null,
      lastSizeBytes: gym?.backup?.lastSizeBytes ?? null,
      lastCollections: gym?.backup?.lastCollections ?? null,
      lastDocuments: gym?.backup?.lastDocuments ?? null,
      reminderEmail: contactEmail(),
    })
  } catch (err) { next(err) }
})

// GET /api/backup/database — the whole database as a zip of JSON files (streamed)
router.get('/database', async (req, res, next) => {
  try {
    const summary = await streamDatabaseBackup(res)
    await recordBackup(req.gymId, req.user._id, summary)
  } catch (err) {
    if (res.headersSent) { console.error('[backup] failed mid-stream:', err.message); res.destroy(err) }
    else if (err.status) res.status(err.status).json({ message: err.message })
    else next(err)
  }
})

/* ═══════════════════════════════════════════════════════════════════════════
 * Restore a backup into the live (Atlas) database — DEVELOPER ONLY.
 *
 * Needs BOTH the owner's login (router.use above) AND a "developer passkey": a WebAuthn credential whose
 * public half is in server/.env (DEV_PASSKEY_ID / DEV_PASSKEY_PUBLIC_KEY), kept on the developer's phone
 * and approved by scanning the QR code the browser shows (phone-as-passkey, "hybrid" transport).
 *
 *   1. POST /restore/passkey/options + /verify   → one-time ticket (valid 15 min)
 *   2. POST /restore/inspect  (ticket, zip file) → checks the zip, returns what it holds; nothing is changed
 *   3. POST /restore/apply    (ticket, uploadId, typed database name) → starts the restore (202 + job id)
 *      progress: GET /api/restore-progress/:jobId  (public, see app.js)
 * Restore logic and safety nets: services/dbRestore.service.js.
 * ═══════════════════════════════════════════════════════════════════════════ */

const MAX_UPLOAD_MB = Math.max(1, parseInt(process.env.RESTORE_MAX_MB, 10) || 150)
const TICKET_TTL_MS = 15 * 60 * 1000
const challenges = new ExpiringStore(WEBAUTHN_CHALLENGE_TTL_MS)
const tickets = new ExpiringStore(TICKET_TTL_MS)   // ticket -> { userId }
const staged = new ExpiringStore(TICKET_TTL_MS)    // uploadId -> { userId, path }

const restoreLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false,
  message: { message: 'Too many restore attempts. Please wait a few minutes.' },
})
const enrollLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 8, standardHeaders: true, legacyHeaders: false,
  message: { message: 'Too many attempts. Please wait a few minutes.' },
})

const audit = (req, action, summary) => AuditLog.create({
  gymId: req.gymId, actorId: req.user._id, actorName: req.user.name, actorRole: req.user.role,
  action, entityType: 'export', summary, ip: req.ip,
}).catch((e) => console.error('[restore] audit failed:', e.message))

const uid = (req) => String(req.user._id)

/** Valid, unexpired passkey ticket belonging to this user (not consumed here). */
function ticketOk(req) {
  const t = String(req.get('x-restore-ticket') || '')
  const rec = t ? tickets.peek(t) : null
  return rec && rec.userId === uid(req) ? t : null
}
const needPasskey = (res) => res.status(401).json({ code: 'passkey_required', message: 'Developer passkey check expired. Please verify the passkey again.' })

// GET /api/backup/restore/status
router.get('/restore/status', restoreLimiter, async (req, res, next) => {
  try {
    res.json({
      totpConfigured: await isTotpConfigured(),
      passkeyConfigured: !!devPasskeyConfig(),
      enrollmentOpen: enrollmentOpen(),
      secureContextHint: 'Passkeys need HTTPS (or localhost); the authenticator app works everywhere.',
      restoring: isRestoreBusy(),
      maxUploadMb: MAX_UPLOAD_MB,
      current: await currentDatabaseSummary(),
    })
  } catch (err) { next(err) }
})

// ── Step 1 (option A): developer authenticator app (6-digit code) ──────────
const pendingTotp = new ExpiringStore(10 * 60 * 1000)   // userId -> base32 secret awaiting its first code

function issueTicket(req, res) {
  const ticket = randomToken(32)
  tickets.set(ticket, { userId: uid(req) })
  res.json({ ticket, expiresInSeconds: TICKET_TTL_MS / 1000 })
}

router.post('/restore/totp/verify', restoreLimiter, async (req, res, next) => {
  try {
    const r = await checkTotpCode(req.body?.code)
    if (r.ok) return issueTicket(req, res)
    await audit(req, 'data.restore_denied', r.locked ? 'Developer authenticator check blocked (too many wrong codes)' : 'Developer authenticator code was WRONG for a database restore')
    if (r.notConfigured) return res.status(400).json({ message: 'The developer authenticator hasn’t been set up yet.' })
    if (r.unreadable) return res.status(500).json({ message: 'The saved authenticator can’t be read (the server’s secret key changed). Set the authenticator up again.' })
    if (r.locked) return res.status(429).json({ message: `Too many wrong codes. Try again in ${r.minutes} minute${r.minutes === 1 ? '' : 's'}.` })
    res.status(401).json({ message: `That code isn’t right${r.attemptsLeft ? ` (${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left)` : ''}. Codes change every 30 seconds.` })
  } catch (err) { next(err) }
})

// Set-up / reset. Gated by DEV_ENROLL_SECRET, which only whoever controls the server's .env knows — so the gym owner alone can't
// create or replace the developer's authenticator.
const totpSetupGate = (req, res, next) => {
  if (!enrollmentOpen() || !enrollSecretMatches(req.body?.secret)) return res.status(403).json({ message: 'Setup isn’t available, or the setup secret is wrong.' })
  next()
}

router.post('/restore/totp/setup', enrollLimiter, totpSetupGate, (req, res) => {
  const secret = generateTotpSecret()
  pendingTotp.set(uid(req), secret)
  res.json({ secret, otpauthUri: otpauthUri({ secret, account: 'Developer', issuer: 'CLUBFIT Restore' }) })
})

router.post('/restore/totp/confirm', enrollLimiter, totpSetupGate, async (req, res, next) => {
  try {
    const secret = pendingTotp.peek(uid(req))
    if (!secret) return res.status(400).json({ message: 'That setup expired. Start again.' })
    if (!verifyTotp(secret, req.body?.code).ok) return res.status(401).json({ message: 'That code isn’t right. Check the code shown in your authenticator app.' })
    await saveTotpSecret(secret)
    pendingTotp.delete(uid(req))
    await audit(req, 'data.restore_mfa_created', 'Set up the developer authenticator app for database restores')
    res.json({ ok: true })
  } catch (err) { next(err) }
})

// ── Step 1 (option B): developer passkey ─────────────────────────────────
router.post('/restore/passkey/options', restoreLimiter, async (req, res, next) => {
  try {
    const cfg = devPasskeyConfig()
    if (!cfg) return res.status(400).json({ message: 'No developer passkey has been set up on this server yet.' })
    const { rpID } = getRpIdAndOrigin(req)
    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials: [{ id: cfg.id, transports: cfg.transports }],
      userVerification: 'required',   // the phone's fingerprint / face / PIN, not just possession
      timeout: WEBAUTHN_CHALLENGE_TTL_MS,
    })
    challenges.set(`auth:${uid(req)}`, options.challenge)
    res.json(options)
  } catch (err) { next(err) }
})

router.post('/restore/passkey/verify', restoreLimiter, async (req, res, next) => {
  try {
    const cfg = devPasskeyConfig()
    const response = req.body?.response
    const expectedChallenge = challenges.take(`auth:${uid(req)}`)
    if (!cfg || !response) return res.status(400).json({ message: 'Developer passkey check failed.' })
    if (!expectedChallenge) return res.status(400).json({ message: 'That check expired. Please try again.' })

    const { rpID, origin } = getRpIdAndOrigin(req)
    const verified = await verifyDevAssertion({ response, expectedChallenge, origin, rpID, cfg })

    if (!verified) {
      await audit(req, 'data.restore_denied', 'Developer passkey check FAILED for a database restore')
      return res.status(401).json({ message: 'The developer passkey wasn’t accepted.' })
    }
    issueTicket(req, res)
  } catch (err) { next(err) }
})

// ── One-time set-up of the developer passkey (prints the .env lines; stores nothing) ──
const enrollGate = (req, res, next) => {
  if (devPasskeyConfig()) return res.status(409).json({ message: 'A developer passkey is already set up. To replace it, remove DEV_PASSKEY_ID and DEV_PASSKEY_PUBLIC_KEY from server/.env and restart.' })
  if (!enrollmentOpen() || !enrollSecretMatches(req.body?.secret)) return res.status(403).json({ message: 'Setup isn’t available, or the setup secret is wrong.' })
  next()
}

router.post('/restore/enroll/options', enrollLimiter, enrollGate, async (req, res, next) => {
  try {
    const { rpID, rpName } = getRpIdAndOrigin(req)
    const options = await generateRegistrationOptions({
      rpName, rpID, userName: 'clubfit-developer', userDisplayName: 'CLUBFIT developer',
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' }, // no attachment limit: a phone via QR is fine
    })
    challenges.set(`enroll:${uid(req)}`, options.challenge)
    res.json(options)
  } catch (err) { next(err) }
})

router.post('/restore/enroll/verify', enrollLimiter, enrollGate, async (req, res, next) => {
  try {
    const expectedChallenge = challenges.take(`enroll:${uid(req)}`)
    if (!expectedChallenge || !req.body?.response) return res.status(400).json({ message: 'That setup attempt expired. Please try again.' })
    const { rpID, origin } = getRpIdAndOrigin(req)
    const v = await verifyRegistrationResponse({
      response: req.body.response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    })
    if (!v.verified) return res.status(400).json({ message: 'The passkey couldn’t be verified. Please try again.' })
    const { credential } = v.registrationInfo
    const lines = [
      `DEV_PASSKEY_ID=${credential.id}`,
      `DEV_PASSKEY_PUBLIC_KEY=${Buffer.from(credential.publicKey).toString('base64url')}`,
      ...(credential.transports?.length ? [`DEV_PASSKEY_TRANSPORTS=${credential.transports.join(',')}`] : []),
    ].join('\n')
    await audit(req, 'data.restore_passkey_created', 'Created a developer passkey for database restores (nothing is stored in the database)')
    res.json({ envLines: lines })
  } catch (err) { next(err) }
})

// ── Step 2: upload the zip and check it ──────────────────────────────────
const uploadZip = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => { try { fs.mkdirSync(RESTORE_DIR, { recursive: true, mode: 0o700 }); cb(null, RESTORE_DIR) } catch (e) { cb(e) } },
    filename: (_req, _file, cb) => cb(null, `upload-${randomToken(8)}.zip`),
  }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => (/\.zip$/i.test(file.originalname) ? cb(null, true) : cb(Object.assign(new Error('Please choose the backup .zip file.'), { status: 400 }))),
}).single('file')

function sweepOldUploads() {
  try {
    for (const f of fs.readdirSync(RESTORE_DIR)) {
      const p = path.join(RESTORE_DIR, f)
      if (f.startsWith('upload-') && Date.now() - fs.statSync(p).mtimeMs > 60 * 60 * 1000) fs.rmSync(p, { force: true })
    }
  } catch { /* nothing to sweep */ }
}

router.post('/restore/inspect', restoreLimiter,
  (req, res, next) => {
    if (isRestoreBusy()) return res.status(409).json({ message: 'A restore is already running.' })
    if (!ticketOk(req)) return needPasskey(res)
    next()
  },
  (req, res, next) => uploadZip(req, res, (err) => {
    if (!err) return next()
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: `That file is larger than the ${MAX_UPLOAD_MB} MB limit.` })
    res.status(err.status || 400).json({ message: err.message || 'The upload failed.' })
  }),
  async (req, res, next) => {
    const file = req.file
    try {
      if (!file) return res.status(400).json({ message: 'Choose the backup .zip file first.' })
      sweepOldUploads()
      const summary = await inspectBackup(file.path)
      // One staged upload per person: a new one replaces (and deletes) the old.
      const old = staged.peek(`user:${uid(req)}`)
      if (old) { fs.rmSync(old.path, { force: true }); staged.delete(old.uploadId) }
      const uploadId = randomToken(16)
      staged.set(uploadId, { userId: uid(req), path: file.path, uploadId })
      staged.set(`user:${uid(req)}`, { path: file.path, uploadId })
      res.json({ uploadId, ...summary, current: await currentDatabaseSummary() })
    } catch (err) {
      if (file) fs.rmSync(file.path, { force: true })
      if (err.status) return res.status(err.status).json({ message: err.message })
      next(err)
    }
  }
)

// ── Step 3: erase and restore ────────────────────────────────────────────
router.post('/restore/apply', restoreLimiter, async (req, res, next) => {
  try {
    const ticket = ticketOk(req)
    if (!ticket) return needPasskey(res)
    const stage = staged.peek(String(req.body?.uploadId || ''))
    if (!stage || stage.userId !== uid(req)) return res.status(400).json({ message: 'The uploaded file expired. Please upload it again.' })
    const dbName = mongoose.connection.db.databaseName
    if (String(req.body?.confirm || '').trim() !== dbName) return res.status(400).json({ message: 'Type the database name exactly to confirm.' })

    const jobId = startRestore({
      zipPath: stage.path,
      actor: { userId: req.user._id, name: req.user.name, role: req.user.role, gymId: req.gymId, ip: req.ip },
    })
    tickets.take(ticket)                       // one restore per passkey check
    staged.take(String(req.body.uploadId)); staged.delete(`user:${uid(req)}`)
    res.status(202).json({ jobId })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message })
    next(err)
  }
})

export default router
