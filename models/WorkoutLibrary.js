import { Schema, model } from 'mongoose'
import { formatHeading } from '../utils/textFormat.js'

/**
 * A reusable catalog of workouts/exercises with demo media (e.g. "Barbell
 * Back Squat", "Treadmill HIIT Intervals"), maintained by gym staff.
 *
 * This is deliberately separate from WorkoutPlan.js, which stores the
 * per-member assigned weekly plan (a plan's "days" reference exercises by
 * name only, as free text). WorkoutLibrary is the shared, gym-wide catalog
 * that a trainer can optionally attach to a PT session so a member can see
 * exactly what a given exercise looks like.
 *
 * `category` is kept in sync with the gym's exercise catalog (see
 * ExerciseCategory.key) rather than a fixed enum, so admins manage one set
 * of categories everywhere — the workout-library routes validate this
 * against ExerciseCategory on create/update.
 */
const workoutLibrarySchema = new Schema(
  {
    gymId:       { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
    name:        { type: String, required: true, trim: true, set: formatHeading },
    category:    { type: String, trim: true, lowercase: true, default: '' },
    description: { type: String, default: '' },

    // Where this item sits within its category's sequence — drives the
    // order exercises/videos appear in the member portal's Videos tab.
    // New items are appended to the end of their category by default;
    // admins can reorder via PATCH /reorder.
    order: { type: Number, default: 0 },

    // Cloudinary — both optional, a workout can have either, both, or neither
    imageUrl:      { type: String, default: '' },
    imagePublicId: { type: String, default: '' },

    videoUrl:         { type: String, default: '' },
    videoPublicId:    { type: String, default: '' },
    videoDurationSec: { type: Number },   // populated from Cloudinary's own metadata on upload

    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
)

export default model('WorkoutLibrary', workoutLibrarySchema)
