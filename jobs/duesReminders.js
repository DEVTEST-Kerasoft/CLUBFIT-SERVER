import cron from 'node-cron'
import { openInvoices, nextDue, ist } from '../services/finance.service.js'
import { sendPushToMember } from '../services/pushNotification.service.js'
import { fmtDate } from '../utils/dateFormat.js'
import { isMaintenance } from '../utils/maintenance.js'

const dayNo = (d) => Math.floor(ist(d).getTime() / 864e5)

// 10 AM IST: remind 3 days before, on the day, then weekly while overdue.
export function startDuesReminderJob() {
  cron.schedule('30 4 * * *', async () => {
    if (isMaintenance()) return
    for (const inv of await openInvoices()) {
      if (!inv.memberId || !inv.balanceDue) continue
      const { date, amount } = nextDue(inv)
      const left = dayNo(date) - dayNo(Date.now())
      if (!(left === 3 || left === 0 || (left < 0 && left % 7 === 0))) continue
      await sendPushToMember(inv.memberId._id, {
        title: left < 0 ? 'Payment overdue' : 'Payment due',
        body: `₹${amount} for invoice ${inv.invoiceNumber} ${left < 0 ? 'was' : 'is'} due on ${fmtDate(date)}.`,
        url: '/billing', tag: 'dues-reminder',
      }).catch((e) => console.error('[cron:dues]', e.message))
    }
  })
}
