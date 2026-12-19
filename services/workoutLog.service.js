import MemberWorkoutLog from '../models/MemberWorkoutLog.js'
import PTSession from '../models/PTSession.js'
import Member from '../models/Member.js'
import ExerciseCategory from '../models/ExerciseCategory.js'
import { estimateCaloriesBurned } from '../utils/calories.js'
import { istStartOfDay, istEndOfDay } from '../utils/dateIST.js'
import { notifyNewPRs } from './progress.service.js'
import { evaluateEngagement } from './engagement.service.js'

/**
 * Estimate calories the same way PT sessions do — filling in a bodyweight
 * from the member's most recent logged entry (across BOTH self-logged
 * workouts and PT sessions) if this one doesn't have one yet.
 */
export async function resolveCalories({ gymId, memberId, excludeId, bodyWeight, durationMinutes, exercises }) {
  let weightKg = Number(bodyWeight) || null

  if (!weightKg) {
    const [lastLog, lastSession] = await Promise.all([
      MemberWorkoutLog.findOne({
        gymId, memberId, bodyWeight: { $exists: true, $ne: null },
        ...(excludeId ? { _id: { $ne: excludeId } } : {}),
      }).sort({ date: -1 }).select('bodyWeight date'),
      PTSession.findOne({
        gymId, memberId, bodyWeight: { $exists: true, $ne: null },
      }).sort({ date: -1 }).select('bodyWeight date'),
    ])
    const candidates = [lastLog, lastSession].filter(Boolean).sort((a, b) => new Date(b.date) - new Date(a.date))
    weightKg = candidates[0]?.bodyWeight || null
  }
  if (!weightKg) return null

  const member = await Member.findOne({ _id: memberId, gymId }).select('height')
  return estimateCaloriesBurned({ heightCm: member?.height, weightKg, durationMinutes, exercises })
}

/** Same sanitising the workout-log routes apply to client-sent exercises. */
export function cleanExercises(exercises) {
  if (!Array.isArray(exercises)) return []
  return exercises.filter((e) => e?.name?.trim()).map((e) => ({
    name: String(e.name).slice(0, 120),
    sets: e.sets !== undefined && e.sets !== null && e.sets !== '' ? Number(e.sets) : undefined,
    reps: e.reps !== undefined && e.reps !== null && e.reps !== '' ? String(e.reps).slice(0, 20) : undefined,
    weight: e.weight !== undefined && e.weight !== null && e.weight !== '' ? Number(e.weight) : undefined,
    muscleGroup: e.muscleGroup ? String(e.muscleGroup).slice(0, 30) : undefined,
  }))
}

/** key → display label for the gym's categories (falls back to a capitalised key). */
export async function categoryLabelMap(gymId) {
  const cats = await ExerciseCategory.find({ gymId }).select('key label').lean()
  return new Map(cats.map((c) => [c.key, c.label]))
}

const labelOf = (key, labels) => labels?.get(key) || (key ? key.charAt(0).toUpperCase() + key.slice(1) : '')

/** Category labels in first-appearance order: ['Chest', 'Shoulders']. */
export function categoryLabels(exercises, labels) {
  const keys = []
  for (const e of exercises || []) if (e?.muscleGroup && !keys.includes(e.muscleGroup)) keys.push(e.muscleGroup)
  return keys.map((k) => labelOf(k, labels))
}

// Title rules: 1–2 categories → "Chest" / "Chest/Shoulders"; 3–4 categories →
// the two with the MOST exercises (ties go to whichever appeared first);
// 5+ categories → "Circuit". "Workout" when nothing is tagged.
const TITLE_MAX_NAMED = 2
const TITLE_CIRCUIT_ABOVE = 4

export function autoTitle(exercises, labels) {
  const counts = new Map() // categoryKey → exercise count, in first-appearance order
  for (const e of exercises || []) {
    if (e?.muscleGroup) counts.set(e.muscleGroup, (counts.get(e.muscleGroup) || 0) + 1)
  }
  if (counts.size === 0) return 'Workout'
  if (counts.size > TITLE_CIRCUIT_ABOVE) return 'Circuit'
  const keys = [...counts.keys()]
  const top = counts.size > TITLE_MAX_NAMED
    ? keys.map((k, i) => ({ k, i })).sort((a, b) => counts.get(b.k) - counts.get(a.k) || a.i - b.i).slice(0, TITLE_MAX_NAMED).map((x) => x.k)
    : keys
  return top.map((k) => labelOf(k, labels)).join('/')
}

/**
 * Turns a finished Workout Videos session (kept on the member's device until
 * they chose to log it) into a real workout log — WITHOUT ever creating a
 * second log for the same day:
 *   • if the member already has a log on the workout's IST calendar day, the
 *     session's exercises are appended to it (earliest log of that day if
 *     there are several), its duration grows by the session's, and body
 *     weight is set when one was entered;
 *   • otherwise a new log is created, dated at the workout's start.
 * The title is regenerated from the log's categories (see autoTitle) unless the member gave the existing log a custom title, which is kept.
 *
 * `sessionId` makes this safe to retry: if the same session was already
 * merged (first request landed, response got lost), the existing log is
 * returned untouched instead of appending the exercises again.
 */
export async function logOrAppendWorkout({
  gymId, memberId, sessionId, exercises: rawExercises, startedAt, lastActivityAt, bodyWeight,
}) {
  const exercises = cleanExercises(rawExercises)

  if (sessionId) {
    const already = await MemberWorkoutLog.findOne({ gymId, memberId, videoSessionIds: sessionId })
    if (already) return { log: already, appended: true, duplicate: true }
  }

  const draftMinutes = Math.min(180, Math.max(5, Math.round((new Date(lastActivityAt) - new Date(startedAt)) / 60000) || 5))
  const labels = await categoryLabelMap(gymId)

  const existing = await MemberWorkoutLog.findOne({
    gymId, memberId,
    date: { $gte: istStartOfDay(startedAt), $lte: istEndOfDay(startedAt) },
  }).sort({ date: 1 })

  let log
  let appended = false
  // What the day's log already held — still history when judging the new sets for a PR.
  let priorExercises = []
  if (existing) {
    appended = true
    priorExercises = existing.exercises.map((e) => ({ name: e.name, weight: e.weight, reps: e.reps }))
    // "Auto" also covers the old every-category title ("Chest/Back/Legs") so
    // logs titled before the 2-category / Circuit rules still get re-titled.
    const wasAuto = !existing.title || existing.title === 'Workout' ||
      existing.title === autoTitle(existing.exercises, labels) ||
      existing.title === categoryLabels(existing.exercises, labels).join('/')
    existing.exercises.push(...exercises)
    if (wasAuto) existing.title = autoTitle(existing.exercises, labels)
    existing.durationMinutes = (existing.durationMinutes || 0) + draftMinutes
    if (bodyWeight) existing.bodyWeight = bodyWeight
    if (sessionId) existing.videoSessionIds = [...(existing.videoSessionIds || []), sessionId]
    existing.caloriesBurned = await resolveCalories({
      gymId, memberId, excludeId: existing._id,
      bodyWeight: existing.bodyWeight, durationMinutes: existing.durationMinutes, exercises: existing.exercises,
    })
    await existing.save()
    log = existing
  } else {
    const caloriesBurned = await resolveCalories({
      gymId, memberId, bodyWeight, durationMinutes: draftMinutes, exercises,
    })
    log = await MemberWorkoutLog.create({
      gymId, memberId, date: new Date(startedAt),
      title: autoTitle(exercises, labels),
      durationMinutes: draftMinutes,
      exercises, bodyWeight, notes: '', caloriesBurned,
      videoSessionIds: sessionId ? [sessionId] : undefined,
    })
  }

  // New-PR alert, then badges/challenges (fire-and-forget; never delays the response).
  // Only the NEW exercises are checked, against everything before them: all other
  // logs + completed PT sessions, plus (when appending) what this day's log held
  // before. The log itself is excluded because it now already contains the new sets.
  notifyNewPRs({ gymId, memberId, exercises, excludeLogId: log._id, priorExercises })
    .finally(() => evaluateEngagement(memberId))

  return { log, appended }
}
