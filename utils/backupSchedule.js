/**
 * When a database backup is "due". Pure functions (no database), so the rule is easy to test
 * (npm run test:backup).
 *
 * A backup is overdue once the last one is MORE than 7 days old. A gym that has never been backed
 * up counts from the day its record was created, so a brand-new install isn't nagged by email on
 * day one (the dashboard still shows a reminder straight away, since there is nothing saved yet).
 */
export const BACKUP_INTERVAL_DAYS = 7
const DAY = 24 * 60 * 60 * 1000

export function backupState({ lastAt, createdAt, now = new Date() } = {}) {
  const last = lastAt ? new Date(lastAt) : null
  const baseline = last || (createdAt ? new Date(createdAt) : now)
  const ageDays = Math.max(0, (now - baseline) / DAY)
  const overdue = ageDays > BACKUP_INTERVAL_DAYS
  return {
    neverBackedUp: !last,
    lastAt: last,
    daysSince: last ? Math.floor(ageDays) : null,
    overdue,
    dueAt: new Date(baseline.getTime() + BACKUP_INTERVAL_DAYS * DAY),
    // What the dashboard shows: nothing saved yet, or the last one is too old.
    showReminder: !last || overdue,
  }
}

/**
 * Should the owner be emailed now? Only when the backup is overdue, and at most once a week
 * (a reminder already sent in the last 7 days is not repeated; the hour of slack keeps a daily job
 * from skipping a week because it ran a few minutes early).
 */
export function shouldEmailReminder({ state, reminderSentAt, now = new Date() }) {
  if (!state.overdue) return false
  if (!reminderSentAt) return true
  return now - new Date(reminderSentAt) >= BACKUP_INTERVAL_DAYS * DAY - 60 * 60 * 1000
}
