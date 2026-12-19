import { Schema, model } from 'mongoose'

/**
 * One row per WhatsApp message we hand to Gupshup. It is the delivery log shown in
 * Settings, the target of Gupshup's delivery webhooks, and — through `dedupeKey` —
 * the guard that stops the same reminder going out twice (a cron that runs twice, a
 * double-clicked button, a payment webhook delivered twice).
 *
 * Only real attempts are logged. Members who are skipped (not opted in, feature off…)
 * leave no row, so the log stays a record of what was sent rather than of what wasn't.
 */
const whatsAppMessageSchema = new Schema(
  {
    gymId:    { type: Schema.Types.ObjectId, ref: 'Gym',    required: true, index: true },
    memberId: { type: Schema.Types.ObjectId, ref: 'Member', index: true },
    type:     { type: String, enum: ['renewal', 'birthday', 'invoice', 'announcement', 'welcome'], required: true },

    to:         { type: String, required: true },   // E.164 digits, no "+"
    templateId: { type: String },
    params:     [String],

    status: {
      type: String,
      enum: ['queued', 'submitted', 'sent', 'delivered', 'read', 'failed'],
      default: 'queued',
      index: true,
    },
    gupshupMessageId: { type: String, index: true },
    error: { type: String },

    // Unique while set. Cleared when a send fails outright, so a retry isn't blocked by a message that never left.
    dedupeKey: { type: String },
  },
  { timestamps: true }
)

whatsAppMessageSchema.index({ gymId: 1, createdAt: -1 })
whatsAppMessageSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } })
// Rows carry names and phone numbers — keep them 90 days, long enough to debug a complaint.
whatsAppMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 })

export default model('WhatsAppMessage', whatsAppMessageSchema)
