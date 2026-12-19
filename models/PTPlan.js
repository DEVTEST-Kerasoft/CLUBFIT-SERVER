import { Schema, model } from 'mongoose'
import { formatHeading } from '../utils/textFormat.js'

/**
 * A PT plan is a personal-training package a gym offers — independent of
 * membership plans (a member doesn't need any particular membership, or
 * even an active one, to be assigned a PT plan; it's entirely optional).
 * This is the catalog/template; actual purchases are `MemberPTPlan` docs
 * that snapshot these values at assignment time.
 */
const ptPlanSchema = new Schema(
  {
    gymId: { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },

    name:        { type: String, required: true, trim: true, set: formatHeading },
    description: { type: String },

    numberOfClasses: { type: Number, required: true, min: 1 },
    // Validity window in days from the day it's assigned to a member,
    // e.g. 40 — NOT related to a membership's own expiry.
    durationDays:    { type: Number, required: true, min: 1 },
    // Final price the member pays — GST INCLUSIVE, same as membership plans.
    fee:             { type: Number, required: true, min: 0 },
    taxRate:         { type: Number, default: 5 },   // GST % — 5 by default (see utils/tax.js)
    // Free-text goal, e.g. "Weight loss", "Muscle gain", "General fitness"
    target:          { type: String, trim: true },

    // The trainer this package is normally run by. Can be overridden
    // per-member at assignment time (see MemberPTPlan.trainerId).
    trainerId: { type: Schema.Types.ObjectId, ref: 'User' },

    // 'individual' = one member. 'couple' = exactly 2 members share the package. 'group' = 3+ up to maxMembers.
    // For couple / group plans `fee` is the TOTAL for everyone; at assignment staff choose to bill it together
    // (one invoice to the first member) or split it equally (an invoice each). Each member gets their own
    // MemberPTPlan with the full number of classes.
    planType:   { type: String, enum: ['individual', 'couple', 'group'], default: 'individual' },
    maxMembers: { type: Number, default: 1, min: 1, max: 30 },   // 1 individual, 2 couple, 3–30 group

    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
)

export default model('PTPlan', ptPlanSchema)
