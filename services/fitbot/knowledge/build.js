import exLower from './ex.lower.js'
import exUpper from './ex.upper.js'
import exCore from './ex.core.js'
import foodsRaw from './foods.js'
import injuriesRaw from './injuries.js'
import stretchesRaw from './stretches.js'
import supplementsRaw from './supplements.js'
import musclesRaw from './muscles.js'
import generalTraining from './general.training.js'
import generalNutrition from './general.nutrition.js'
import generalLife from './general.life.js'
import generalExtra from './general.extra.js'
import { buildPlanEntries } from './plans.js'

/**
 * Expands the raw knowledge sources into searchable entries:
 *   { id, cat, entity, intent, title, variants[], answer, footer }
 * footer: 'injury' | 'health' | 'diet' | null  (appended by the chat layer, never stored in the answer)
 */

const rows = (raw, n) => raw.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.split('|').map((s) => s.trim())).filter((p) => p.length === n)
const list = (s) => s.split(';').map((x) => x.trim()).filter(Boolean)
const aliasesOf = (name, csv) => [...new Set([name.toLowerCase(), ...csv.split(',').map((s) => s.trim().toLowerCase())].filter(Boolean))]
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const bullets = (arr) => arr.map((x) => `- ${x}`).join('\n')
const numbered = (arr) => arr.map((x, i) => `${i + 1}. ${x}`).join('\n')
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)

function expand(templates, aliases, perAlias = 99, maxAliases = 3) {
  const out = []
  for (const a of aliases.slice(0, maxAliases)) for (const t of templates.slice(0, perAlias)) out.push(t.replace(/\{a\}/g, a))
  return out
}

/* ── Exercises: 7 intents each ─────────────────────────────────────────── */
const PRESCRIPTIONS = {
  'heavy-lower': (n) => `**Strength:** 3 to 5 sets of 3 to 6 reps, resting 2 to 4 minutes.\n**Muscle growth:** 3 to 4 sets of 6 to 10 reps, resting 90 seconds to 2 minutes.\n**Learning the movement:** 2 to 3 sets of 8 to 12 light reps.\nAdd weight in small jumps only when every rep is clean. Train ${n} about 1 to 2 times a week.`,
  'heavy-upper': (n) => `**Strength:** 3 to 5 sets of 3 to 6 reps, resting 2 to 3 minutes.\n**Muscle growth:** 3 to 4 sets of 6 to 12 reps, resting 90 seconds to 2 minutes.\n**Beginners:** 3 sets of 8 to 12 with a light load.\nAdd weight gradually and keep 1 to 2 reps in reserve. Do ${n} about 2 times a week.`,
  compound: (n) => `**Muscle growth:** 3 sets of 8 to 12 reps, resting 60 to 120 seconds.\n**Strength:** 3 to 4 sets of 5 to 8 reps with heavier weight.\n**Beginners:** 2 to 3 sets of 10 to 12 controlled reps.\nTrain ${n} about 2 times a week and progress by adding reps first, then weight.`,
  isolation: (n) => `**Muscle growth:** 2 to 4 sets of 10 to 15 reps, resting 45 to 90 seconds.\n**Beginners:** 2 sets of 12 to 15 light reps.\nUse a controlled tempo and stop 1 to 2 reps short of failure. Do ${n} 2 to 3 times a week.`,
  bodyweight: (n) => `**Beginners:** 2 to 3 sets of 5 to 10 clean reps.\n**Intermediate:** 3 to 4 sets of 10 to 20 reps.\n**Advanced:** slow tempo, pauses or added load.\nRest 45 to 90 seconds and stop when form breaks. Train ${n} 2 to 4 times a week.`,
  hold: (n) => `**Beginners:** 3 holds of 15 to 30 seconds.\n**Intermediate:** 3 holds of 30 to 60 seconds.\nRest 30 to 60 seconds between holds. Stop when your form breaks rather than chasing long holds. Do ${n} 3 to 5 times a week.`,
  core: (n) => `**Beginners:** 2 to 3 sets of 8 to 12 slow reps.\n**Intermediate:** 3 sets of 12 to 20 reps.\nRest 30 to 60 seconds, and keep your lower back stable. Do ${n} 2 to 3 times a week.`,
  'cardio-steady': (n) => `**Beginners:** 15 to 20 minutes at an easy, conversational pace, 3 days a week.\n**Intermediate:** 30 to 45 minutes, 3 to 5 days a week.\nIncrease total time by about 10 percent per week. Warm up for 5 minutes and cool down afterwards.`,
  'cardio-hiit': (n) => `**Beginners:** 20 seconds of work and 40 seconds of rest for 5 to 8 rounds.\n**Intermediate:** 30 seconds work and 30 seconds rest for 8 to 10 rounds.\nUse ${n} in a circuit 2 to 3 times a week with at least a day between hard sessions.`,
  power: (n) => `**Power work:** 3 to 5 sets of 3 to 6 explosive reps with full recovery (60 to 120 seconds).\nStop each set when speed drops. Do ${n} early in the workout, after warming up, 1 to 2 times a week.`,
  carry: (n) => `3 to 4 carries of 20 to 40 metres, resting 60 to 90 seconds.\nStart moderate and build the weight gradually. Do ${n} 1 to 2 times a week.`,
  mobility: (n) => `Do 1 to 2 sets of 8 to 10 slow reps or hold for 20 to 30 seconds per side. Use ${n} as part of your warm-up or on rest days, daily if you like, never forcing the range.`,
}

const EXERCISE_INTENTS = {
  howto: ['how to do {a}', '{a} form', 'how to perform {a} correctly', 'proper {a} technique', 'teach me {a}'],
  mistakes: ['common {a} mistakes', '{a} mistakes to avoid', 'what am i doing wrong in {a}', '{a} form errors', '{a} feels wrong'],
  muscles: ['what muscles does {a} work', '{a} muscles worked', 'which muscles does {a} target', '{a} target muscles'],
  alternatives: ['{a} alternative', 'alternatives to {a}', 'substitute for {a}', '{a} replacement', '{a} at home', '{a} without equipment'],
  progress: ['make {a} easier', '{a} too hard', '{a} variations', '{a} progression', '{a} regression', 'beginner {a}'],
  setsreps: ['how many sets and reps of {a}', '{a} sets reps', '{a} reps for muscle growth', 'how many {a} should i do'],
  safety: ['is {a} safe', '{a} injury risk', '{a} hurts', '{a} pain', 'who should avoid {a}'],
}

function buildExercises(entries, entities) {
  for (const f of [exLower, exUpper, exCore]) {
    for (const [name, al, group, type, muscles, equip, steps, mistakes, alts, prog, caution] of rows(f, 11)) {
      const aliases = aliasesOf(name, al)
      const id = `ex-${slug(name)}`
      entities.push({ id, kind: 'exercise', name, aliases })
      const make = (intent, title, answer) => entries.push({
        id: `${id}:${intent}`, cat: 'exercise', entity: id, intent, title: `${name}: ${title}`,
        variants: expand(EXERCISE_INTENTS[intent], aliases, 99, 3), answer: `**${name}: ${title}**\n${answer}`, footer: null,
      })
      const [easier, harder] = prog.replace(/^easier:\s*/i, '').split(/;\s*harder:\s*/i)
      make('howto', 'how to do it', `${equip === 'none' || equip === 'mat' ? 'No equipment needed.' : `You'll need: ${equip}.`}\n${numbered(list(steps))}`)
      make('mistakes', 'common mistakes', `${bullets(list(mistakes))}\nFilming a set from the side is a great way to spot these.`)
      make('muscles', 'muscles worked', `${name} mainly trains your ${muscles}.\nEquipment: ${equip}.`)
      make('alternatives', 'alternatives', `If you can't do ${name.toLowerCase()}, try:\n${bullets(list(alts))}`)
      make('progress', 'make it easier or harder', `**Easier:** ${easier}\n**Harder:** ${harder || 'add load, slow the tempo or pause at the hardest point'}`)
      make('setsreps', 'sets and reps', (PRESCRIPTIONS[type] || PRESCRIPTIONS.compound)(name))
      make('safety', 'safety tips', `${caution}\nWarm up first, use a weight you can control, and stop if you feel sharp or joint pain.`)
    }
  }
}

/* ── Foods: 4 intents each ─────────────────────────────────────────────── */
const FOOD_INTENTS = {
  macros: ['calories in {a}', '{a} calories', 'how many calories in {a}', '{a} protein content', '{a} macros', 'how much protein in {a}'],
  fatloss: ['is {a} good for weight loss', '{a} for fat loss', 'can i eat {a} while dieting', 'is {a} fattening', '{a} on a diet'],
  muscle: ['is {a} good for muscle gain', '{a} for bulking', '{a} for muscle building', 'is {a} a good protein source', '{a} for gym'],
  tip: ['is {a} healthy', 'how to eat {a}', '{a} benefits', 'best way to include {a} in diet', 'should i eat {a}'],
}

function buildFoods(entries, entities) {
  for (const [name, al, serving, kcal, p, c, f, tip] of rows(foodsRaw, 8)) {
    const aliases = aliasesOf(name, al)
    const id = `food-${slug(name)}`
    const K = Number(kcal), P = Number(p), C = Number(c), F = Number(f)
    entities.push({ id, kind: 'food', name, aliases, nutrition: { serving, kcal: Number(kcal), protein: Number(p), carbs: Number(c), fat: Number(f) } })
    const stats = `${serving}: about **${K} kcal**, protein ${P} g, carbs ${C} g, fat ${F} g.`
    const make = (intent, title, answer) => entries.push({
      id: `${id}:${intent}`, cat: 'food', entity: id, intent, title: `${name}: ${title}`,
      variants: expand(FOOD_INTENTS[intent], aliases, 99, 3), answer: `**${name}: ${title}**\n${answer}`, footer: 'diet',
    })
    let fl
    if (K <= 60) fl = 'Very low in calories, so it is easy to include freely.'
    else if (P >= 10 && K <= 250) fl = 'A good fit: decent protein for the calories, which helps you stay full.'
    else if (K <= 150) fl = 'Fits easily as a lighter item.'
    else if (F >= 15 || K >= 300) fl = 'Calorie-dense. Fine in measured portions, but account for it in the rest of your day.'
    else fl = 'Fits in controlled portions.'
    let mg
    if (P >= 10) mg = `A useful protein source (about ${P} g per serving).`
    else if (C >= 25 && P < 8) mg = 'Mainly a carbohydrate source, which is good for fuelling training. Pair it with a protein food.'
    else if (F >= 12) mg = 'Calorie-dense, which helps if you struggle to eat enough, but it adds little protein.'
    else mg = 'It contributes only a little protein, so combine it with a proper protein source.'
    make('macros', 'calories and macros', `${stats}\nValues are approximate and vary with recipe and portion.`)
    make('fatloss', 'for fat loss', `${fl}\n${stats}\n${tip}`)
    make('muscle', 'for muscle gain', `${mg}\n${stats}\n${tip}`)
    make('tip', 'how to fit it into your diet', `${tip}\n${stats}`)
  }
}

/* ── Injuries / health: 6 intents each ─────────────────────────────────── */
const INJURY_INTENTS = {
  what: ['what is {a}', '{a} symptoms', 'what causes {a}', '{a}'],
  now: ['what to do for {a}', '{a} treatment', 'how to treat {a}', '{a} first aid', '{a} home remedy', 'how to relieve {a}'],
  avoid: ['what to avoid with {a}', '{a} exercises to avoid', 'can i workout with {a}', '{a} workout modifications', 'can i train with {a}', 'gym with {a}'],
  return: ['{a} rehab', 'exercises for {a}', 'how to recover from {a}', 'return to gym after {a}', '{a} recovery', 'when can i train after {a}'],
  doctor: ['when to see a doctor for {a}', 'which doctor for {a}', '{a} specialist', 'is {a} serious', '{a} red flags', 'do i need a doctor for {a}'],
  prevent: ['how to prevent {a}', 'avoid {a}', '{a} prevention', 'stop {a} from happening'],
}

const HEALTH_NAMES = /diabetes|blood pressure|asthma|pregnan|dizz|heat exhaustion|rhabdo/i

function buildInjuries(entries, entities) {
  for (const [name, al, who, what, now, avoid, ret, red, prevent] of rows(injuriesRaw, 9)) {
    const aliases = aliasesOf(name, al)
    const id = `inj-${slug(name)}`
    entities.push({ id, kind: 'injury', name, aliases })
    const footer = HEALTH_NAMES.test(name) ? 'health' : 'injury'
    const make = (intent, title, answer) => entries.push({
      id: `${id}:${intent}`, cat: 'injury', entity: id, intent, title: `${name}: ${title}`,
      variants: expand(INJURY_INTENTS[intent], aliases, 99, 8), answer: `**${name}: ${title}**\n${answer}`, footer, context: `${name} ${al} ${who}`,
    })
    make('what', 'what it is', what)
    make('now', 'what to do now', bullets(list(now)))
    make('avoid', 'what to avoid or modify', bullets(list(avoid)))
    make('return', 'recovery and return to training', bullets(list(ret)))
    make('doctor', 'when to see a doctor', `**See a doctor promptly if you notice:**\n${bullets(list(red))}\n**Who to see:** ${who}.`)
    make('prevent', 'prevention', bullets(list(prevent)))
  }
}

/* ── Stretches: 3 intents ──────────────────────────────────────────────── */
function buildStretches(entries, entities) {
  for (const [name, al, target, steps, hold, benefit] of rows(stretchesRaw, 6)) {
    const aliases = aliasesOf(name, al)
    const id = `st-${slug(name)}`
    entities.push({ id, kind: 'stretch', name, aliases })
    const make = (intent, title, templates, answer) => entries.push({
      id: `${id}:${intent}`, cat: 'stretch', entity: id, intent, title: `${name}: ${title}`,
      variants: expand(templates, aliases, 99, 3), answer: `**${name}: ${title}**\n${answer}`, footer: null,
    })
    make('howto', 'how to do it', ['how to do {a}', '{a}', '{a} steps', 'how to stretch with {a}'], `Target: ${target}.\n${numbered(list(steps))}\n${hold}`)
    make('benefit', 'benefits', ['{a} benefits', 'what does {a} stretch', 'why do {a}', '{a} target muscles'], `${benefit}\nTarget: ${target}.`)
    make('hold', 'hold time and timing', ['how long to hold {a}', '{a} hold time', 'when to do {a}', 'how many times {a}'], `${hold}\nStretch only to a mild, comfortable pull, never sharp pain.`)
  }
}

/* ── Supplements: 4 intents ────────────────────────────────────────────── */
function buildSupplements(entries, entities) {
  for (const [name, al, what, works, how, safety, need] of rows(supplementsRaw, 7)) {
    const aliases = aliasesOf(name, al)
    const id = `sup-${slug(name)}`
    entities.push({ id, kind: 'supplement', name, aliases })
    const make = (intent, title, templates, answer) => entries.push({
      id: `${id}:${intent}`, cat: 'supplement', entity: id, intent, title: `${name}: ${title}`,
      variants: expand(templates, aliases, 99, 3), answer: `**${name}: ${title}**\n${answer}`, footer: 'diet',
    })
    make('what', 'what it is and whether it works', ['what is {a}', '{a} benefits', 'does {a} work', 'is {a} worth it', '{a} explained'], `${what}\n${works}`)
    make('how', 'how it is commonly used', ['how to take {a}', '{a} dosage', 'how much {a} per day', 'when to take {a}', '{a} timing'], `${how}\nAlways follow the product label and ask a doctor or dietitian first if you have a health condition or take medicines.`)
    make('safety', 'safety', ['is {a} safe', '{a} side effects', '{a} risks', 'who should avoid {a}', 'can i take {a}'], safety)
    make('need', 'do you need it', ['do i need {a}', 'should i take {a}', '{a} necessary', 'natural alternative to {a}'], need)
  }
}

/* ── Muscle groups: 5 intents ──────────────────────────────────────────── */
function buildMuscles(entries, entities) {
  for (const [name, al, best, freq, home, beginner, stretch] of rows(musclesRaw, 7)) {
    const aliases = aliasesOf(name, al)
    const id = `mg-${slug(name)}`
    entities.push({ id, kind: 'muscle', name, aliases })
    const make = (intent, title, templates, answer) => entries.push({
      id: `${id}:${intent}`, cat: 'muscle', entity: id, intent, title: `${name}: ${title}`,
      variants: expand(templates, aliases, 99, 4), answer: `**${name}: ${title}**\n${answer}`, footer: null,
    })
    make('best', 'best exercises', ['best exercises for {a}', '{a} workout', 'how to build {a}', 'exercises to grow {a}', '{a} exercises'], `Top choices:\n${bullets(best.split(/,\s*/).map((s) => cap(s.replace(/^and /, ''))))}`)
    make('freq', 'how often, how many sets and reps', ['how often to train {a}', '{a} sets per week', 'how many sets for {a}', '{a} training frequency', 'how many reps for {a}'], `${freq}\nUse about 6 to 15 reps per set, stopping 1 to 3 reps before failure.`)
    make('home', 'home workout without equipment', ['{a} workout at home', '{a} exercises without equipment', 'bodyweight {a} workout', '{a} home exercises'], home)
    make('beginner', 'tips to grow it', ['{a} tips for beginners', 'how to grow {a} faster', '{a} not growing', 'why are my {a} lagging', 'improve {a}'], beginner)
    make('stretch', 'stretches', ['{a} stretches', 'how to stretch {a}', '{a} tightness', 'relieve tight {a}'], `Try: ${stretch}. Hold each for 20 to 30 seconds after training, easing in gently.`)
  }
}

/* ── Hand-written Q&A ──────────────────────────────────────────────────── */
function parseGeneral(raw, entries) {
  let cat = 'general'
  const blocks = raw.split(/\n(?=Q:|## )/)
  let n = entries.filter((e) => e.cat.startsWith('general')).length
  for (const b of blocks) {
    const t = b.trim()
    if (!t) continue
    if (t.startsWith('## ')) { cat = t.slice(3).split('\n')[0].trim(); continue }
    if (!t.startsWith('Q:')) continue
    const qi = t.indexOf('\nA:')
    if (qi < 0) continue
    const qs = t.slice(2, qi).split('~').map((s) => s.trim()).filter(Boolean)
    const answer = t.slice(qi + 3).trim().replace(/;;\n/g, '\n').replace(/;;/g, '\n')
    const footer = cat === 'nutrition' ? 'diet' : cat === 'health' ? 'health' : null
    entries.push({
      id: `gen-${cat}-${String(++n).padStart(4, '0')}`, cat: `general-${cat}`, entity: null, intent: 'qa',
      title: qs[0], variants: qs, answer, footer, context: qs.join(' '),
    })
  }
}

export function buildKnowledge() {
  const entries = []
  const entities = []
  buildExercises(entries, entities)
  buildFoods(entries, entities)
  buildInjuries(entries, entities)
  buildStretches(entries, entities)
  buildSupplements(entries, entities)
  buildMuscles(entries, entities)
  entries.push(...buildPlanEntries())
  for (const g of [generalTraining, generalNutrition, generalLife, generalExtra]) parseGeneral(g, entries)
  return { entries, entities }
}
