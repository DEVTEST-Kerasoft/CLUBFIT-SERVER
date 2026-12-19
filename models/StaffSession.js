import { Schema, model } from 'mongoose'

/**
 * One row per signed-in staff device ("session"). Created at login, ended by sign-out, by the owner
 * (Security → Devices), by a password change, or when the refresh token runs out.
 *
 * The access/refresh tokens carry this row's _id (`sid`), so ending the row ends the session immediately.
 * `deviceId` is a random id the browser keeps in its own storage; it is what "block this device" targets.
 */
const staffSessionSchema = new Schema(
  {
    gymId:  { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    deviceId:   { type: String, required: true, index: true },
    deviceName: String,   // "Windows PC", "iPhone", "Samsung SM-G991B"
    browser:    String,   // "Chrome 120"
    os:         String,   // "Windows 10/11"
    deviceType: { type: String, enum: ['desktop', 'mobile', 'tablet'], default: 'desktop' },
    label:      String,   // short form: "Windows PC · Chrome"
    ip:         String,

    refreshHash:      { type: String, select: false },   // SHA-256 of the current refresh token
    prevRefreshHash:  { type: String, select: false },   // the one before it, valid for a minute (two tabs refreshing together)
    prevValidUntil:   { type: Date, select: false },

    lastActiveAt: { type: Date, default: Date.now },
    expiresAt:    { type: Date, required: true },        // when the refresh token runs out; the row is then removed automatically

    revokedAt:     Date,
    revokedReason: { type: String, enum: ['logout', 'owner', 'blocked', 'password', 'deactivated', 'replaced'] },
  },
  { timestamps: true }
)

staffSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
staffSessionSchema.index({ userId: 1, revokedAt: 1 })

export default model('StaffSession', staffSessionSchema)
