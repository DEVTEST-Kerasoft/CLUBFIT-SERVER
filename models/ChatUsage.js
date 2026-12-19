import { Schema, model } from 'mongoose'

/**
 * Per-member, per-day counter of CLUBFIT Bot LLM calls. Knowledge-base and guard answers are free and are not counted.
 * Used to cap AI spend per member (the IP-based API rate limiter cannot: a whole gym shares one WiFi IP).
 * Documents expire automatically after two weeks.
 */
const chatUsageSchema = new Schema({
  gymId:    { type: Schema.Types.ObjectId, ref: 'Gym', required: true },
  memberId: { type: Schema.Types.ObjectId, ref: 'Member', required: true },
  day:      { type: String, required: true },          // IST date key, e.g. 2026-11-23
  llmCalls: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 14 },
})
chatUsageSchema.index({ memberId: 1, day: 1 }, { unique: true })

export default model('ChatUsage', chatUsageSchema)
