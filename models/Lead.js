import { Schema, model } from 'mongoose'
import { phoneKey, emailKey } from '../utils/identity.js'
import { formatPersonName, formatEmail } from '../utils/textFormat.js'

const noteSchema = new Schema(
  {
    text:      { type: String, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
)

const leadSchema = new Schema(
  {
    // A prospective MEMBER of CLUBFIT — a walk-in, referral, phone enquiry or
    // website enquiry.
    gymId:    { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
    name:     { type: String, required: true, trim: true, set: formatPersonName },
    phone:    { type: String, required: true, trim: true },
    // Comparison form of `phone` (see utils/identity.js). Set automatically; powers the "one lead
    // per phone number" rule, including at the database level — a repeat enquiry updates the
    // existing lead instead of creating a second one (see routes/lead.routes.js).
    phoneKey: { type: String, select: false },
    email:    { type: String, lowercase: true, trim: true, set: formatEmail },
    // Comparison form of `email` (see utils/identity.js). Set automatically; unset when there is no email.
    emailKey: { type: String, select: false },

    interest: {
      type: String,
      enum: ['membership', 'personal-training', 'group-class', 'day-pass', 'other'],
      default: 'membership',
    },
    source: {
      type: String,
      enum: ['landing-page', 'walk-in', 'referral', 'social', 'ad', 'other'],
      default: 'landing-page',
    },
    message: { type: String },

    stage: {
      type: String,
      enum: ['new', 'contacted', 'demo-scheduled', 'converted', 'lost'],
      default: 'new',
      index: true,
    },

    notes:      [noteSchema],
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User' },

    // Staff member who manually logged this lead (walk-in, referral, etc.)
    // Left unset for leads submitted through a public enquiry form.
    createdBy:  { type: Schema.Types.ObjectId, ref: 'User' },

    convertedAt:    { type: Date },
  },
  { timestamps: true }
)

// One lead per phone number per gym — a second enquiry from the same number updates the
// existing lead (see routes/lead.routes.js) rather than creating a duplicate row.
leadSchema.index({ gymId: 1, phoneKey: 1 }, { unique: true, partialFilterExpression: { phoneKey: { $type: 'string' } } })
// One lead per email address per gym (leads without an email aren't compared).
leadSchema.index({ gymId: 1, emailKey: 1 }, { unique: true, partialFilterExpression: { emailKey: { $type: 'string' } } })

leadSchema.pre('validate', function (next) {
  if (this.isNew || this.isModified('phone')) this.phoneKey = phoneKey(this.phone)
  if (this.isNew || this.isModified('email')) this.emailKey = this.email ? emailKey(this.email) : undefined
  next()
})
leadSchema.pre('findOneAndUpdate', function (next) {
  const u = this.getUpdate() || {}
  const target = u.$set || u
  if (target.phone !== undefined) target.phoneKey = phoneKey(target.phone)
  if (target.email !== undefined) {
    if (target.email) target.emailKey = emailKey(target.email)
    else { delete target.emailKey; u.$unset = { ...(u.$unset || {}), emailKey: 1 } }
  }
  next()
})

export default model('Lead', leadSchema)
