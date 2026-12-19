import MemberPTPlan, { DEFAULT_COMMISSION_PERCENT } from '../models/MemberPTPlan.js'
import User from '../models/User.js'
import Member from '../models/Member.js'
import PTSession from '../models/PTSession.js'
import { istStartOfDay, istEndOfDay, istStartOfWeek, istStartOfMonth } from '../utils/dateIST.js'

/**
 * Trainer commission is a percentage of a PT plan's fee (40% unless the owner / manager sets a different rate
 * for that trainer), spread evenly across the plan's classes.
 *
 * Earnings follow the SESSION: every COMPLETED PT session credits the trainer it was recorded under, whoever the plan's
 * default trainer is (or if it has none) — so a substitute trainer, or a plan with no default trainer, still pays out
 * correctly. There's no direct link from a PTSession to the MemberPTPlan it was delivered under (a member usually has
 * one active plan at a time), so — exactly like ptPlanSync.service.js does for classesUsed — a session counts toward a
 * plan when its date falls inside that plan's [startDate, expiryDate] window. Earnings-by-period intersects that with
 * the requested period.
 */

const PERIODS = ['total', 'monthly', 'weekly', 'daily']

/** A trainer's current commission %, for stamping on a plan when it is assigned. */
export async function getTrainerCommissionPercent(gymId, trainerId) {
  if (!trainerId) return DEFAULT_COMMISSION_PERCENT
  const t = await User.findOne({ _id: trainerId, gymId }).select('ptCommissionPercent').lean()
  return t?.ptCommissionPercent ?? DEFAULT_COMMISSION_PERCENT
}

/** Gives plans saved before commission rates existed this trainer's current rate (in memory only, nothing is saved). */
async function attachLegacyRates(gymId, plans) {
  const legacy = plans.filter((p) => p.trainerCommissionPercent == null && p.trainerId)
  if (!legacy.length) return plans
  const ids = [...new Set(legacy.map((p) => String(p.trainerId?._id || p.trainerId)))]
  const users = await User.find({ gymId, _id: { $in: ids } }).select('ptCommissionPercent').lean()
  const rates = new Map(users.map((u) => [String(u._id), u.ptCommissionPercent]))
  legacy.forEach((p) => { p.$locals.commissionPercent = rates.get(String(p.trainerId?._id || p.trainerId)) ?? DEFAULT_COMMISSION_PERCENT })
  return plans
}

/** [start, end] Date instants for a named period, or [null, null] for 'total' (unbounded). */
export function periodBounds(period, from = new Date()) {
  switch (period) {
    case 'daily':   return [istStartOfDay(from), istEndOfDay(from)]
    case 'weekly': {
      const start = istStartOfWeek(from)
      return [start, new Date(start.getTime() + 7 * 86400000 - 1)]
    }
    case 'monthly': {
      const start = istStartOfMonth(from)
      const nextMonth = new Date(start)
      nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1)
      return [start, new Date(nextMonth.getTime() - 1)]
    }
    case 'total':
    default:
      return [null, null]
  }
}

function overlap(aStart, aEnd, bStart, bEnd) {
  const start = bStart ? new Date(Math.max(aStart.getTime(), bStart.getTime())) : aStart
  const end = bEnd ? new Date(Math.min(aEnd.getTime(), bEnd.getTime())) : aEnd
  if (start > end) return null
  return [start, end]
}

/**
 * The completed sessions recorded under this trainer (optionally within [periodStart, periodEnd]), each matched to the
 * member's plan it fell under and valued at that plan's per-class earning:
 *   rows: [{ session, plan, perClass }]  (sessions with no plan covering their date are left out — nothing to pay on)
 * The rate is the plan's own locked-in rate when this trainer is the plan's trainer, otherwise this trainer's current rate.
 */
async function creditedSessions(gymId, trainerId, periodStart, periodEnd) {
  const dateFilter = periodStart || periodEnd
    ? { date: { ...(periodStart ? { $gte: periodStart } : {}), ...(periodEnd ? { $lte: periodEnd } : {}) } }
    : {}
  const sessions = await PTSession.find({ gymId, trainerId, status: 'completed', ...dateFilter }).select('memberId date').lean()
  if (!sessions.length) return []

  const memberIds = [...new Set(sessions.map((x) => String(x.memberId)))]
  const [plans, trainer] = await Promise.all([
    MemberPTPlan.find({ gymId, memberId: { $in: memberIds } }).sort({ startDate: 1 }),
    User.findOne({ _id: trainerId, gymId }).select('ptCommissionPercent').lean(),
  ])
  const myRate = trainer?.ptCommissionPercent ?? DEFAULT_COMMISSION_PERCENT
  const plansByMember = new Map()
  for (const p of plans) {
    const k = idStr(p.memberId)
    if (!plansByMember.has(k)) plansByMember.set(k, [])
    plansByMember.get(k).push(p)
  }

  const rows = []
  for (const session of sessions) {
    const candidates = (plansByMember.get(idStr(session.memberId)) || [])
      .filter((p) => p.startDate <= session.date && session.date <= p.expiryDate)
    // If plans overlap, prefer one that is this trainer's own, then the earliest started.
    const plan = candidates.find((p) => idStr(p.trainerId) === idStr(trainerId)) || candidates[0]
    if (!plan || !(plan.classesTotal > 0)) continue
    const own = idStr(plan.trainerId) === idStr(trainerId) && plan.trainerCommissionPercent != null
    const rate = own ? plan.trainerCommissionPercent : myRate
    rows.push({ session, plan, perClass: (plan.fee * rate) / 100 / plan.classesTotal })
  }
  return rows
}

/**
 * Earnings for one trainer within a period: every completed session recorded under them in that period (whichever
 * plan it fell under, and whoever that plan's default trainer is), valued at that plan's per-class earning.
 */
export async function computeTrainerEarnings(gymId, trainerId, period = 'total') {
  const [periodStart, periodEnd] = periodBounds(period)
  const rows = await creditedSessions(gymId, trainerId, periodStart, periodEnd)

  let periodEarning = 0
  const byMember = new Map()
  for (const { session, perClass } of rows) {
    periodEarning += perClass
    const memberId = String(session.memberId)
    const prev = byMember.get(memberId) || { memberId, memberName: '', earning: 0, classes: 0 }
    prev.earning += perClass
    prev.classes += 1
    byMember.set(memberId, prev)
  }
  if (byMember.size) {
    const members = await Member.find({ gymId, _id: { $in: [...byMember.keys()] } }).select('name').lean()
    for (const m of members) { const row = byMember.get(String(m._id)); if (row) row.memberName = m.name }
    for (const [id, v] of byMember) if (!v.memberName) byMember.delete(id)   // member record was deleted
  }

  const list = [...byMember.values()]
  return {
    period,
    periodEarning: list.reduce((n, m) => n + m.earning, 0),
    classesInPeriod: list.reduce((n, m) => n + m.classes, 0),
    byMember: list,
  }
}

const idStr = (v) => String(v?._id || v || '')
const inWindow = (plan, date) => plan.startDate <= date && date <= plan.expiryDate

/**
 * For each given plan: how many of its completed sessions were taken by its OWN trainer (or by nobody in particular —
 * they count as the plan trainer's) and how many by OTHER trainers (substitutes), with those sessions' dates.
 *   Map(planId -> { own: number, others: Map(trainerId -> { count, dates: Date[] }) })
 * A session belongs to the member's plan whose dates cover it, preferring the session trainer's own plan — the same
 * rule creditedSessions() uses, so the totals and the ledgers always agree.
 */
async function loadSplits(gymId, plans) {
  const memberIds = [...new Set(plans.map((p) => idStr(p.memberId)).filter(Boolean))]
  const splits = new Map()
  if (!memberIds.length) return splits
  const [allPlans, sessions] = await Promise.all([
    MemberPTPlan.find({ gymId, memberId: { $in: memberIds } }).sort({ startDate: 1 }),
    PTSession.find({ gymId, memberId: { $in: memberIds }, status: 'completed' }).select('memberId date trainerId').sort({ date: 1 }).lean(),
  ])
  const byMember = new Map()
  for (const p of allPlans) {
    const k = idStr(p.memberId)
    if (!byMember.has(k)) byMember.set(k, [])
    byMember.get(k).push(p)
  }
  for (const sess of sessions) {
    const cands = (byMember.get(idStr(sess.memberId)) || []).filter((p) => inWindow(p, sess.date))
    const plan = (sess.trainerId && cands.find((p) => idStr(p.trainerId) === idStr(sess.trainerId))) || cands[0]
    if (!plan) continue
    const e = splits.get(idStr(plan._id)) || { own: 0, others: new Map() }
    if (!sess.trainerId || idStr(sess.trainerId) === idStr(plan.trainerId)) e.own += 1
    else {
      const o = e.others.get(idStr(sess.trainerId)) || { count: 0, dates: [] }
      o.count += 1
      o.dates.push(sess.date)
      e.others.set(idStr(sess.trainerId), o)
    }
    splits.set(idStr(plan._id), e)
  }
  return splits
}

async function trainerNames(gymId, ids) {
  const list = [...new Set(ids.map(idStr).filter(Boolean))]
  if (!list.length) return new Map()
  const users = await User.find({ gymId, _id: { $in: list } }).select('name').lean()
  return new Map(users.map((u) => [String(u._id), u.name]))
}

/** Value of one class of `plan` when taken by a trainer on `ratePercent`. */
const perClassAt = (plan, ratePercent) => (plan.classesTotal > 0 ? (plan.fee * ratePercent) / 100 / plan.classesTotal : 0)

/**
 * Plans (of OTHER trainers, or with no trainer) that this trainer took completed sessions on, with what they are owed.
 * `statuses` limits which plan states to look at. Each: { plan, classes, amount, paid, dates }
 */
async function substitutePlans(gymId, trainerId, statuses) {
  const sessions = await PTSession.find({ gymId, trainerId, status: 'completed' }).select('memberId').lean()
  const memberIds = [...new Set(sessions.map((x) => idStr(x.memberId)))]
  if (!memberIds.length) return []
  const [plans, trainer] = await Promise.all([
    MemberPTPlan.find({ gymId, memberId: { $in: memberIds }, status: { $in: statuses }, trainerId: { $ne: trainerId } })
      .populate('memberId', 'name').populate('trainerId', 'name').sort({ startDate: -1 }),
    User.findOne({ _id: trainerId, gymId }).select('ptCommissionPercent').lean(),
  ])
  const myRate = trainer?.ptCommissionPercent ?? DEFAULT_COMMISSION_PERCENT
  const splits = await loadSplits(gymId, plans)
  const out = []
  for (const plan of plans) {
    if (!plan.memberId) continue
    const o = splits.get(idStr(plan._id))?.others.get(idStr(trainerId))
    if (!o?.count) continue
    const entry = (plan.substitutePayouts || []).find((e) => idStr(e.trainerId) === idStr(trainerId))
    const paid = !!entry?.paid
    out.push({
      plan, classes: o.count, dates: o.dates, paid, paidAt: entry?.paidAt || null,
      amount: paid && entry.paidAmount != null ? entry.paidAmount : o.count * perClassAt(plan, myRate),
    })
  }
  return out
}

/** What a substitute is owed on one plan right now — used when marking it paid, so the amount is kept as paid. */
export async function substituteLine(gymId, plan, trainerId) {
  const trainer = await User.findOne({ _id: trainerId, gymId }).select('ptCommissionPercent').lean()
  const splits = await loadSplits(gymId, [plan])
  const classes = splits.get(idStr(plan._id))?.others.get(idStr(trainerId))?.count || 0
  return { classes, amount: classes * perClassAt(plan, trainer?.ptCommissionPercent ?? DEFAULT_COMMISSION_PERCENT) }
}

/** Marks / un-marks a substitute trainer's commission on one plan as received. Returns false if they took no sessions on it. */
export async function setSubstitutePaid(gymId, plan, trainerId, paid, userId) {
  const line = await substituteLine(gymId, plan, trainerId)
  if (!line.classes) return false
  const entry = paid
    ? { trainerId, paid: true, paidAt: new Date(), paidBy: userId, paidClasses: line.classes, paidAmount: line.amount }
    : { trainerId, paid: false }
  const rest = (plan.substitutePayouts || []).filter((e) => idStr(e.trainerId) !== idStr(trainerId))
  plan.substitutePayouts = [...rest, entry]
  await plan.save()
  return true
}

/**
 * Commission this trainer is waiting to be paid, in two groups:
 *  - items:       finished plans (all classes used) that are THEIRS and not yet marked received — for the classes THEY took
 *                 (a class a substitute took is not theirs, so it is never paid twice);
 *  - substitutes: finished plans of OTHER trainers on which they took sessions and are not yet marked received.
 * total = both groups together.
 */
export async function getPendingPayouts(gymId, trainerId) {
  const own = await attachLegacyRates(gymId, await MemberPTPlan.find({
    gymId, trainerId, status: 'completed', 'trainerPayout.paid': false,
  }).populate('memberId', 'name'))
  const splits = await loadSplits(gymId, own)

  const items = own.filter((p) => p.memberId).map((p) => {
    const sp = splits.get(idStr(p._id))
    const ownClasses = sp ? sp.own : p.classesUsed
    const otherClasses = sp ? [...sp.others.values()].reduce((n, o) => n + o.count, 0) : 0
    return { planId: p._id, memberId: p.memberId._id, memberName: p.memberId.name, planName: p.name, amount: ownClasses * p.perClassEarning, ownClasses, otherClasses }
  })

  const subs = (await substitutePlans(gymId, trainerId, ['completed'])).filter((x) => !x.paid)
  const substitutes = subs.map((x) => ({
    planId: x.plan._id, trainerId, memberId: x.plan.memberId._id, memberName: x.plan.memberId.name, planName: x.plan.name,
    forTrainerName: x.plan.trainerId?.name || '', classes: x.classes, amount: x.amount,
  }))

  const ownTotal = items.reduce((n, i) => n + i.amount, 0)
  const substituteTotal = substitutes.reduce((n, i) => n + i.amount, 0)
  return { items, total: ownTotal + substituteTotal, ownTotal, substitutes, substituteTotal }
}

/**
 * Full history of this trainer's no-longer-active plans (completed, expired or cancelled) — the "Previous earnings"
 * ledger. Each row has kind 'own' (their plan, for the classes they took) or 'substitute' (another trainer's plan they
 * covered), the amount actually earned and its payment status.
 */
export async function getPreviousPlans(gymId, trainerId) {
  const ended = ['completed', 'expired', 'cancelled']
  const own = await attachLegacyRates(gymId, await MemberPTPlan.find({ gymId, trainerId, status: { $in: ended } })
    .populate('memberId', 'name').sort({ startDate: -1 }))
  const splits = await loadSplits(gymId, own)

  const ownRows = own.filter((p) => p.memberId).map((p) => {
    const sp = splits.get(idStr(p._id))
    const ownClasses = sp ? sp.own : p.classesUsed
    return {
      kind: 'own', planId: p._id, memberId: p.memberId._id, memberName: p.memberId.name, planName: p.name, status: p.status,
      startDate: p.startDate, endDate: p.expiryDate, classesUsed: p.classesUsed, classesTotal: p.classesTotal,
      ownClasses, otherClasses: sp ? [...sp.others.values()].reduce((n, o) => n + o.count, 0) : 0,
      amount: ownClasses * p.perClassEarning, paid: !!p.trainerPayout?.paid,
    }
  })

  const subRows = (await substitutePlans(gymId, trainerId, ended)).map((x) => ({
    kind: 'substitute', planId: x.plan._id, trainerId, memberId: x.plan.memberId._id, memberName: x.plan.memberId.name,
    planName: x.plan.name, status: x.plan.status, startDate: x.plan.startDate, endDate: x.plan.expiryDate,
    classesUsed: x.classes, classesTotal: x.plan.classesTotal, forTrainerName: x.plan.trainerId?.name || '',
    amount: x.amount, paid: x.paid,
  }))

  return [...ownRows, ...subRows]
}

/**
 * Per-member breakdown for one trainer — lifetime earned-so-far from the sessions recorded under them, plus the member's
 * most relevant (latest-started) plan's class/earning detail. Covers the members of plans assigned to this trainer AND any
 * member they delivered completed sessions to (covering for another trainer, or a plan with no default trainer).
 * For a plan of theirs, `otherSessions` lists the sessions another trainer took (earning them 0, shown "by <trainer>");
 * for a plan of someone else's, `substituteFor` names the plan's own trainer.
 */
export async function getMemberBreakdown(gymId, trainerId) {
  const [rows, ownPlans] = await Promise.all([
    creditedSessions(gymId, trainerId, null, null),
    MemberPTPlan.find({ gymId, trainerId }).sort({ startDate: -1 }),
  ])
  await attachLegacyRates(gymId, ownPlans)

  const earnedByMember = new Map()   // memberId -> { total, byPlan: Map(planId -> earned) }
  for (const { session, plan, perClass } of rows) {
    const k = String(session.memberId)
    const e = earnedByMember.get(k) || { total: 0, byPlan: new Map() }
    e.total += perClass
    e.byPlan.set(String(plan._id), (e.byPlan.get(String(plan._id)) || 0) + perClass)
    earnedByMember.set(k, e)
  }

  const memberIds = [...new Set([...earnedByMember.keys(), ...ownPlans.map((p) => String(p.memberId))])]
  if (!memberIds.length) return []
  const [members, allPlans, trainer] = await Promise.all([
    Member.find({ gymId, _id: { $in: memberIds } }).select('name phone').lean(),
    MemberPTPlan.find({ gymId, memberId: { $in: memberIds } }).populate('trainerId', 'name').sort({ startDate: -1 }),
    User.findOne({ _id: trainerId, gymId }).select('ptCommissionPercent').lean(),
  ])
  const memberById = new Map(members.map((m) => [String(m._id), m]))
  const myRate = trainer?.ptCommissionPercent ?? DEFAULT_COMMISSION_PERCENT

  // The plan shown per member: latest of this trainer's own, else the member's latest.
  const chosen = new Map()
  for (const memberId of memberIds) {
    const mine = allPlans.filter((p) => idStr(p.memberId) === memberId)
    const plan = mine.find((p) => idStr(p.trainerId) === idStr(trainerId)) || mine[0]
    if (plan) chosen.set(memberId, plan)
  }
  const splits = await loadSplits(gymId, [...chosen.values()])
  const names = await trainerNames(gymId, [...splits.values()].flatMap((sp) => [...sp.others.keys()]))

  const out = []
  for (const memberId of memberIds) {
    const member = memberById.get(memberId)
    if (!member) continue // member record was deleted
    const earned = earnedByMember.get(memberId) || { total: 0, byPlan: new Map() }
    const plan = chosen.get(memberId)
    let currentPlan = null
    if (plan) {
      const isOwn = idStr(plan.trainerId) === idStr(trainerId)
      const legacy = ownPlans.find((p) => idStr(p._id) === idStr(plan._id))   // carries the rate attached for older plans
      const rate = isOwn ? (plan.trainerCommissionPercent ?? legacy?.commissionPercent ?? myRate) : myRate
      const sp = splits.get(idStr(plan._id))
      const otherSessions = isOwn && sp
        ? [...sp.others.entries()].flatMap(([tid, o]) => o.dates.map((date) => ({ date, trainerName: names.get(tid) || 'another trainer' })))
            .sort((a, b) => new Date(a.date) - new Date(b.date))
        : []
      currentPlan = {
        planId: plan._id,
        name: plan.name,
        status: plan.status,
        classesUsed: plan.classesUsed,
        classesTotal: plan.classesTotal,
        classesRemaining: plan.classesRemaining,
        totalPotentialEarning: (plan.fee * rate) / 100,
        perClassEarning: perClassAt(plan, rate),
        earnedSoFar: earned.byPlan.get(idStr(plan._id)) || 0,
        pendingPayout: isOwn && plan.status === 'completed' && !plan.trainerPayout?.paid,
        otherSessions,
        substituteFor: !isOwn ? (plan.trainerId?.name || '') : '',
      }
    }
    out.push({ memberId, memberName: member.name, memberPhone: member.phone, totalEarnedTillNow: earned.total, currentPlan })
  }
  return out.sort((a, b) => b.totalEarnedTillNow - a.totalEarnedTillNow)
}

export { PERIODS }
