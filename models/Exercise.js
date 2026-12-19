import { Schema, model } from 'mongoose'
import { formatHeading } from '../utils/textFormat.js'

/**
 * A single named exercise in the gym's catalog (e.g. "Barbell Bench Press"),
 * filed under a category by `categoryKey` (see ExerciseCategory.key). Powers
 * the exercise-name autocomplete suggestions when a member logs a workout
 * or a trainer logs a PT session.
 *
 * Distinct from WorkoutLibrary, which is a smaller, media-rich reference
 * catalog (photo/video demos) a trainer can attach to a PT session — this
 * model is the full name catalog used for fast entry + muscle-group tagging.
 */
const exerciseSchema = new Schema(
  {
    gymId:       { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
    categoryKey: { type: String, required: true, trim: true, lowercase: true, index: true },
    name:        { type: String, required: true, trim: true, set: formatHeading },
    // Optional "similar exercises" label within the category (e.g. "Triceps
    // overhead extension" shared by Overhead DB Extension and Overhead Rope
    // Extension). Exercises in the same category with the same label are shown
    // in one colour in the member video player's list, so members know they
    // don't need to repeat them. Empty = not grouped.
    similarGroup: { type: String, trim: true, default: '', maxlength: 60 },
  },
  { timestamps: true }
)

exerciseSchema.index({ gymId: 1, categoryKey: 1, name: 1 }, { unique: true })

export default model('Exercise', exerciseSchema)
