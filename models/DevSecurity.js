import { Schema, model } from 'mongoose'

/**
 * The developer's authenticator-app (TOTP) secret that guards database restores.
 *
 * It lives in its OWN collection because a restore must never touch it: this collection is left out of database
 * backups, is never erased by a restore, and is never overwritten by one (see dbBackup.service / dbRestore.service) —
 * otherwise restoring an old backup could swap or remove the developer's second factor. The secret is stored
 * encrypted (AES-256-GCM, key derived from DEV_MFA_KEY, or JWT_SECRET if that isn't set).
 */
const devSecuritySchema = new Schema(
  {
    key: { type: String, default: 'restore', unique: true },
    totpSecretEnc: { type: String, select: false },   // "iv.tag.ciphertext", base64url
    totpEnabledAt: { type: Date },
    lastStep: { type: Number, default: 0 },           // last accepted 30-second step (a code works once)
    failedAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date },
  },
  { timestamps: true, collection: 'dev_security' }
)

export default model('DevSecurity', devSecuritySchema)
