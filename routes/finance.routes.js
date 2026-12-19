import { Router } from 'express'
import Expense, { EXPENSE_CATEGORIES } from '../models/Expense.js'
import Invoice from '../models/Invoice.js'
import StaffSalary from '../models/StaffSalary.js'
import Reimbursement from '../models/Reimbursement.js'
import { protect, authorize } from '../middleware/auth.js'
import { toCsv } from '../utils/csv.js'
import { fmtDate } from '../utils/dateFormat.js'
import { r2, monthRange, collected, openInvoices, nextDue, salaryAt } from '../services/finance.service.js'

const router = Router()
router.use(protect, authorize('owner', 'manager'))
const h = (fn) => (req, res, next) => fn(req, res).catch(next)

router.get('/pnl', h(async (req, res) => {
  const { gymId } = req
  const { month, from, to } = monthRange(req.query.month)
  const [revenue, expenses, salaries, claims] = await Promise.all([
    collected(gymId, from, to),
    Expense.find({ gymId, date: { $gte: from, $lt: to } }).sort({ date: -1 }),
    StaffSalary.find({ gymId, createdAt: { $lt: to } }),
    Reimbursement.find({ gymId, status: 'paid', paidAt: { $gte: from, $lt: to } }),
  ])
  const costs = {}
  for (const e of expenses) costs[e.category] = r2((costs[e.category] || 0) + e.amount)
  // A recorded salary expense replaces the estimate from base salaries.
  const salaryEstimated = !costs.salaries && salaries.length > 0
  if (salaryEstimated) costs.salaries = r2(salaries.reduce((a, s) => a + salaryAt(s, to), 0))
  if (claims.length) costs.reimbursements = r2(claims.reduce((a, c) => a + c.amount, 0))
  const total = r2(Object.values(costs).reduce((a, b) => a + b, 0))
  res.json({ month, revenue, costs, total, profit: r2(revenue - total), salaryEstimated, expenses, categories: EXPENSE_CATEGORIES })
}))

router.post('/expenses', h(async (req, res) => {
  const { category, amount, date, note } = req.body
  if (!EXPENSE_CATEGORIES.includes(category) || !(Number(amount) > 0) || !date)
    return res.status(400).json({ message: 'Category, amount and date are required' })
  res.status(201).json(await Expense.create({ gymId: req.gymId, category, amount, date, note }))
}))
router.delete('/expenses/:id', h(async (req, res) => {
  await Expense.deleteOne({ _id: req.params.id, gymId: req.gymId })
  res.json({ ok: true })
}))

router.get('/dues', h(async (req, res) => {
  const list = await openInvoices({ gymId: req.gymId })
  const dues = list.filter((i) => i.balanceDue > 0).map((i) => {
    const n = nextDue(i)
    return { id: i._id, number: i.invoiceNumber, member: i.memberId?.name, phone: i.memberId?.phone,
      balance: i.balanceDue, nextDate: n.date, nextAmount: n.amount, overdue: n.date < new Date(), plan: i.instalments.length }
  }).sort((a, b) => a.nextDate - b.nextDate)
  res.json({ dues, total: r2(dues.reduce((a, d) => a + d.balance, 0)) })
}))

// Split the balance into monthly instalments.
router.put('/dues/:id/instalments', h(async (req, res) => {
  const count = Number(req.body.count); const first = new Date(req.body.firstDueDate)
  const inv = await Invoice.findOne({ _id: req.params.id, gymId: req.gymId })
  if (!inv || !inv.balanceDue) return res.status(404).json({ message: 'No balance on this invoice' })
  if (!Number.isInteger(count) || count < 2 || count > 12 || isNaN(first))
    return res.status(400).json({ message: 'Choose 2–12 instalments and a first due date' })
  const paid = inv.amountPaid || 0; const bal = inv.balanceDue; let prev = 0
  inv.instalments = Array.from({ length: count }, (_, k) => {
    const upTo = k === count - 1 ? bal : r2(bal * (k + 1) / count)
    const dueDate = new Date(first); dueDate.setUTCMonth(first.getUTCMonth() + k, 1)
    const last = new Date(Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth() + 1, 0)).getUTCDate()
    dueDate.setUTCDate(Math.min(first.getUTCDate(), last))
    const row = { dueDate, amount: r2(upTo - prev), payUpTo: r2(paid + upTo) }
    prev = upTo
    return row
  })
  await inv.save()
  res.json({ ok: true })
}))

// GST: invoices issued in the month. Intra-state supply assumed (CGST + SGST).
async function gstRows(req) {
  const { month, from, to } = monthRange(req.query.month)
  const list = await Invoice.find({ gymId: req.gymId, createdAt: { $gte: from, $lt: to },
    status: { $nin: ['cancelled', 'refunded'] }, fulfilled: { $ne: false } })
    .populate('memberId', 'name').sort({ createdAt: 1 })
  const rows = list.map((i) => {
    const tax = r2(i.taxAmount || 0); const cgst = r2(tax / 2)
    return { number: i.invoiceNumber, date: i.createdAt, member: i.memberId?.name || 'Member', rate: i.taxRate,
      sac: i.seller?.sac || '', taxable: r2(i.totalAmount - tax), cgst, sgst: r2(tax - cgst), total: i.totalAmount }
  })
  return { month, rows }
}

router.get('/gst', h(async (req, res) => {
  const { month, rows } = await gstRows(req)
  const byRate = {}
  for (const r of rows) {
    const b = byRate[r.rate] ||= { rate: r.rate, count: 0, taxable: 0, cgst: 0, sgst: 0, total: 0 }
    b.count++
    for (const k of ['taxable', 'cgst', 'sgst', 'total']) b[k] = r2(b[k] + r[k])
  }
  res.json({ month, summary: Object.values(byRate) })
}))

const col = (label, get) => ({ label, get })
const day = (d) => new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 10)
const xml = (s) => String(s).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
const entry = (name, amount, debit) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${name}</LEDGERNAME><ISDEEMEDPOSITIVE>${debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${(debit ? -amount : amount).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`

router.get('/gst/export', h(async (req, res) => {
  const { month, rows } = await gstRows(req)
  const { format } = req.query
  let body; let ext = 'csv'
  if (format === 'tally') {
    ext = 'xml'
    body = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>${rows.map((r) => `<TALLYMESSAGE><VOUCHER VCHTYPE="Sales" ACTION="Create"><DATE>${day(r.date).replaceAll('-', '')}</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>${xml(r.number)}</VOUCHERNUMBER><NARRATION>${xml(r.member)}</NARRATION>${entry('CLUBFIT Members', r.total, true)}${entry('Sales', r.taxable)}${entry('CGST', r.cgst)}${entry('SGST', r.sgst)}</VOUCHER></TALLYMESSAGE>`).join('')}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`
  } else if (format === 'zoho') {
    body = toCsv([col('Invoice Date', (r) => day(r.date)), col('Invoice Number', (r) => r.number), col('Customer Name', (r) => r.member),
      col('Item Name', () => 'Gym services'), col('Quantity', () => 1), col('Item Price', (r) => r.taxable),
      col('Item Tax %', (r) => r.rate), col('HSN/SAC', (r) => r.sac)], rows)
  } else {
    body = toCsv([col('Invoice', (r) => r.number), col('Date', (r) => fmtDate(r.date)), col('Member', (r) => r.member), col('SAC', (r) => r.sac),
      col('Rate %', (r) => r.rate), col('Taxable', (r) => r.taxable), col('CGST', (r) => r.cgst), col('SGST', (r) => r.sgst), col('Total', (r) => r.total)], rows)
  }
  res.attachment(`CLUBFIT-${format || 'gstr'}-${month}.${ext}`).send(body)
}))

export default router
