import { Schema, model } from 'mongoose'

/**
 * Who did what, when. Written by middleware/audit.js for sensitive staff
 * actions (money, memberships, pricing, staff, settings, exports). Rows are
 * never edited or deleted by the app.
 */
const auditLogSchema = new Schema(
  {
    gymId:     { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
    actorId:   { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: String,
    actorRole: String,
    action:    { type: String, required: true, index: true },   // e.g. 'member.freeze'
    entityType: String,                                           // 'member' | 'invoice' | ...
    entityId:  String,
    summary:   String,                                            // human sentence
    details:   Schema.Types.Mixed,                                // { changes: {field:{from,to}}, request: {...} }
    ip:        String,
    deviceId:  String,                                            // the browser the actor used (see StaffSession)
    device:    String,                                            // short label: "Windows PC · Chrome"
    deviceDetail: String,                                         // longer: "Windows PC — Chrome 120 on Windows 10/11"
    // True when the actor was the developer login (see middleware/auth.js, services/devAuth.service.js)
    // rather than a real staff member. routes/audit.routes.js (the owner's Security → Audit log) always
    // excludes these; routes/dev.routes.js shows the developer only these.
    isDeveloper: { type: Boolean, default: false, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
)

auditLogSchema.index({ gymId: 1, createdAt: -1 })

export default model('AuditLog', auditLogSchema)
