import Invoice from '../models/Invoice.js'
import Attendance from '../models/Attendance.js'

export const r2 = (n) => Math.round(n * 100) / 100
const IST = 330 * 60000
export const ist = (d) => new Date(new Date(d).getTime() + IST) // read with getUTC*
export function monthRange(month) {
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : ist(Date.now()).toISOString().slice(0, 7)
  const [y, mo] = m.split('-').map(Number)
  return { month: m, from: new Date(Date.UTC(y, mo - 1, 1) - IST), to: new Date(Date.UTC(y, mo, 1) - IST) }
}

// Base salary in force at the end of a month. Each history row holds the value that
// was replaced at changedAt, so the first change after the month has the old figure.
export function salaryAt(record, monthEnd) {
  const later = (record.history || [])
    .filter((h) => h.changedAt >= monthEnd)
    .sort((a, b) => a.changedAt - b.changedAt)[0]
  return later ? later.monthlyBaseSalary : record.monthlyBaseSalary
}

export const openInvoices = (filter = {}) => Invoice.find({
  ...filter, status: { $in: ['pending', 'partial', 'overdue'] }, fulfilled: { $ne: false },
}).populate('memberId', 'name phone')

export function nextDue(inv) {
  const i = inv.instalments?.find((x) => x.payUpTo > (inv.amountPaid || 0) + 0.01)
  if (i) return { date: i.dueDate, amount: r2(i.payUpTo - (inv.amountPaid || 0)) }
  return { date: inv.dueDate || inv.createdAt, amount: inv.balanceDue }
}

// Money actually received in [from, to). Older paid invoices have no payment rows.
export async function collected(gymId, from, to) {
  const list = await Invoice.find({ gymId, status: { $nin: ['cancelled', 'refunded'] },
    $or: [{ 'payments.paidAt': { $gte: from, $lt: to } }, { paidAt: { $gte: from, $lt: to } }] })
  const within = (d) => d >= from && d < to
  return r2(list.reduce((sum, inv) => {
    const rows = inv.payments || []
    let t = rows.filter((p) => within(p.paidAt)).reduce((a, p) => a + p.amount, 0)
    if (inv.status === 'paid' && inv.paidAt && within(inv.paidAt))
      t += Math.max(0, inv.totalAmount - rows.reduce((a, p) => a + p.amount, 0))
    return sum + t
  }, 0))
}

// Average check-ins per IST hour for each weekday over the last 8 weeks.
export async function crowdForecast(gymId) {
  const rows = await Attendance.find({ gymId, type: 'gym', checkInTime: { $gte: new Date(Date.now() - 56 * 864e5) } })
    .select('checkInTime').lean()
  const today = ist(Date.now()).getUTCDay()
  const week = Array.from({ length: 7 }, () => ({ days: new Set(), hours: Array(24).fill(0) }))
  for (const { checkInTime } of rows) {
    const t = ist(checkInTime); const w = week[t.getUTCDay()]
    w.days.add(t.toISOString().slice(0, 10)); w.hours[t.getUTCHours()]++
  }
  const forecast = week.map(({ days, hours }, weekday) => {
    const avg = hours.map((n, hour) => ({ hour, avg: days.size ? Math.round(n / days.size * 10) / 10 : 0 }))
    const open = avg.filter((h) => rows.some((r) => ist(r.checkInTime).getUTCHours() === h.hour))
    const by = [...open].sort((a, b) => a.avg - b.avg)
    return { weekday, samples: days.size, hours: open, quietest: by[0]?.hour ?? null, busiest: by.at(-1)?.hour ?? null }
  })
  return { today, week: forecast }
}
