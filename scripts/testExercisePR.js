/** Tests for the single PR definition (no DB).  node scripts/testExercisePR.js */
import assert from 'node:assert/strict'
import { computeExercisePRs, parseRepsMax, prKey, beatsRecord, detectNewPRs } from '../utils/exercisePR.js'

let t = 0; const test = (n, fn) => { fn(); t++; console.log('ok  ', n) }
const src = (id, date, exercises, type = 'log') => ({ id, type, date, exercises })

test('parseRepsMax: plain number, range (upper bound), junk', () => {
  assert.equal(parseRepsMax('8'), 8); assert.equal(parseRepsMax('8-12'), 12); assert.equal(parseRepsMax(10), 10)
  assert.equal(parseRepsMax(''), null); assert.equal(parseRepsMax('max'), null); assert.equal(parseRepsMax(null), null); assert.equal(parseRepsMax('0'), null)
})
test('prKey is case and whitespace insensitive', () => {
  assert.equal(prKey('  Bench Press '), 'bench press'); assert.equal(prKey(null), '')
})
test('heaviest weight wins, and carries its reps, date and source', () => {
  const prs = computeExercisePRs([
    src('a', '2026-01-01', [{ name: 'Bench Press', weight: 60, reps: '10' }]),
    src('b', '2026-02-01', [{ name: 'Bench Press', weight: 80, reps: '5' }]),
    src('c', '2026-03-01', [{ name: 'Bench Press', weight: 70, reps: '12' }]),
  ])
  assert.deepEqual(prs['bench press'], { name: 'Bench Press', type: 'weight', weight: 80, reps: '5', repsNum: 5, date: '2026-02-01', sourceId: 'b', sourceType: 'log' })
})
test('same weight: more reps wins', () => {
  const prs = computeExercisePRs([
    src('a', '2026-01-01', [{ name: 'Squat', weight: 100, reps: '5' }]),
    src('b', '2026-02-01', [{ name: 'Squat', weight: 100, reps: '8' }]),
  ])
  assert.equal(prs.squat.sourceId, 'b'); assert.equal(prs.squat.reps, '8')
})
test('rep range counts at its upper bound but is shown as logged', () => {
  const prs = computeExercisePRs([
    src('a', '2026-01-01', [{ name: 'Curl', weight: 20, reps: '8-12' }]),
    src('b', '2026-02-01', [{ name: 'Curl', weight: 20, reps: '10' }]),
  ])
  assert.equal(prs.curl.sourceId, 'a'); assert.equal(prs.curl.reps, '8-12'); assert.equal(prs.curl.repsNum, 12)
})
test('exact tie: the earlier lift keeps the record (and a later equal lift is not "the PR")', () => {
  const prs = computeExercisePRs([
    src('late', '2026-05-01', [{ name: 'Deadlift', weight: 120, reps: '5' }]),
    src('early', '2026-01-01', [{ name: 'Deadlift', weight: 120, reps: '5' }]),
  ])
  assert.equal(prs.deadlift.sourceId, 'early')
})
test('bodyweight exercise: most reps is the PR', () => {
  const prs = computeExercisePRs([
    src('a', '2026-01-01', [{ name: 'Push-ups', reps: '20' }]),
    src('b', '2026-02-01', [{ name: 'Push-ups', reps: '35' }]),
    src('c', '2026-03-01', [{ name: 'Push-ups', weight: 0, reps: '30' }]),
  ])
  assert.deepEqual(prs['push-ups'], { name: 'Push-ups', type: 'reps', repsNum: 35, date: '2026-02-01', sourceId: 'b', sourceType: 'log' })
})
test('once an exercise has any weighted entry, reps-only entries are ignored', () => {
  const prs = computeExercisePRs([
    src('a', '2026-01-01', [{ name: 'Pull-ups', reps: '15' }]),
    src('b', '2026-02-01', [{ name: 'Pull-ups', weight: 10, reps: '5' }]),
  ])
  assert.equal(prs['pull-ups'].type, 'weight'); assert.equal(prs['pull-ups'].weight, 10)
})
test('names match case-insensitively; the display name is a real logged one', () => {
  const prs = computeExercisePRs([
    src('a', '2026-01-01', [{ name: 'bench press', weight: 50, reps: '8' }]),
    src('b', '2026-02-01', [{ name: ' Bench Press ', weight: 55, reps: '8' }]),
  ])
  assert.deepEqual(Object.keys(prs), ['bench press']); assert.equal(prs['bench press'].name, 'Bench Press')
})
test('workout logs and PT sessions feed one PR; the source says which one set it', () => {
  const prs = computeExercisePRs([
    src('log1', '2026-01-01', [{ name: 'Row', weight: 50, reps: '10' }], 'log'),
    src('pt1', '2026-02-01', [{ name: 'Row', weight: 60, reps: '8' }], 'pt'),
  ])
  assert.equal(prs.row.sourceType, 'pt'); assert.equal(prs.row.weight, 60)
})
test('blank names, junk weights and non-array exercises are skipped without throwing', () => {
  const prs = computeExercisePRs([
    src('a', '2026-01-01', [{ name: '', weight: 50 }, { name: 'X', weight: 'abc' }, { name: 'Y', weight: -5, reps: '3' }, null]),
    { id: 'b', type: 'log', date: '2026-01-02', exercises: undefined },
    null,
  ])
  assert.equal(prs.x, undefined)            // junk weight, no reps → nothing to record
  assert.equal(prs.y.type, 'reps')          // negative weight is not a weight; falls back to reps
  assert.deepEqual(computeExercisePRs(undefined), {}); assert.deepEqual(computeExercisePRs([]), {})
})
test('result never depends on the order records are read in (200 shuffles)', () => {
  const all = [
    src('a', '2026-01-01', [{ name: 'Bench', weight: 80, reps: '5' }, { name: 'Dip', reps: '12' }]),
    src('b', '2026-01-09', [{ name: 'Bench', weight: 80, reps: '5' }, { name: 'Dip', reps: '12' }]),
    src('c', '2026-02-01', [{ name: 'Bench', weight: 80, reps: '8-10' }, { name: 'Dip', reps: '15' }]),
    src('d', '2026-02-01', [{ name: 'Bench', weight: 80, reps: '10' }, { name: 'Dip', reps: '15' }]),
    src('e', undefined,    [{ name: 'Bench', weight: 80, reps: '10' }]),
  ]
  const expected = JSON.stringify(computeExercisePRs(all))
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 200; i++) {
    const shuffled = [...all].sort(() => rnd() - 0.5)
    assert.equal(JSON.stringify(computeExercisePRs(shuffled)), expected)
  }
  assert.equal(computeExercisePRs(all).bench.sourceId, 'c')   // 80kg×10 first reached on 2026-02-01 (c before d by id); undated 'e' loses
})

// ── New-PR alert (push) uses the same rule ────────────────────────────────
const prev = computeExercisePRs([
  src('a', '2026-01-01', [{ name: 'Bench', weight: 80, reps: '5' }, { name: 'Dip', reps: '12' }, { name: 'Curl', weight: 20, reps: '10' }]),
])
test('detectNewPRs: heavier weight, or same weight with more reps, is a new PR', () => {
  assert.deepEqual(detectNewPRs(prev, [{ name: 'Bench', weight: 82.5, reps: '3' }]).map((p) => p.name), ['Bench'])
  assert.deepEqual(detectNewPRs(prev, [{ name: 'bench', weight: 80, reps: '6' }]).map((p) => p.name), ['bench'])  // matched case-insensitively
})
test('detectNewPRs: equal, lighter, or fewer reps is not', () => {
  assert.equal(detectNewPRs(prev, [{ name: 'Bench', weight: 80, reps: '5' }]).length, 0)
  assert.equal(detectNewPRs(prev, [{ name: 'Bench', weight: 80, reps: '4' }]).length, 0)
  assert.equal(detectNewPRs(prev, [{ name: 'Bench', weight: 70, reps: '12' }]).length, 0)
})
test('detectNewPRs: first time ever logging an exercise is not a PR', () => {
  assert.equal(detectNewPRs(prev, [{ name: 'Squat', weight: 100, reps: '5' }]).length, 0)
})
test('detectNewPRs: bodyweight more reps counts; a weighted set beats a reps-only record', () => {
  assert.equal(detectNewPRs(prev, [{ name: 'Dip', reps: '15' }]).length, 1)
  assert.equal(detectNewPRs(prev, [{ name: 'Dip', reps: '12' }]).length, 0)
  assert.equal(detectNewPRs(prev, [{ name: 'Dip', weight: 10, reps: '5' }]).length, 1)
})
test('detectNewPRs: only the best set of a repeated exercise is judged; empty inputs are safe', () => {
  const r = detectNewPRs(prev, [{ name: 'Curl', weight: 15, reps: '12' }, { name: 'Curl', weight: 22.5, reps: '8' }])
  assert.equal(r.length, 1); assert.equal(r[0].weight, 22.5)
  assert.deepEqual(detectNewPRs(undefined, [{ name: 'X', weight: 5, reps: '5' }]), [])
  assert.deepEqual(detectNewPRs(prev, []), [])
})

// ── The member app's live "New PR" hint must match the server rule ────────
let clientBeats = null
try { clientBeats = (await import('../../member-portal/src/lib/exercisePR.js')).beatsPR } catch { /* server deployed alone */ }
if (clientBeats) test('client beatsPR agrees with server beatsRecord on 2,000 random cases', () => {
  let seed = 11; const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n }
  const weights = [undefined, null, '', 0, 10, 20, 20.5, 40]
  const reps = [undefined, '', 'max', '3', '5', '8', '8-12', '12']
  for (let i = 0; i < 2000; i++) {
    const rec = computeExercisePRs([src('r', '2026-01-01', [{ name: 'X', weight: weights[rnd(8)], reps: reps[rnd(8)] }])]).x
    const cand = { weight: weights[rnd(8)], reps: reps[rnd(8)] }
    assert.equal(clientBeats(rec, cand), beatsRecord(rec, cand), JSON.stringify({ rec, cand }))
  }
})
console.log(`\n${t} passed`)
