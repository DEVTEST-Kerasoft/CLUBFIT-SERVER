import { Schema, model } from 'mongoose'

/**
 * One row per device the DEVELOPER is signed in on — the counterpart to StaffSession, but
 * deliberately a separate collection.
 *
 * The developer has no row in the Users collection (their email/password live only in
 * server/.env — see services/devAuth.service.js), so there is nothing here for:
 *   - the gym owner's Security → Devices screen (routes/security.routes.js only ever
 *     queries StaffSession), or
 *   - the owner's Security → Audit log (routes/audit.routes.js)
 * to pick up. The developer sees their own sessions/activity only through routes/dev.routes.js.
 */
const devSessionSchema = new Schema(
  {
    deviceId:   { type: String, required: true, index: true },
    deviceName: String,   // "Windows PC", "iPhone", …
    browser:    String,   // "Chrome 120"
    os:         String,   // "Windows 10/11"
    deviceType: { type: String, enum: ['desktop', 'mobile', 'tablet'], default: 'desktop' },
    label:      String,   // short form: "Windows PC · Chrome"
    ip:         String,

    refreshHash:     { type: String, select: false },   // SHA-256 of the current refresh token
    prevRefreshHash: { type: String, select: false },   // valid for a minute (two tabs refreshing together)
    prevValidUntil:  { type: Date, select: false },

    lastActiveAt: { type: Date, default: Date.now },
    expiresAt:    { type: Date, required: true },       // when the refresh token runs out; row then auto-removed

    revokedAt:     Date,
    revokedReason: String,   // 'logout' | 'replaced'
  },
  { timestamps: true, collection: 'dev_sessions' }
)

devSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export default model('DevSession', devSessionSchema)
