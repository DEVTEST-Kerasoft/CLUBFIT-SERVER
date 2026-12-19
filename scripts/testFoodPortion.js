/** Tests for the scan-meal portion logic (no DB, no AI).  node scripts/testFoodPortion.js */
import assert from 'node:assert/strict'
import { normaliseItem, flagPortionQuestions, applyPortions, totalsOf, bumpConfidence } from '../services/foodPortion.service.js'

const dal = { name: 'Dal', unitLabel: 'katori', units: 1, gramsPerUnit: 150, per100g: { calories: 87, protein: 4.7, carbs: 12, fat: 2 }, calories: 999, protein: 1, carbs: 1, fat: 1, portionUncertain: true, portionReason: 'dal is in a deep bowl' }
const roti = { name: 'Roti', unitLabel: 'roti', units: 2, gramsPerUnit: 40, per100g: { calories: 300, protein: 9, carbs: 55, fat: 6 }, portionUncertain: false }
const chutney = { name: 'Chutney', unitLabel: 'tbsp', units: 1, gramsPerUnit: 15, per100g: { calories: 90, protein: 1, carbs: 8, fat: 6 }, portionUncertain: true }

let t = 0; const test = (n, fn) => { fn(); t++; console.log('ok  ', n) }

test('macros are recomputed from per100g x grams (model arithmetic is overridden)', () => {
  const d = normaliseItem(dal)
  assert.equal(d.calories, 131); assert.equal(d.quantity, '1 katori (~150 g)')
})
test('countable, clearly visible items are not flagged', () => {
  const items = [normaliseItem(roti)]
  assert.equal(flagPortionQuestions(items, 'medium'), false); assert.equal(items[0].askPortion, false)
})
test('uncertain item is flagged when confidence is not high', () => {
  const items = [normaliseItem(dal), normaliseItem(roti)]
  assert.equal(flagPortionQuestions(items, 'medium'), true)
  assert.equal(items[0].askPortion, true); assert.equal(items[1].askPortion, false)
})
test('small uncertain items (chutney, < 60 kcal) never trigger a question', () => {
  const items = [normaliseItem(chutney)]
  assert.equal(items[0].calories, 14)
  assert.equal(flagPortionQuestions(items, 'low'), false)
})
test('with high confidence, only a large uncertain item (>= 150 kcal) interrupts', () => {
  const small = [normaliseItem({ ...dal, units: 0.7 })] // ~91 kcal
  assert.equal(flagPortionQuestions(small, 'high'), false)
  const big = [normaliseItem({ ...dal, units: 2 })]     // ~261 kcal
  assert.equal(flagPortionQuestions(big, 'high'), true)
})
test('at most 3 questions, largest items first', () => {
  const mk = (n, u) => normaliseItem({ ...dal, name: n, units: u })
  const items = [mk('a', 1), mk('b', 4), mk('c', 3), mk('d', 2), mk('e', 5)]
  flagPortionQuestions(items, 'low')
  assert.deepEqual(items.filter((i) => i.askPortion).map((i) => i.name).sort(), ['b', 'c', 'e'])
})
test('items with no unit size cannot be asked about', () => {
  const items = [normaliseItem({ name: 'Mystery', calories: 300, protein: 10, carbs: 30, fat: 10, portionUncertain: true })]
  assert.equal(flagPortionQuestions(items, 'low'), false)
})
test('member answer in units recalculates exactly', () => {
  const items = [normaliseItem(dal), normaliseItem(roti)]; flagPortionQuestions(items, 'medium')
  const r = applyPortions(items, [{ index: 0, units: 2 }])
  assert.equal(r.ok, true); assert.equal(items[0].calories, 261); assert.equal(items[0].quantity, '2 katori (~300 g)'); assert.equal(items[0].askPortion, false)
  assert.deepEqual(totalsOf(items), { totalCalories: 261 + 240, totalProtein: Math.round(14.1 + 7.2), totalCarbs: Math.round(36 + 44), totalFat: Math.round(6 + 4.8) })
})
test('member answer in grams works', () => {
  const items = [normaliseItem(dal)]
  assert.equal(applyPortions(items, [{ index: 0, grams: 100 }]).ok, true); assert.equal(items[0].calories, 87); assert.equal(items[0].units, 0.67)
})
test('invalid input is rejected and nothing changes (all-or-nothing)', () => {
  const items = [normaliseItem(dal), normaliseItem(roti)]; const before = JSON.stringify(items)
  for (const bad of [[{ index: 5, units: 1 }], [{ index: 0, units: -1 }], [{ index: 0, grams: 1 }], [{ index: 0, units: 1e9 }], [{ index: 0 }], [],
                     [{ index: 0, units: 1 }, { index: 0, units: 2 }], [{ index: 0, units: 2 }, { index: 1, units: -3 }]]) {
    assert.equal(applyPortions(items, bad).ok, false, JSON.stringify(bad))
    assert.equal(JSON.stringify(items), before)
  }
})
test('item without per100g scales existing macros by the ratio', () => {
  const items = [normaliseItem({ name: 'Rice', unitLabel: 'katori', units: 1, gramsPerUnit: 150, calories: 200, protein: 4, carbs: 44, fat: 0.4 })]
  assert.equal(applyPortions(items, [{ index: 0, units: 2 }]).ok, true); assert.equal(items[0].calories, 400)
})
test('confidence bumps one level', () => { assert.equal(bumpConfidence('low'), 'medium'); assert.equal(bumpConfidence('medium'), 'high'); assert.equal(bumpConfidence('high'), 'high') })
console.log(`\n${t} passed`)
