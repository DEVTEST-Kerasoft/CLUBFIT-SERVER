import { sendPushToMember } from './pushNotification.service.js'
import { getMemberExercisePRs, detectNewPRs } from './exercisePR.service.js'

/**
 * After a workout is logged: tell the member about any new PRs. Never throws.
 *
 * "New PR" uses the one PR rule (utils/exercisePR.js — heaviest weight, then
 * more reps), the same one the video player, workout log and PT screens
 * show, judged against the member's whole history (workout logs + completed
 * PT sessions).
 *
 *   exercises      — the exercises just logged (only these are checked)
 *   excludeLogId   — the log that now holds them, so they don't count as history
 *   priorExercises — what that log already held before these were appended to it
 */
export async function notifyNewPRs({ gymId, memberId, exercises, excludeLogId, priorExercises = [] }) {
  try {
    const previous = await getMemberExercisePRs({
      gymId, memberId, excludeLogId, extraSources: priorExercises.length ? [{ exercises: priorExercises }] : [],
    })
    const prs = detectNewPRs(previous, exercises)
    for (const pr of prs.slice(0, 3)) {
      const lift = pr.type === 'weight' ? `${pr.weight} kg${pr.reps ? ` × ${pr.reps}` : ''}` : `${pr.repsNum} reps`
      await sendPushToMember(memberId, {
        title: 'New personal record 🏆',
        body: `${pr.name}: ${lift}. Keep it up!`,
        url: '/progress', tag: `pr-${String(pr.name).toLowerCase()}`, type: 'pr',
      })
    }
    return prs
  } catch (err) {
    console.error('[progress] PR notification failed:', err.message)
    return []
  }
}

/** Latest-vs-first change for each metric that has at least two readings. */
export const METRICS = ['weightKg', 'bodyFatPct', 'chestCm', 'waistCm', 'hipsCm', 'armCm', 'thighCm']
export function metricChanges(measurements) {
  const sorted = [...measurements].sort((a, b) => new Date(a.date) - new Date(b.date))
  const out = {}
  for (const m of METRICS) {
    const pts = sorted.filter((x) => typeof x[m] === 'number')
    if (!pts.length) continue
    const first = pts[0][m], latest = pts[pts.length - 1][m]
    out[m] = { latest, first, change: pts.length > 1 ? round1(latest - first) : null, readings: pts.length }
  }
  return out
}
