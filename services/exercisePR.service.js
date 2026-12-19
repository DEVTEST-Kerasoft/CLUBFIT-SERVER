import MemberWorkoutLog from '../models/MemberWorkoutLog.js'
import PTSession from '../models/PTSession.js'
import { newPRState, addSource, finalizePRs } from '../utils/exercisePR.js'

// The rules (what history counts, what a PR is, tie-breaks) are documented
// once, in utils/exercisePR.js. This file only reads the records.
export { prKey, parseRepsMax, computeExercisePRs, detectNewPRs, beatsRecord } from '../utils/exercisePR.js'

/**
 * A member's PRs, read straight from the database.
 *
 *   includeLogs  — false when the viewer may not see the member's self-kept
 *                  logs (the member's log-sharing choice, for staff).
 *   ptTrainerId  — limit PT sessions to one trainer (a trainer only ever sees
 *                  their own sessions); omit for the member / owner / manager.
 *   excludeLogId — leave one workout log out (the log that was just saved, when
 *                  asking "what was the record BEFORE it?").
 *   extraSources — more { exercises } to count as history (e.g. what a log
 *                  already held before a video session was appended to it).
 *
 * Streams the records through a cursor and keeps only the running best per
 * exercise, so a member with years of history costs next to no memory.
 */
export async function getMemberExercisePRs({ gymId, memberId, includeLogs = true, ptTrainerId = null, excludeLogId = null, extraSources = [] }) {
  const state = newPRState()
  const fields = 'date exercises.name exercises.weight exercises.reps'

  if (includeLogs) {
    const logFilter = { gymId, memberId }
    if (excludeLogId) logFilter._id = { $ne: excludeLogId }
    const logs = MemberWorkoutLog.find(logFilter).select(fields).lean().cursor()
    for await (const log of logs) addSource(state, { id: log._id, type: 'log', date: log.date, exercises: log.exercises })
  }

  const ptFilter = { gymId, memberId, status: 'completed' }
  if (ptTrainerId) ptFilter.trainerId = ptTrainerId
  const sessions = PTSession.find(ptFilter).select(fields).lean().cursor()
  for await (const s of sessions) addSource(state, { id: s._id, type: 'pt', date: s.date, exercises: s.exercises })

  extraSources.forEach((x, i) => addSource(state, { id: `extra-${i}`, type: 'log', date: null, exercises: x.exercises }))

  return finalizePRs(state)
}
