import { Schema, model } from 'mongoose'
import { formatHeading } from '../utils/textFormat.js'

/** A broadcast from the gym to its members (holiday closure, new class, offer…). */
const announcementSchema = new Schema(
  {
    gymId: { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 80, set: formatHeading },
    body:  { type: String, required: true, trim: true, maxlength: 500 },
    audience: { type: String, enum: ['all', 'active', 'expiring', 'expired'], default: 'active' },
    sentTo:   { type: Number, default: 0 },
    // Only "important" announcements also go out on WhatsApp (to members who opted in).
    // Everything else stays in the app inbox + push, as before.
    important:        { type: Boolean, default: false },
    whatsappEligible: { type: Number, default: 0 },   // opted-in members in the audience when it was sent
    whatsappSent:     { type: Number, default: 0 },   // how many Gupshup accepted (filled in once the background send finishes)
    emailEligible:    { type: Number, default: 0 },   // members with an email address (important announcements only)
    emailSent:        { type: Number, default: 0 },   // emails handed to the mail service
    createdBy:     { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: String,
  },
  { timestamps: true }
)
announcementSchema.index({ gymId: 1, createdAt: -1 })

export default model('Announcement', announcementSchema)
