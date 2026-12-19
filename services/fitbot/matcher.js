import { buildKnowledge } from './knowledge/build.js'

/**
 * Knowledge-base matcher. Pure JS, no dependencies.
 *
 * Every entry carries several phrasings ("variants"). A user message is normalised
 * (lower-case, synonyms, light stemming, stop-words removed) and scored against each
 * variant with an IDF-weighted Dice coefficient, so rare words ("deadlift", "sciatica")
 * dominate and filler words barely matter. The best variant decides the entry.
 *
 * Tiers:
 *   high   -> answer straight from the KB, no LLM call
 *   medium -> related entry found; pass it to the LLM as grounding (or fall back to it)
 *   low    -> nothing relevant; LLM only (and only if the guard says the topic is allowed)
 */

const STOP = new Set(`a an the is are am was were be been being do does did doing done i me my mine you your yours we our it its to of in on at for from with and or but so if then than that this these those can could should would will shall may might must how what which who whom when where why there here about as by into out any some much many more most very really just also too get got want need like please tell give show explain help know think best good better top great ok okay bro dude sir pls plz fitbot hey hi hello yaar bhai actually usually generally everyday create make design generate suggest recommend per`.split(/\s+/))

const SYN = {
  hurts: 'pain', hurt: 'pain', hurting: 'pain', ache: 'pain', aches: 'pain', aching: 'pain', painful: 'pain', pains: 'pain', sore: 'sore',
  lose: 'loss', losing: 'loss', lost: 'loss', loss: 'loss', burn: 'burn',
  gaining: 'gain', gained: 'gain', build: 'gain', building: 'gain', bulk: 'gain', bulking: 'gain', grow: 'gain', growing: 'gain', growth: 'gain', bigger: 'gain', larger: 'gain', mass: 'gain', hypertrophy: 'gain',
  exercise: 'workout', exercises: 'workout', exercising: 'workout', training: 'workout', routine: 'workout', routines: 'workout', session: 'workout', regimen: 'workout', program: 'workout', programme: 'workout',
  technique: 'form', correctly: 'form', properly: 'form', proper: 'form', correct: 'form',
  calories: 'calorie', kcal: 'calorie', cals: 'calorie', cal: 'calorie',
  pecs: 'chest', pectoral: 'chest', pectorals: 'chest',
  delts: 'shoulder', deltoids: 'shoulder', deltoid: 'shoulder', shoulders: 'shoulder',
  quads: 'quad', quadriceps: 'quad', thighs: 'quad', thigh: 'quad',
  hams: 'hamstring', hamstrings: 'hamstring',
  glutes: 'glute', butt: 'glute', booty: 'glute', bum: 'glute', buttocks: 'glute',
  calves: 'calf', calfs: 'calf',
  ab: 'abs', abdominals: 'abs', abdominal: 'abs', stomach: 'belly', tummy: 'belly',
  biceps: 'bicep', triceps: 'tricep', traps: 'trap', trapezius: 'trap', lats: 'lat', latissimus: 'lat',
  newbie: 'beginner', beginners: 'beginner', novice: 'beginner', starter: 'beginner',
  alternatives: 'alternative', substitute: 'alternative', replacement: 'alternative', swap: 'alternative', instead: 'alternative',
  safe: 'safe', safely: 'safe', safety: 'safe', dangerous: 'safe', risky: 'safe', risk: 'safe',
  specialist: 'doctor', physician: 'doctor', dr: 'doctor', doc: 'doctor',
  injured: 'injury', injuries: 'injury',
  fatloss: 'loss', slim: 'loss', slimming: 'loss',
  lifts: 'lift', lifting: 'lift', weights: 'weight', weightlifting: 'lift',
  yoghurt: 'curd', yogurt: 'curd', dahi: 'curd',
  eggs: 'egg', anda: 'egg',
  vitamins: 'vitamin', supplements: 'supplement', supplementation: 'supplement',
  workouts: 'workout', gyms: 'gym', stronger: 'strong', strength: 'strong', strengthen: 'strong', strengthening: 'strong',
  fitness: 'fit', healthy: 'health', unhealthy: 'health',
  tired: 'fatigue', exhausted: 'fatigue', fatigued: 'fatigue', tiredness: 'fatigue',
  recovery: 'recover', recovering: 'recover', rehab: 'recover', rehabilitation: 'recover',
  stretching: 'stretch', stretches: 'stretch', stretched: 'stretch',
  daily: 'day', everyday: 'day', daily: 'day',
  walking: 'walk', walks: 'walk', jogging: 'run', running: 'run', runs: 'run', jog: 'run',
}

const PHRASES = [
  [/\bpush[\s-]?ups?\b/g, 'pushup'], [/\bpull[\s-]?ups?\b/g, 'pullup'], [/\bchin[\s-]?ups?\b/g, 'chinup'], [/\bsit[\s-]?ups?\b/g, 'situp'],
  [/\bstep[\s-]?ups?\b/g, 'stepup'], [/\blat[\s-]?pull[\s-]?downs?\b/g, 'pulldown'], [/\bpull[\s-]?downs?\b/g, 'pulldown'], [/\bpush[\s-]?downs?\b/g, 'pushdown'],
  [/\bdead[\s-]?lifts?\b/g, 'deadlift'], [/\bwarm[\s-]?ups?\b/g, 'warmup'], [/\bcool[\s-]?downs?\b/g, 'cooldown'], [/\bwork[\s-]?outs?\b/g, 'workout'],
  [/\bpre[\s-]?workout\b/g, 'preworkout'], [/\bpost[\s-]?workout\b/g, 'postworkout'], [/\bsix[\s-]?pack\b/g, 'sixpack'], [/\b6[\s-]?pack\b/g, 'sixpack'],
  [/\bcross[\s-]?fit\b/g, 'crossfit'], [/\bbody[\s-]?weight\b/g, 'bodyweight'], [/\bkettle[\s-]?bells?\b/g, 'kettlebell'], [/\bdumb[\s-]?bells?\b/g, 'dumbbell'],
  [/\bbar[\s-]?bells?\b/g, 'barbell'], [/\bhigh[\s-]?protein\b/g, 'highprotein'], [/\bwhey[\s-]?protein\b/g, 'whey'], [/\bfat[\s-]?burners?\b/g, 'fatburner'],
  [/\bseven[\s-]?day\b/g, '7 day'], [/\bthree[\s-]?day\b/g, '3 day'], [/\bfour[\s-]?day\b/g, '4 day'], [/\bfive[\s-]?day\b/g, '5 day'],
  [/\bsix[\s-]?day\b/g, '6 day'], [/\btwo[\s-]?day\b/g, '2 day'], [/\bthree\b/g, '3'], [/\bfour\b/g, '4'], [/\bfive\b/g, '5'], [/\bseven\b/g, '7'],
  [/\bsquats\b/g, 'squat'], [/\bpush up\b/g, 'pushup'], [/\bit band\b/g, 'itband'], [/\bi t band\b/g, 'itband'], [/\bplan\b/g, 'plan'],
]

export function stem(w) {
  if (w.length <= 3 || /^\d+$/.test(w)) return w
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y'
  if (/(ches|shes|xes|zes)$/.test(w)) return w.slice(0, -2)
  if (w.endsWith('ing') && w.length > 5) { let b = w.slice(0, -3); if (/(.)\1$/.test(b)) b = b.slice(0, -1); return b }
  if (w.endsWith('ed') && w.length > 4) { let b = w.slice(0, -2); if (/(.)\1$/.test(b)) b = b.slice(0, -1); return b }
  if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1)
  return w
}

/** Normalised content tokens of a message. */
export function tokens(text) {
  let s = String(text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s/-]/g, ' ')
  s = s.replace(/[/]/g, ' ')
  for (const [re, to] of PHRASES) s = s.replace(re, to)
  s = s.replace(/-/g, ' ')
  const out = []
  for (const raw of s.split(/\s+/)) {
    if (!raw || STOP.has(raw)) continue
    const mapped = SYN[raw] || raw
    if (STOP.has(mapped)) continue
    out.push(stem(mapped))
  }
  return out
}

/* ── Index ─────────────────────────────────────────────────────────────── */
const { entries, entities } = buildKnowledge()
const byId = new Map(entries.map((e) => [e.id, e]))

const docs = entries.map((e) => {
  const variants = e.variants.map((v) => { const t = [...new Set(tokens(v))]; return { text: v, set: new Set(t), toks: t } }).filter((v) => v.toks.length)
  return { entry: e, variants, union: new Set(variants.flatMap((v) => v.toks)) }
})

const df = new Map()
for (const d of docs) for (const t of d.union) df.set(t, (df.get(t) || 0) + 1)
const N = docs.length
const idf = (t) => Math.log(1 + N / (1 + (df.get(t) || 0)))
const IDF_UNKNOWN = Math.log(1 + N) * 0.8
const weight = (t) => (df.has(t) ? idf(t) : IDF_UNKNOWN)

const inverted = new Map()
docs.forEach((d, i) => { for (const t of d.union) { if (!inverted.has(t)) inverted.set(t, []); inverted.get(t).push(i) } })
for (const d of docs) for (const v of d.variants) v.w = [...v.set].reduce((s, t) => s + idf(t), 0)

export const TIER = { HIGH: 'high', MEDIUM: 'medium', LOW: 'low' }
export const THRESHOLDS = { highDice: 0.70, highCoverage: 0.85, mediumDice: 0.42, maxHighTokens: 9 }

/**
 * @returns {{tier:string, entry:object|null, score:number, coverage:number, candidates:object[], queryTokens:string[]}}
 */
export function search(query) {
  const q = [...new Set(tokens(query))]
  const miss = { tier: TIER.LOW, entry: null, score: 0, coverage: 0, candidates: [], queryTokens: q }
  if (!q.length) return miss
  const qSet = new Set(q)
  const qw = q.reduce((s, t) => s + weight(t), 0)

  const cand = new Set()
  for (const t of q) { const l = inverted.get(t); if (l && l.length < N * 0.4) l.forEach((i) => cand.add(i)) }
  if (!cand.size) return miss

  const scored = []
  for (const i of cand) {
    const d = docs[i]
    let best = null
    for (const v of d.variants) {
      let inter = 0
      for (const t of v.set) if (qSet.has(t)) inter += idf(t)
      if (!inter) continue
      const dice = (2 * inter) / (qw + v.w)
      if (!best || dice > best.dice) best = { dice, cov: inter / qw, variant: v.text }
    }
    if (best) scored.push({ entry: d.entry, score: best.dice, coverage: best.cov, variant: best.variant })
  }
  if (!scored.length) return miss
  scored.sort((a, b) => b.score - a.score || b.coverage - a.coverage)
  const top = scored[0]

  let tier = TIER.LOW
  if (top.score >= THRESHOLDS.mediumDice || top.coverage >= 0.6) tier = TIER.MEDIUM
  if (top.score >= THRESHOLDS.highDice && top.coverage >= THRESHOLDS.highCoverage) tier = TIER.HIGH

  // Several different entities scoring almost the same means the question is ambiguous.
  const rival = scored.find((s) => s !== top && s.entry.entity && s.entry.entity !== top.entry.entity && top.score - s.score < 0.04)
  if (tier === TIER.HIGH && rival && top.entry.cat !== 'plan') tier = TIER.MEDIUM
  // Long, detailed questions usually need personalised reasoning.
  if (tier === TIER.HIGH && q.length > THRESHOLDS.maxHighTokens) tier = TIER.MEDIUM
  // Good-enough match for short questions in safe categories (never injuries or supplements).
  if (tier === TIER.MEDIUM && top.score >= 0.8 && top.coverage >= 0.65 && q.length <= 6 && !rival && !/^(injury|supplement)$/.test(top.entry.cat)) tier = TIER.HIGH

  // "X vs Y" style questions need a real comparison, not a single-topic answer.
  if (tier === TIER.HIGH && hasComparison(query) && top.entry.entity) tier = TIER.MEDIUM

  const result = { tier, entry: top.entry, score: top.score, coverage: top.coverage, candidates: scored.slice(0, 3), queryTokens: q }

  if (tier !== TIER.HIGH) {
    const st = resolveStructured(query)
    if (st && st.entry.id !== top.entry.id && !(top.entry.cat.startsWith('general') && top.score >= 0.6)) return { ...result, tier: TIER.HIGH, entry: st.entry, score: 0.9, coverage: 1, structured: true }
    if (st && st.entry.id === top.entry.id && (st.explicit || top.score >= 0.5)) return { ...result, tier: TIER.HIGH, structured: true }
  }
  return result
}

/* ── Entity detection (used by the guard for topic detection) ─────────── */
const aliasIndex = new Map() // first token -> [{ toks, kind, id }]
for (const ent of entities) {
  for (const a of ent.aliases) {
    const toks = tokens(a)
    if (!toks.length) continue
    if (!aliasIndex.has(toks[0])) aliasIndex.set(toks[0], [])
    aliasIndex.get(toks[0]).push({ toks, kind: ent.kind, id: ent.id })
  }
}

/** Entities mentioned in a message (longest alias wins, matches never overlap). */
export function entityHits(text) {
  const t = tokens(text)
  const hits = []
  for (let i = 0; i < t.length; i++) {
    const list = aliasIndex.get(t[i])
    if (!list) continue
    let best = null
    for (const a of list) {
      if (a.toks.every((x, j) => t[i + j] === x) && (!best || a.toks.length > best.toks.length)) best = a
    }
    if (best) {
      const order = ['injury', 'supplement', 'exercise', 'stretch', 'muscle', 'food']
      const seen = new Set()
      const alts = list
        .filter((a) => a.toks.length === best.toks.length && a.toks.every((x, j) => t[i + j] === x))
        .sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind))
        .filter((a) => !seen.has(a.id) && seen.add(a.id))
      hits.push({ ...alts[0], alts }); i += best.toks.length - 1
    }
  }
  return hits
}

/* ── Structured resolver: one clear entity + a clear intent word ───────────
 * Handles "is creatine safe for kidneys" or "can i eat banana before gym", where extra words
 * lower the similarity score even though the question is plainly about one thing.
 * Never used for comparisons or when two different things are mentioned. */
const INTENT_RULES = {
  exercise: [['mistakes', /\b(mistakes?|wrong|errors?|incorrect|bad form)\b/], ['alternatives', /\b(alternatives?|instead|substitutes?|replace\w*|without|at home|no equipment|home)\b/], ['progress', /\b(easier|harder|progress\w*|regress\w*|variations?|too hard|can'?t do|beginner|advanced)\b/], ['safety', /\b(safe|dangerous|risks?|risky|hurts?|pain\w*|injur\w*|avoid|bad for)\b/], ['setsreps', /\b(sets?|reps?|how many|how much|how often|frequency)\b/], ['muscles', /\b(muscles?|works?|worked|targets?|targeting)\b/], ['howto', /\b(how (to|do|can)|form|technique|steps?|teach|perform|correct\w*)\b/]],
  food: [['fatloss', /\b(weight loss|lose weight|fat loss|diet|dieting|fattening|cutting|slim\w*)\b/], ['muscle', /\b(muscle|bulk\w*|gain|build\w*)\b/], ['macros', /\b(calories?|kcal|protein|carbs?|fat content|macros?|nutrition|how much|how many)\b/], ['tip', /\b(healthy|benefits?|good for|how to eat|should i eat|can i eat|is it ok|okay)\b/]],
  supplement: [['safety', /\b(safe|side effects?|risks?|harm\w*|danger\w*|bad|kidneys?|liver|avoid)\b/], ['how', /\b(how (to|much)|dose|dosage|when to take|timing|per day)\b/], ['need', /\b(need|necessary|should i take|worth|alternative)\b/], ['what', /\b(what|benefits?|works?|does)\b/]],
  injury: [['doctor', /\b(doctor|specialist|serious|red flags?|see a|hospital|scan|mri|x-?ray)\b/], ['avoid', /\b(avoid|can i (workout|work out|train|lift|squat|run|exercise)|workout with|train with|gym with|still (squat|lift|train|run)|(safe|ok|okay) to (lift|train|workout|work out|exercise|squat|run)|lift with)\b/], ['now', /\b(what to do|what should i do|treat\w*|remed\w*|relieve|first aid|fix|cure)\b/], ['return', /\b(rehab\w*|recover\w*|exercises?|stretch\w*|heal\w*|how long|return)\b/], ['prevent', /\b(prevent\w*)\b/], ['what', /\b(what is|symptoms?|causes?|why)\b/]],
  muscle: [['stretch', /\b(stretch\w*|tight\w*)\b/], ['home', /\b(at home|home|no equipment|without equipment|bodyweight)\b/], ['freq', /\b(how often|frequency|sets|reps|how many|per week|volume)\b/], ['beginner', /\b(tips|grow\w*|lagging|improve|weak|beginner|bigger)\b/], ['best', /\b(best|exercises?|workouts?|build\w*|train\w*)\b/]],
  stretch: [['benefit', /\b(benefits?|why|target|what does)\b/], ['hold', /\b(how long|hold|when|how often|how many times)\b/], ['howto', /\b(how|steps?)\b/]],
}
const DEFAULT_INTENT = { exercise: 'howto', food: 'macros', supplement: 'what', injury: 'what', muscle: 'best', stretch: 'howto' }
const COMPARISON = /\b(vs|versus|or|better than|difference between|compare|compared to|instead of|which is better|which one|brands?|company|companies|price|cheapest|where to buy|buy)\b/i
const byEntityIntent = new Map(entries.filter((e) => e.entity).map((e) => [`${e.entity}:${e.intent}`, e]))

export function resolveStructured(text) {
  const lower = String(text).toLowerCase()
  if (COMPARISON.test(lower)) return null
  if (/\d/.test(lower.replace(/\b90\s*\/?\s*90\b/g, ''))) return null // numbers usually mean personal details
  const hits = entityHits(text)
  const mentions = new Set(hits.map((h) => h.alts.map((a) => a.id).sort().join('|')))
  if (mentions.size !== 1) return null
  const qTokens = tokens(text).length
  for (const cand of hits[0].alts) {
    const rules = INTENT_RULES[cand.kind] || []
    let intent = null
    for (const [name, re] of rules) if (re.test(lower)) { intent = name; break }
    if (intent === 'howto' && qTokens > 5) intent = null
    if (!intent) continue
    const entry = byEntityIntent.get(`${cand.id}:${intent}`)
    if (entry) return { entry, explicit: true }
  }
  // No explicit intent word: only accept a bare entity mention such as "pushups" or "sciatica".
  if (qTokens <= 3) {
    const cand = hits[0].alts[0]
    const entry = byEntityIntent.get(`${cand.id}:${DEFAULT_INTENT[cand.kind]}`)
    if (entry) return { entry, explicit: false }
  }
  return null
}

export const hasComparison = (text) => COMPARISON.test(String(text).toLowerCase())

/** Food entities with nutrition data, for the local meal calculator. */
export const foodEntities = entities.filter((e) => e.kind === 'food')

export const getEntry = (id) => byId.get(id)
export function knowledgeStats() {
  const byCat = {}
  entries.forEach((e) => { byCat[e.cat] = (byCat[e.cat] || 0) + 1 })
  return { total: entries.length, entities: entities.length, byCat, tokens: df.size }
}
