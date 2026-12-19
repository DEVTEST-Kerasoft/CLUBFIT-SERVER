/**
 * Portion handling for the "Scan Meal" feature.
 *
 * The vision model returns, per item, a natural unit (roti, katori, slice, g...), how many units it sees, grams per
 * unit, and nutrition per 100 g. Item macros are always  per100g x units x gramsPerUnit / 100.  That lets us:
 *   1. ask the member for a portion ONLY for items the AI genuinely could not size from the photo, and
 *   2. recalculate exactly from their answer, with no second AI call.
 */

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const r1 = (n) => Math.round(n * 10) / 10
const r2 = (n) => Math.round(n * 100) / 100

// Only ask about items worth asking about, and never more than this many at once.
export const MIN_ASK_KCAL = 60
export const MAX_QUESTIONS = 3
const HIGH_IMPACT_KCAL = 150

function quantityLabel(units, unitLabel, grams) {
  if (!(grams > 0)) return ''
  if (!unitLabel || unitLabel === 'g') return `${Math.round(grams)} g`
  return `${r2(units)} ${unitLabel} (~${Math.round(grams)} g)`
}

/** Cleans one item returned by the model and makes its macros consistent with per100g x grams. */
export function normaliseItem(it = {}) {
  const unitLabel = String(it.unitLabel || '').trim().toLowerCase().slice(0, 20)
  let units = num(it.units), gramsPerUnit = num(it.gramsPerUnit)
  if (units <= 0 || gramsPerUnit <= 0) { units = 0; gramsPerUnit = 0 } else { units = clamp(units, 0.1, 50); gramsPerUnit = clamp(gramsPerUnit, 1, 1500) }
  const grams = units * gramsPerUnit

  let per100g
  if (it.per100g && num(it.per100g.calories) > 0) {
    per100g = {
      calories: clamp(num(it.per100g.calories), 0, 900), protein: clamp(num(it.per100g.protein), 0, 100),
      carbs: clamp(num(it.per100g.carbs), 0, 100), fat: clamp(num(it.per100g.fat), 0, 100),
    }
  }

  let calories = num(it.calories), protein = num(it.protein), carbs = num(it.carbs), fat = num(it.fat)
  if (per100g && grams > 0) {
    const k = grams / 100
    calories = per100g.calories * k; protein = per100g.protein * k; carbs = per100g.carbs * k; fat = per100g.fat * k
  }

  return {
    name: String(it.name || 'Item').slice(0, 120),
    quantity: grams > 0 ? quantityLabel(units, unitLabel, grams) : (it.quantity ? String(it.quantity).slice(0, 60) : ''),
    calories: Math.max(0, Math.round(calories)), protein: Math.max(0, r1(protein)), carbs: Math.max(0, r1(carbs)), fat: Math.max(0, r1(fat)),
    unitLabel, ...(units > 0 ? { units, gramsPerUnit } : {}), ...(per100g ? { per100g } : {}),
    askPortion: false, portionReason: it.portionUncertain ? String(it.portionReason || '').slice(0, 120) : '',
    uncertain: Boolean(it.portionUncertain),
  }
}

/**
 * Decides whether the member should be asked about portions, and marks which items to ask about.
 * Rules: the item must be flagged uncertain by the AI, worth >= MIN_ASK_KCAL, and editable (we know its unit size).
 * We only interrupt when overall confidence is not "high", or when one uncertain item is large (>= 150 kcal).
 * @returns {boolean} true when at least one question will be shown
 */
export function flagPortionQuestions(items, confidence) {
  const cands = items
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => it.uncertain && it.calories >= MIN_ASK_KCAL && it.units > 0)
    .sort((a, b) => b.it.calories - a.it.calories)
    .slice(0, MAX_QUESTIONS)
  items.forEach((it) => { delete it.uncertain })
  const needed = cands.length > 0 && (confidence !== 'high' || cands.some((c) => c.it.calories >= HIGH_IMPACT_KCAL))
  if (needed) cands.forEach((c) => { c.it.askPortion = true })
  return needed
}

/**
 * Applies the member's answers. `portions`: [{ index, units? , grams? }].
 * @param {object[]} items plain item objects (updated in place only when every entry is valid)
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function applyPortions(items, portions) {
  if (!Array.isArray(portions) || portions.length === 0 || portions.length > 10) return { ok: false, message: 'Please enter at least one portion.' }
  // All-or-nothing: work on a copy and only write back if every entry is valid.
  const work = items.map((i) => structuredClone(i))
  const seen = new Set()
  for (const p of portions) {
    const idx = Number(p?.index)
    const it = Number.isInteger(idx) ? work[idx] : null
    if (!it || seen.has(idx)) return { ok: false, message: 'That item wasn\u2019t found in this scan.' }
    seen.add(idx)

    let grams
    if (p.grams != null && p.grams !== '') {
      grams = Number(p.grams)
      if (!(grams >= 5 && grams <= 3000)) return { ok: false, message: 'Please enter a weight between 5 g and 3000 g.' }
    } else if (p.units != null && p.units !== '') {
      const u = Number(p.units)
      if (!(u >= 0.25 && u <= 50)) return { ok: false, message: 'Please enter an amount between 0.25 and 50.' }
      if (!(it.gramsPerUnit > 0)) return { ok: false, message: 'Please enter this item in grams.' }
      grams = u * it.gramsPerUnit
    } else {
      return { ok: false, message: 'Please enter an amount.' }
    }

    const oldGrams = (it.units || 0) * (it.gramsPerUnit || 0)
    if (it.per100g?.calories > 0) {
      const k = grams / 100
      it.calories = Math.round(it.per100g.calories * k); it.protein = r1(it.per100g.protein * k); it.carbs = r1(it.per100g.carbs * k); it.fat = r1(it.per100g.fat * k)
    } else if (oldGrams > 0) {
      const k = grams / oldGrams
      it.calories = Math.round(it.calories * k); it.protein = r1(it.protein * k); it.carbs = r1(it.carbs * k); it.fat = r1(it.fat * k)
    } else {
      return { ok: false, message: 'This item can\u2019t be adjusted.' }
    }
    if (it.gramsPerUnit > 0) it.units = r2(grams / it.gramsPerUnit)
    it.quantity = quantityLabel(it.units, it.unitLabel, grams)
    it.askPortion = false
  }
  work.forEach((w, i) => Object.assign(items[i], w))
  return { ok: true }
}

export function totalsOf(items) {
  const s = (k) => items.reduce((a, i) => a + (Number(i[k]) || 0), 0)
  return { totalCalories: Math.round(s('calories')), totalProtein: Math.round(s('protein')), totalCarbs: Math.round(s('carbs')), totalFat: Math.round(s('fat')) }
}

/** After the member answers every question, the estimate is more trustworthy: nudge confidence up one level. */
export const bumpConfidence = (c) => (c === 'low' ? 'medium' : 'high')
