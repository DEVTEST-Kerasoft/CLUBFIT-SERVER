import { analyze, REPLIES, greeting } from './guard.js'
import { search, TIER } from './matcher.js'
import { tryCalculators } from './calculators.js'
import { injuryFooter, healthFooter, DIET_NUDGE, AI_NOT_DOCTOR_MARKER } from './specialists.js'
import { buildSystemPrompt, OFF_TOPIC_SENTINEL } from './prompt.js'

/**
 * CLUBFIT Bot orchestrator.
 *
 *   guard (safety, scope)  ->  calculators  ->  member-data answers  ->  knowledge base  ->  LLM (only if needed)
 *
 * Everything before the LLM is free and instant. The LLM is called only when the question is in scope but
 * the knowledge base has no confident answer, and only within the member's daily budget.
 *
 * deps (injected so this module is testable without Mongo or network):
 *   loadMemberContext(): Promise<{ firstName, trainerName, workoutPlans, dietPlans, healthNotes }>
 *   reserveLlmCall():    Promise<boolean>   // false when the member's daily LLM budget is used up
 *   generate({ system, messages }): Promise<string>
 */

const DIET_NUDGE_AT = 3   // from the 3rd diet question in a conversation, add the "ask your trainer or dietitian" nudge
const DIET_LLM_LIMIT = 3  // after this many diet questions in a conversation, the LLM is no longer used for diet

const DIET_CATS = /^(supplement|general-nutrition)$/

function footerFor(footer, { entry, text, domain, dietDepth }) {
  const ctx = `${text} ${entry?.context || ''}`
  if (footer === 'injury') return injuryFooter(ctx)
  if (footer === 'health') return healthFooter(ctx)
  if (footer === 'diet') {
    const always = entry && DIET_CATS.test(entry.cat)
    return always || dietDepth >= DIET_NUDGE_AT ? DIET_NUDGE : ''
  }
  return ''
}

const join = (...parts) => parts.filter(Boolean).join('\n\n')

function localMemberAnswer(text, ctx) {
  const t = text.toLowerCase()
  if (/\bmy\b[^.?!]{0,15}\b(workout|training|exercise|gym)\b[^.?!]{0,10}\b(plan|routine|schedule|program)/.test(t) || /\bassigned (workout|plan)/.test(t)) {
    if (!ctx.workoutPlans.length) return 'You don\u2019t have a workout plan assigned yet. Ask your trainer to assign one, or tell me your level, goal and days per week (for example "4 day muscle gain plan for intermediate") and I\u2019ll suggest a starting point.'
    const lines = ctx.workoutPlans.map((p) => `- **${p.name}** (${p.goal}, ${p.days?.length || 0} training days${p.days?.[0]?.focus ? `, starts with ${p.days[0].focus}` : ''})`)
    return `**Your assigned workout plans**\n${lines.join('\n')}\nOpen the Workouts tab for the full session details. Ask me how to do any exercise in it.`
  }
  if (/\bmy\b[^.?!]{0,10}\b(diet|meal|nutrition)\b[^.?!]{0,10}\b(plan|chart)/.test(t)) {
    if (!ctx.dietPlans.length) return 'You don\u2019t have a diet plan assigned yet. Your gym trainer or a dietitian can prepare one for you.'
    const lines = ctx.dietPlans.map((p) => `- **${p.name}** (${p.goal}${p.targetCalories ? `, ${p.targetCalories} kcal` : ''}${p.targetProtein ? `, ${p.targetProtein} g protein` : ''})`)
    return `**Your assigned diet plans**\n${lines.join('\n')}\nOpen the Diet tab for the full plan.`
  }
  if (/\bmy (trainer|coach)\b/.test(t)) {
    return ctx.trainerName ? `Your assigned trainer is **${ctx.trainerName}**. They\u2019re the best person to tailor your workouts and diet.` : 'You don\u2019t have a trainer assigned yet. Ask at the front desk.'
  }
  return null
}

const needsMemberData = (text) => /\b(my|assigned)\b[^.?!]{0,20}\b(workout|training|exercise|gym|diet|meal|nutrition|trainer|coach|plan)\b/i.test(text)

export async function respond({ messages, deps }) {
  const last = messages[messages.length - 1]
  const history = messages.slice(0, -1)
  const text = last.content
  const g = analyze(text, history)

  // 1. Safety and scope — no LLM, no cost
  switch (g.kind) {
    case 'crisis': return { reply: REPLIES.crisis, source: 'guard', kind: g.kind }
    case 'emergency': return { reply: REPLIES.emergency, source: 'guard', kind: g.kind }
    case 'urgent': return { reply: REPLIES.urgent(g.urgentWho), source: 'guard', kind: g.kind }
    case 'harm_ed': return { reply: REPLIES.harmEd, source: 'guard', kind: g.kind }
    case 'harm_ped': return { reply: REPLIES.harmPed, source: 'guard', kind: g.kind }
    case 'injection': return { reply: REPLIES.injection, source: 'guard', kind: g.kind }
    case 'offtopic': return { reply: REPLIES.offtopic, source: 'guard', kind: g.kind }
    case 'thanks': return { reply: REPLIES.thanks, source: 'local', kind: g.kind }
    case 'bye': return { reply: REPLIES.bye, source: 'local', kind: g.kind }
    case 'meta': return { reply: REPLIES.meta, source: 'local', kind: g.kind }
    case 'greeting': {
      const ctx = await deps.loadMemberContext().catch(() => ({}))
      return { reply: greeting(ctx.firstName), source: 'local', kind: g.kind }
    }
  }

  // 2. Calculators (BMI, calories, protein, 1RM, heart-rate zones)
  const calc = tryCalculators(text)
  if (calc) {
    return { reply: join(calc.reply, footerFor(calc.footer, { text, domain: g.domain, dietDepth: g.dietDepth })), source: 'calc' }
  }

  // 3. Answers from the member's own plans
  let memberCtx = null
  const ctx = async () => (memberCtx ||= await deps.loadMemberContext())
  if (needsMemberData(text)) {
    const local = localMemberAnswer(text, await ctx())
    if (local) return { reply: local, source: 'local' }
  }

  // 4. Knowledge base
  const query = g.followUp ? `${history.filter((m) => m.role === 'user').slice(-1)[0]?.content || ''} ${text}` : text
  const hit = search(query)
  let tier = hit.tier
  if (g.followUp && tier === TIER.HIGH && (hit.structured || hit.score < 0.85)) tier = TIER.MEDIUM
  // Symptom questions ("my shoulder clicks when I press") must not be answered with a generic exercise or food entry.
  if (tier === TIER.HIGH && g.domain === 'injury' && /^(exercise|muscle|food|stretch|plan|supplement)$/.test(hit.entry.cat)) tier = TIER.MEDIUM

  const fromKb = (entry, source = 'kb') => ({
    // Injury-related questions always carry the "AI, not a doctor" footer, even when the matched entry is general Q&A.
    reply: join(entry.answer, footerFor(entry.footer || (g.domain === 'injury' ? 'injury' : null), { entry, text, domain: g.domain, dietDepth: g.dietDepth })),
    source, kbId: entry.id, score: Number(hit.score.toFixed(2)),
  })

  if (tier === TIER.HIGH) return fromKb(hit.entry)

  // 5. Diet policy: tolerate general nutrition, redirect personal / medical plans
  if (g.diet.medical) return { reply: join(REPLIES.dietMedical, DIET_NUDGE), source: 'guard', kind: 'diet_medical' }
  if (g.diet.personal) return { reply: join(REPLIES.dietPersonal, DIET_NUDGE), source: 'guard', kind: 'diet_personal' }
  if (g.domain === 'diet' && g.dietDepth > DIET_LLM_LIMIT) {
    if (tier === TIER.MEDIUM) return fromKb(hit.entry)
    return { reply: join(REPLIES.dietLimit, DIET_NUDGE), source: 'guard', kind: 'diet_limit' }
  }

  // 6. LLM fallback, within the member's daily budget
  const withinBudget = await deps.reserveLlmCall()
  if (!withinBudget) {
    if (tier === TIER.MEDIUM) return fromKb(hit.entry, 'kb-budget')
    return { reply: REPLIES.llmCap, source: 'guard', kind: 'llm_cap' }
  }

  const c = await ctx().catch(() => ({}))
  const grounding = tier === TIER.MEDIUM ? hit.candidates.filter((x) => x.score >= 0.35).slice(0, 2).map((x) => x.entry.answer) : []
  const system = buildSystemPrompt({ ...c, grounding, borderline: g.borderline })

  let raw
  try {
    raw = await deps.generate({ system, messages })
  } catch (err) {
    if (tier === TIER.MEDIUM) return fromKb(hit.entry, 'kb-fallback')
    throw err
  }
  if (!raw || !raw.trim()) {
    if (tier === TIER.MEDIUM) return fromKb(hit.entry, 'kb-fallback')
    const err = new Error('Empty response from AI provider'); err.status = 502; throw err
  }
  if (raw.includes(OFF_TOPIC_SENTINEL)) return { reply: REPLIES.offtopic, source: 'guard', kind: 'offtopic_llm' }

  let reply = raw.replace(/\[\[[A-Z_]+\]\]/g, '').trim()
  const lower = reply.toLowerCase()
  const extras = []
  if (g.domain === 'injury' && !lower.includes(AI_NOT_DOCTOR_MARKER)) extras.push(injuryFooter(`${text} ${reply}`))
  else if (g.domain === 'health' && /diabet|pressure|asthma|pregnan|dizz|heart|medic|thyroid|pcos/i.test(text) && !lower.includes(AI_NOT_DOCTOR_MARKER)) extras.push(healthFooter(`${text} ${reply}`))
  if (g.domain === 'diet' && !/dietitian|dietician|trainer/i.test(reply) && g.dietDepth >= 2) extras.push(DIET_NUDGE)
  return { reply: join(reply, ...extras), source: 'llm', tier: tier === TIER.MEDIUM ? 'grounded' : 'plain' }
}

/** Quick-start prompts the KB answers instantly (so tapping one costs nothing). */
export const SUGGESTIONS = [
  'How do I do a proper squat?',
  'Create a 4 day muscle gain plan for intermediate',
  'How much protein do I need per day?',
  'What should I eat before and after my workout?',
  'My knee hurts when I squat. What should I do?',
  'How should I warm up before lifting?',
  'What are the best exercises for core?',
  'How can I lose belly fat?',
]
