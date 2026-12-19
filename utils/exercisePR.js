/**
 * ─────────────────────────────────────────────────────────────────────────
 * Exercise personal records — THE single definition (pure rules, no DB).
 * Database access lives in services/exercisePR.service.js.
 *
 * The workout-video player, the member's workout logs, the member's PT tab
 * and the admin PT-session screens all show a PR from here. Nothing in the
 * apps computes one on its own any more, so the same exercise can never show
 * a different PR on different screens.
 *
 * What counts as history
 *   • every self-logged workout (MemberWorkoutLog), and
 *   • every COMPLETED PT session (PTSession) — scheduled / missed / cancelled
 *     sessions can carry planned weights that were never lifted.
 *   No record-count cap: the PR is the best across the member's whole history.
 *
 * What a PR is (per exercise, matched case-insensitively by name)
 *   • weight PR — the heaviest weight ever logged. Ties go to the higher-rep
 *                 set, then to whichever was lifted first (the day the record
 *                 was actually set).
 *   • reps PR   — only for an exercise with NO weighted entry at all
 *                 (push-ups, pull-ups…): the most reps in one entry, ties to
 *                 the earlier one.
 *   Reps are stored as strings and may be a range ("8-12"); the upper bound
 *   is what counts.
 *
 * The ordering is fully deterministic (it never depends on the order records
 * are read in), so repeated calls always agree.
 * ─────────────────────────────────────────────────────────────────────────
 */

/** Case/whitespace-insensitive exercise key — the same key the apps look PRs up by. */
export const prKey = (name) => String(name ?? '').trim().toLowerCase()

/** "8-12" → 12, "5" → 5, blank / non-numeric → null. */
export function parseRepsMax(reps) {
  if (reps == null) return null
  const nums = String(reps).match(/\d+(?:\.\d+)?/g)
  if (!nums) return null
  const n = Math.max(...nums.map(Number))
  return Number.isFinite(n) && n > 0 ? n : null
}

const timeOf = (d) => {
  if (d == null) return Infinity // note: new Date(null) is 1970, which would WIN every tie
  const t = new Date(d).getTime()
  return Number.isFinite(t) ? t : Infinity // undated entries never win a tie
}

/** Tie-breakers shared by both kinds: earlier date first, then id, so the result is order-independent. */
function earlierThan(a, b) {
  const ta = timeOf(a.date), tb = timeOf(b.date)
  if (ta !== tb) return ta < tb
  return String(a.sourceId) < String(b.sourceId)
}

/** Does weight-entry `a` beat weight-entry `b`? */
function weightBeats(a, b) {
  if (!b) return true
  if (a.weight !== b.weight) return a.weight > b.weight
  if ((a.repsNum || 0) !== (b.repsNum || 0)) return (a.repsNum || 0) > (b.repsNum || 0)
  return earlierThan(a, b)
}

/** Does reps-only entry `a` beat reps-only entry `b`? */
function repsBeats(a, b) {
  if (!b) return true
  if (a.repsNum !== b.repsNum) return a.repsNum > b.repsNum
  return earlierThan(a, b)
}

/** Fresh accumulator. Feed it sources with addSource(), read it with finalizePRs(). */
export const newPRState = () => new Map()

/**
 * Folds one workout log / PT session into the accumulator.
 * source: { id, type: 'log' | 'pt', date, exercises: [{ name, weight, reps }] }
 */
export function addSource(state, source) {
  const exercises = source?.exercises
  if (!Array.isArray(exercises)) return state
  for (const ex of exercises) {
    const key = prKey(ex?.name)
    if (!key) continue

    const weight = Number(ex.weight)
    const repsNum = parseRepsMax(ex.reps)
    const entry = {
      name: String(ex.name).trim(),
      reps: ex.reps != null && String(ex.reps).trim() !== '' ? String(ex.reps) : null,
      repsNum,
      date: source.date ?? null,
      sourceId: String(source.id),
      sourceType: source.type,
    }

    let slot = state.get(key)
    if (!slot) { slot = { weight: null, reps: null }; state.set(key, slot) }

    if (Number.isFinite(weight) && weight > 0) {
      const candidate = { ...entry, weight }
      if (weightBeats(candidate, slot.weight)) slot.weight = candidate
    } else if (repsNum) {
      if (repsBeats(entry, slot.reps)) slot.reps = entry
    }
  }
  return state
}

/** Accumulator → { [prKey]: PR }. A weight PR always wins over a reps PR. */
export function finalizePRs(state) {
  const out = {}
  for (const [key, slot] of state) {
    if (slot.weight) {
      const { name, weight, reps, repsNum, date, sourceId, sourceType } = slot.weight
      out[key] = { name, type: 'weight', weight, reps, repsNum, date, sourceId, sourceType }
    } else if (slot.reps) {
      const { name, repsNum, date, sourceId, sourceType } = slot.reps
      out[key] = { name, type: 'reps', repsNum, date, sourceId, sourceType }
    }
  }
  return out
}

/** Pure helper (used by the test script): list of sources → PR map. */
export function computeExercisePRs(sources) {
  const state = newPRState()
  for (const s of sources || []) addSource(state, s)
  return finalizePRs(state)
}

/**
 * Would logging { weight, reps } beat `pr` (an entry from finalizePRs)?
 * Heavier weight wins, then more reps; a reps-only record is beaten by any
 * weighted entry or by more reps. Equal is NOT a new PR. The member app's
 * live "New PR" hint (member-portal/src/lib/exercisePR.js beatsPR) mirrors
 * this exactly — scripts/testExercisePR.js checks the two stay in step.
 */
export function beatsRecord(pr, { weight, reps }) {
  if (!pr) return false
  const w = Number(weight)
  const hasWeight = Number.isFinite(w) && w > 0
  const r = parseRepsMax(reps)
  if (pr.type === 'weight') {
    if (!hasWeight) return false
    return w > pr.weight || (w === pr.weight && (r || 0) > (pr.repsNum || 0))
  }
  if (hasWeight) return true
  return !!r && r > pr.repsNum
}

/**
 * Exercises in `newExercises` that set a NEW record against `previousPRs`
 * (a finalizePRs map of everything BEFORE them). The first time an exercise
 * is ever logged is not a PR — there is nothing to beat. Used for the
 * "New personal record" push, so the alert and the PR shown in the app can
 * never disagree.
 */
export function detectNewPRs(previousPRs, newExercises) {
  const fresh = computeExercisePRs([{ id: 'new', type: 'log', date: null, exercises: newExercises }])
  const out = []
  for (const [key, best] of Object.entries(fresh)) {
    const prev = previousPRs?.[key]
    if (prev && beatsRecord(prev, { weight: best.weight, reps: best.type === 'weight' ? best.reps : best.repsNum })) {
      out.push({ name: best.name, type: best.type, weight: best.weight, reps: best.reps, repsNum: best.repsNum })
    }
  }
  return out
}
