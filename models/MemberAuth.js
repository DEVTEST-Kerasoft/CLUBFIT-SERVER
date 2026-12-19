/**
 * MemberAuth — login credentials for gym members.
 *
 * Separate from the staff User model:
 *   - Members log in with phone + PIN (4-6 digits) or email + PIN
 *   - No role — all members have the same access level
 *   - Scoped to a gym via gymId
 *   - Linked 1:1 to the Member document
 */
import { Schema, model } from 'mongoose'
import bcrypt from 'bcryptjs'
import { formatPersonName, formatEmail } from '../utils/textFormat.js'

const memberAuthSchema = new Schema(
  {
    gymId: { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
    memberId: { type: Schema.Types.ObjectId, ref: 'Member', required: true },

    // Login identifier — phone is primary (most Indian members don't have email on file)
    phone: { type: String, required: true, trim: true },
    email: { type: String, lowercase: true, trim: true, set: formatEmail },

    pinHash: { type: String, required: true, select: false },  // 4–6 digit PIN, bcrypt hashed

    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date },
    refreshToken: { type: String, select: false },

    // Fingerprint/biometric login (WebAuthn) — a member can register one
    // credential per device from Profile settings, then use it instead of
    // typing their PIN on that device going forward.
    webauthnCredentials: [{
      credentialId: { type: String, required: true }, // base64url credential ID
      publicKey:    { type: String, required: true }, // base64-encoded COSE public key
      counter:      { type: Number, default: 0 },      // replay-attack guard, per WebAuthn spec
      deviceName:   { type: String, default: 'This device' },
      transports:   [String],
      createdAt:    { type: Date, default: Date.now },
    }],
    // Short-lived challenge for whichever WebAuthn ceremony is currently
    // in flight (registration or login) — cleared once used or expired.
    webauthnChallenge:           { type: String, select: false, default: null },
    webauthnChallengeExpiresAt:  { type: Date,   select: false, default: null },
  },
  { timestamps: true }
)

// One auth record per member
memberAuthSchema.index({ gymId: 1, memberId: 1 }, { unique: true })
// Fast lookup by phone within a gym
memberAuthSchema.index({ gymId: 1, phone: 1 }, { unique: true })

// memberAuthSchema.pre('save', async function (next) {
//   if (!this.isModified('pinHash')) return next()
//   this.pinHash = await bcrypt.hash(this.pinHash, 10)
//   next()
// })

memberAuthSchema.methods.comparePin = function (plain) {
  return bcrypt.compare(plain, this.pinHash)
}

export default model('MemberAuth', memberAuthSchema)
