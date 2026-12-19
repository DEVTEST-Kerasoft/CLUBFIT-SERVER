import cron from 'node-cron'
import { isMaintenance } from '../utils/maintenance.js'
import { runBackupReminderCheck } from '../services/backupReminder.service.js'

/**
 * Daily, 9:30 AM IST: email the owner if there has been no database backup in the last 7 days
 * (once a week at most). Also checks shortly after the server starts, in case it was asleep or
 * restarting at 9:30.
 */
export function startBackupReminderJob() {
  const run = async () => {
    if (isMaintenance()) return
    try {
      const n = await runBackupReminderCheck()
      if (n > 0) console.log('[cron] Sent the backup reminder email')
    } catch (e) { console.error('[cron:backup-reminder] failed:', e.message) }
  }
  cron.schedule('0 4 * * *', run)
  setTimeout(run, 90_000)
  console.log('\u2705 Backup reminder cron job scheduled')
}
