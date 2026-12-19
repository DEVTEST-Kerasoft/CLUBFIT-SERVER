import { foodEntities } from './matcher.js'

/**
 * Local calculators: BMI, calories (Mifflin-St Jeor), protein target, 1RM estimate, heart-rate zones.
 * They only answer when the message contains the numbers they need; otherwise they return null and the
 * knowledge base explains what to send. No LLM involved.
 */

const num = (s) => Number(String(s).replace(',', '.'))
const round = (n, step = 1) => Math.round(n / step) * step
const fmt = (n) => Math.round(n).toLocaleString('en-IN')

export function extractStats(text) {
  let t = ` ${String(text).toLowerCase()} `
  const stats = {}

  let m = t.match(/(\d{2,3}(?:[.,]\d+)?)\s*(?:kg|kgs|kilo|kilos|kilograms?)\b/)
  if (m) { stats.weightKg = num(m[1]); t = t.replace(m[0], ' ') }
  else if ((m = t.match(/(\d{2,3}(?:[.,]\d+)?)\s*(?:lb|lbs|pounds?)\b/))) { stats.weightKg = num(m[1]) * 0.45359237; t = t.replace(m[0], ' ') }

  if ((m = t.match(/(\d{3}(?:[.,]\d+)?)\s*cm\b/))) { stats.heightCm = num(m[1]); t = t.replace(m[0], ' ') }
  else if ((m = t.match(/\b(\d)\s*(?:ft|feet|foot|')\s*(\d{1,2})?\s*(?:in\b|inch\w*|"|'')?/))) {
    stats.heightCm = (Number(m[1]) * 12 + Number(m[2] || 0)) * 2.54; t = t.replace(m[0], ' ')
  }

  if ((m = t.match(/\b(\d{2})\s*(?:years?|yrs?|yo|y\/o|year[- ]old)\b/)) || (m = t.match(/\bage\s*(?:is|:|=)?\s*(\d{2})\b/)) || (m = t.match(/\bi(?:'?m| am)\s*(\d{2})\b/))) stats.age = Number(m[1])

  if (/\b(female|woman|girl|lady)\b/.test(t)) stats.sex = 'female'
  else if (/\b(male|man|boy|guy)\b/.test(t)) stats.sex = 'male'

  if (/\b(sedentary|desk job|little or no exercise|no exercise)\b/.test(t)) stats.activity = { f: 1.2, label: 'sedentary' }
  else if (/\b(very active|6[- ]?7 (days|times)|6 days|7 days|every day|daily workouts?|athlete|twice a day)\b/.test(t)) stats.activity = { f: 1.725, label: 'very active' }
  else if (/\b(moderate(ly)? active|moderate|3[- ]?5 (days|times)|4 days|5 days|four days|five days)\b/.test(t)) stats.activity = { f: 1.55, label: 'moderately active' }
  else if (/\b(light(ly)? active|1[- ]?3 (days|times)|2 days|3 days|two days|three days)\b/.test(t)) stats.activity = { f: 1.375, label: 'lightly active' }

  stats.goal = /\b(lose|loss|cut|cutting|fat|slim|reduce)\b/.test(t) ? 'loss' : /\b(gain|bulk|bulking|build|muscle)\b/.test(t) ? 'gain' : null
  return stats
}

export function bmi(s) {
  if (!s.weightKg || !s.heightCm) return null
  const h = s.heightCm / 100
  const v = s.weightKg / (h * h)
  const who = v < 18.5 ? 'underweight' : v < 25 ? 'in the normal range' : v < 30 ? 'in the overweight range' : 'in the obese range'
  const asia = v < 18.5 ? 'underweight' : v < 23 ? 'normal' : v < 25 ? 'overweight' : 'obese'
  return `**Your BMI is about ${v.toFixed(1)}**, which is ${who} on the WHO scale. Cut-offs commonly used for Asian populations are lower (overweight from 23, obese from 25), which would put you in the ${asia} range.\nBMI doesn't separate muscle from fat, so also look at your waist size, strength and how you feel. A doctor can interpret it properly for you.`
}

export function calories(s) {
  if (!s.weightKg || !s.heightCm || !s.age || !s.sex) return null
  const bmr = 10 * s.weightKg + 6.25 * s.heightCm - 5 * s.age + (s.sex === 'male' ? 5 : -161)
  const act = s.activity || { f: 1.375, label: 'lightly active' }
  const tdee = bmr * act.f
  const floor = s.sex === 'male' ? 1500 : 1200
  const lossLo = Math.max(floor, tdee - 500), lossHi = Math.max(floor, tdee - 300)
  const protLo = Math.round(s.weightKg * 1.6), protHi = Math.round(s.weightKg * 2.2)
  const lines = [
    `**Estimated daily calories** (Mifflin-St Jeor, assuming ${act.label}${s.activity ? '' : ', since you didn\'t say'}):`,
    `- Maintenance: about **${fmt(round(tdee, 10))} kcal**`,
    `- Fat loss: about ${fmt(round(lossLo, 10))} to ${fmt(round(lossHi, 10))} kcal (a gentle deficit of roughly 300 to 500)`,
    `- Muscle gain: about ${fmt(round(tdee + 250, 10))} to ${fmt(round(tdee + 400, 10))} kcal`,
    `- Protein for training: about ${protLo} to ${protHi} g per day (1.6 to 2.2 g per kg)`,
  ]
  if (lossLo === floor) lines.push(`I've kept the fat-loss range above ${fmt(floor)} kcal, since going lower needs medical supervision.`)
  lines.push('These are estimates and real needs vary by 10 to 15 percent, so adjust based on your weekly weight trend.')
  return lines.join('\n')
}

export function protein(s) {
  if (!s.weightKg) return null
  const lo = Math.round(s.weightKg * 1.6), hi = Math.round(s.weightKg * 2.2)
  return `**Protein target for ${Math.round(s.weightKg)} kg:** about **${lo} to ${hi} g per day** if you lift weights (1.6 to 2.2 g per kg), split over 3 to 5 meals. General health needs are lower, around ${Math.round(s.weightKg * 0.8)} g (0.8 g per kg).\nIf you have kidney disease or another medical condition, check with your doctor first.`
}

export function oneRepMax(text) {
  const t = String(text).toLowerCase()
  const m = t.match(/(\d{2,3}(?:[.,]\d+)?)\s*(?:kg|kgs)?\s*(?:x|×|for|by)\s*(\d{1,2})\s*(?:reps?)?/) || t.match(/(\d{1,2})\s*reps?\s*(?:at|with|of|@)\s*(\d{2,3}(?:[.,]\d+)?)\s*(?:kg|kgs)?/)
  if (!m) return null
  let w, r
  if (/reps?\s*(at|with|of|@)/.test(m[0])) { r = Number(m[1]); w = num(m[2]) } else { w = num(m[1]); r = Number(m[2]) }
  if (!(w >= 5 && w <= 500) || !(r >= 1 && r <= 12)) return null
  const e1 = r === 1 ? w : w * (1 + r / 30)
  return `**Estimated 1RM: about ${Math.round(e1)} kg** (Epley formula from ${w} kg x ${r}).\nUseful working weights:\n- ~85%: ${round(e1 * 0.85, 2.5)} kg for about 5 reps\n- ~75%: ${round(e1 * 0.75, 2.5)} kg for about 10 reps\n- ~65%: ${round(e1 * 0.65, 2.5)} kg for about 15 reps\nEstimates get less accurate above 10 reps. You don't need to test a true max, and if you do, use a spotter or safety pins.`
}

export function hrZones(s) {
  if (!s.age) return null
  const max = 220 - s.age
  const z = (a, b) => `${Math.round(max * a)} to ${Math.round(max * b)} bpm`
  return `**Estimated max heart rate: about ${max} bpm** (220 minus age; individual values can differ by 10 or more).\n- Zone 1 (easy, 50 to 60%): ${z(0.5, 0.6)}\n- Zone 2 (steady, 60 to 70%): ${z(0.6, 0.7)}\n- Zone 3 (moderate, 70 to 80%): ${z(0.7, 0.8)}\n- Zone 4 (hard, 80 to 90%): ${z(0.8, 0.9)}\n- Zone 5 (max effort, 90 to 100%): ${z(0.9, 1)}\nMost cardio should sit in zones 2 to 3. If you have a heart condition or take medication that affects heart rate, ask your doctor for your own limits.`
}

const WORD_QTY = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, half: 0.5 }
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const servingAmount = (serving, unit) => { const m = serving.match(unit === 'ml' ? /(\d+(?:\.\d+)?)\s*ml/ : /(\d+(?:\.\d+)?)\s*g\b/); return m ? Number(m[1]) : null }

/** "calories in 2 rotis and a katori of dal" -> itemised estimate from the food table. */
export function foodCalc(text) {
  const t = String(text).toLowerCase()
  if (!/\b(calories?|kcal|protein|macros?|carbs?|nutrition)\b/.test(t)) return null
  const found = []
  for (const f of foodEntities) for (const a of f.aliases) {
    for (const m of t.matchAll(new RegExp(`\\b${esc(a)}(?:s|es)?\\b`, 'g'))) found.push({ f, start: m.index, end: m.index + m[0].length, len: a.length })
  }
  found.sort((x, y) => y.len - x.len || x.start - y.start)
  const chosen = []
  for (const m of found) if (!chosen.some((c) => m.start < c.end && m.end > c.start) && !chosen.some((c) => c.f.id === m.f.id)) chosen.push(m)
  chosen.sort((a, b) => a.start - b.start)
  if (!chosen.length) return null

  const rows = []
  let explicit = false
  for (const m of chosen) {
    const before = t.slice(Math.max(0, m.start - 32), m.start)
    const q = before.match(/(\d+(?:\.\d+)?|\d+\/\d+|a|an|one|two|three|four|five|half)\s*(kgs?|g|gm|gms|grams?|ml)?\s*(?:(?:katoris?|bowls?|cups?|plates?|glass(?:es)?|pieces?|pcs|slices?|scoops?|servings?|tbsp|tsp)\s*)?(?:of\s+)?$/)
    let factor = 1, label = '1'
    if (q) {
      let n = WORD_QTY[q[1]] ?? (q[1].includes('/') ? q[1].split('/').reduce((a, b) => a / b) : Number(q[1]))
      const unit = q[2]
      if (unit && /^(g|gm|gms|gram|grams|kg|kgs)$/.test(unit)) {
        const grams = /^kg/.test(unit) ? n * 1000 : n
        const base = servingAmount(m.f.nutrition.serving, 'g')
        if (base) { factor = grams / base; label = `${Math.round(grams)} g` ; explicit = true }
      } else if (n > 0 && n <= 20) { factor = n; label = String(n); explicit = true }
    }
    const n = m.f.nutrition
    rows.push({ name: m.f.name, serving: n.serving, label, factor, kcal: n.kcal * factor, p: n.protein * factor, c: n.carbs * factor, f: n.fat * factor })
  }
  if (rows.length === 1 && !explicit) return null // a single food with no quantity is answered by the knowledge base
  const tot = rows.reduce((a, r) => ({ kcal: a.kcal + r.kcal, p: a.p + r.p, c: a.c + r.c, f: a.f + r.f }), { kcal: 0, p: 0, c: 0, f: 0 })
  const r1 = (x) => Math.round(x * 10) / 10
  const lines = rows.map((r) => `- ${r.label} x ${r.name} (${r.serving}): about ${Math.round(r.kcal)} kcal, protein ${r1(r.p)} g, carbs ${r1(r.c)} g, fat ${r1(r.f)} g`)
  if (rows.length > 1) lines.push(`**Total: about ${Math.round(tot.kcal)} kcal**, protein ${r1(tot.p)} g, carbs ${r1(tot.c)} g, fat ${r1(tot.f)} g`)
  return `**Estimated nutrition**\n${lines.join('\n')}\nPortion sizes and recipes vary a lot, so treat this as a rough guide.`
}

/**
 * Each calculator answers only when it has the numbers it needs; otherwise it falls through to the next one,
 * and finally to the knowledge base (which explains what to send).
 * @returns {{reply:string, footer:'diet'|'health'|null}|null}
 */
export function tryCalculators(text) {
  const t = String(text).toLowerCase()
  const s = extractStats(text)
  const tries = [
    [/\b(bmi|body mass index)\b/, () => bmi(s), 'health'],
    [/\b(1 ?rm|one rep max|1 rep max|max lift|max out)\b/, () => oneRepMax(text), null],
    [/\b(max(imum)? heart rate|heart rate zones?|hr zones?|target heart rate)\b/, () => hrZones(s), 'health'],
    [/\b(tdee|bmr|maintenance calories|how many calories|calorie (target|intake|needs?|deficit)|calories (should|do) i|calories to (lose|gain|maintain))\b/, () => calories(s), 'diet'],
    [/\bprotein\b.*\b(how much|need|intake|target|requirement|per day|daily|should i)\b|\b(how much|need|intake|target|requirement|per day|daily|should i)\b.*\bprotein\b/, () => protein(s), 'diet'],
    [/./, () => foodCalc(text), 'diet'],
  ]
  for (const [re, fn, footer] of tries) {
    if (!re.test(t)) continue
    const reply = fn()
    if (reply) return { reply, footer }
  }
  return null
}
