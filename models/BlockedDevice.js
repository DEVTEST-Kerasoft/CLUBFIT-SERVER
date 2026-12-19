import { Schema, model } from 'mongoose'

/**
 * A device (browser) the owner has blocked from signing in to the staff dashboard.
 * Matched on the browser's own `deviceId` (see StaffSession). Blocking also ends its live sessions.
 */
const blockedDeviceSchema = new Schema(
  {
    gymId:    { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
    deviceId: { type: String, required: true },
    label:    String,          // "Windows PC · Chrome" — remembered so the list still makes sense later
    detail:   String,          // longer description
    lastUser: String,          // who last used it
    note:     String,          // optional reason typed by the owner
    blockedBy:     { type: Schema.Types.ObjectId, ref: 'User' },
    blockedByName: String,
  },
  { timestamps: true }
)

blockedDeviceSchema.index({ gymId: 1, deviceId: 1 }, { unique: true })

export default model('BlockedDevice', blockedDeviceSchema)
