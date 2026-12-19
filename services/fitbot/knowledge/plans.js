// Generated workout plans: goal x level x days/week (gym) plus no-equipment home plans and 7-day schedules.
// Exercise names match the exercise knowledge so members can follow up with "how do I do <exercise>?".

const D = (beg, int, adv) => ({ beginner: beg, intermediate: int, advanced: adv })

const DAYS = {
  FULL_A: { name: 'Full body A', ex: D(['Goblet Squat', 'Machine Chest Press', 'Seated Cable Row', 'Glute Bridge', 'Plank'], ['Barbell Back Squat', 'Barbell Bench Press', 'Barbell Row', 'Romanian Deadlift', 'Plank'], ['Barbell Back Squat', 'Barbell Bench Press', 'Barbell Row', 'Romanian Deadlift', 'Pull-Up', 'Hanging Knee Raise']) },
  FULL_B: { name: 'Full body B', ex: D(['Leg Press', 'Dumbbell Shoulder Press', 'Lat Pulldown', 'Glute Bridge', 'Dead Bug'], ['Bulgarian Split Squat', 'Barbell Overhead Press', 'Lat Pulldown', 'Hip Thrust', 'Side Plank'], ['Front Squat', 'Barbell Overhead Press', 'Pull-Up', 'Hip Thrust', 'Dumbbell Curl', 'Side Plank']) },
  FULL_C: { name: 'Full body C', ex: D(['Reverse Lunge', 'Push-Up', 'Dumbbell One-Arm Row', 'Bird Dog', 'Face Pull'], ['Conventional Deadlift', 'Incline Dumbbell Press', 'Seated Cable Row', 'Walking Lunge', 'Face Pull', 'Plank'], ['Conventional Deadlift', 'Incline Dumbbell Press', 'Seated Cable Row', 'Walking Lunge', 'Face Pull', 'Hanging Knee Raise', 'Triceps Pushdown']) },
  UPPER_A: { name: 'Upper body A', ex: D(['Machine Chest Press', 'Lat Pulldown', 'Dumbbell Shoulder Press', 'Seated Cable Row', 'Dumbbell Curl', 'Triceps Pushdown'], ['Barbell Bench Press', 'Barbell Row', 'Barbell Overhead Press', 'Lat Pulldown', 'Barbell Curl', 'Triceps Pushdown'], ['Barbell Bench Press', 'Barbell Row', 'Barbell Overhead Press', 'Lat Pulldown', 'Barbell Curl', 'Triceps Pushdown', 'Face Pull']) },
  UPPER_B: { name: 'Upper body B', ex: D(['Push-Up', 'Dumbbell One-Arm Row', 'Lateral Raise', 'Face Pull', 'Hammer Curl', 'Overhead Triceps Extension'], ['Incline Dumbbell Press', 'Seated Cable Row', 'Lateral Raise', 'Pull-Up', 'Hammer Curl', 'Overhead Triceps Extension'], ['Incline Dumbbell Press', 'Seated Cable Row', 'Lateral Raise', 'Pull-Up', 'Hammer Curl', 'Overhead Triceps Extension', 'Rear Delt Fly']) },
  LOWER_A: { name: 'Lower body A', ex: D(['Goblet Squat', 'Glute Bridge', 'Leg Press', 'Leg Curl', 'Standing Calf Raise'], ['Barbell Back Squat', 'Romanian Deadlift', 'Leg Press', 'Leg Curl', 'Standing Calf Raise', 'Plank'], ['Barbell Back Squat', 'Romanian Deadlift', 'Leg Press', 'Leg Curl', 'Standing Calf Raise', 'Plank', 'Hanging Knee Raise']) },
  LOWER_B: { name: 'Lower body B', ex: D(['Reverse Lunge', 'Glute Bridge', 'Leg Extension', 'Seated Calf Raise', 'Dead Bug'], ['Conventional Deadlift', 'Bulgarian Split Squat', 'Hip Thrust', 'Leg Extension', 'Seated Calf Raise', 'Hanging Knee Raise'], ['Conventional Deadlift', 'Front Squat', 'Bulgarian Split Squat', 'Hip Thrust', 'Leg Extension', 'Standing Calf Raise', 'Ab Wheel Rollout']) },
  PUSH: { name: 'Push day', ex: D(['Machine Chest Press', 'Dumbbell Shoulder Press', 'Lateral Raise', 'Triceps Pushdown'], ['Barbell Bench Press', 'Incline Dumbbell Press', 'Barbell Overhead Press', 'Lateral Raise', 'Triceps Pushdown', 'Overhead Triceps Extension'], ['Barbell Bench Press', 'Incline Dumbbell Press', 'Barbell Overhead Press', 'Lateral Raise', 'Triceps Pushdown', 'Overhead Triceps Extension', 'Dips']) },
  PULL: { name: 'Pull day', ex: D(['Lat Pulldown', 'Seated Cable Row', 'Face Pull', 'Dumbbell Curl'], ['Pull-Up', 'Barbell Row', 'Seated Cable Row', 'Face Pull', 'Barbell Curl', 'Hammer Curl'], ['Pull-Up', 'Barbell Row', 'Seated Cable Row', 'Face Pull', 'Barbell Curl', 'Hammer Curl', 'Rear Delt Fly']) },
  LEGS: { name: 'Leg day', ex: D(['Leg Press', 'Goblet Squat', 'Leg Curl', 'Standing Calf Raise', 'Plank'], ['Barbell Back Squat', 'Romanian Deadlift', 'Leg Press', 'Leg Curl', 'Standing Calf Raise', 'Hanging Knee Raise'], ['Barbell Back Squat', 'Romanian Deadlift', 'Leg Press', 'Leg Curl', 'Standing Calf Raise', 'Hanging Knee Raise', 'Walking Lunge']) },
  CARDIO: { name: 'Cardio and core', cardio: true, ex: D(['Brisk Walking', 'Plank', 'Dead Bug', 'Bird Dog'], ['Cycling', 'Plank', 'Dead Bug', 'Side Plank'], ['Running', 'Plank', 'Hanging Knee Raise', 'Side Plank']) },
  HA: { name: 'Home full body A', ex: D(['Reverse Lunge', 'Push-Up', 'Glute Bridge', 'Superman', 'Plank'], ['Bulgarian Split Squat', 'Push-Up', 'Inverted Row', 'Glute Bridge', 'Plank', 'Mountain Climber'], ['Bulgarian Split Squat', 'Diamond Push-Up', 'Inverted Row', 'Squat Jump', 'Pike Push-Up', 'Hollow Hold']) },
  HB: { name: 'Home full body B', ex: D(['Wall Sit', 'Bench Dip', 'Bird Dog', 'Glute Bridge', 'Dead Bug'], ['Step-Up', 'Pike Push-Up', 'Inverted Row', 'Reverse Lunge', 'Side Plank', 'Bicycle Crunch'], ['Squat Jump', 'Pike Push-Up', 'Inverted Row', 'Bulgarian Split Squat', 'Burpee', 'Hollow Hold']) },
  HC: { name: 'Home full body C', ex: D(['Reverse Lunge', 'Push-Up', 'Superman', 'Glute Bridge', 'Mountain Climber'], ['Walking Lunge', 'Diamond Push-Up', 'Inverted Row', 'Squat Jump', 'Bird Dog', 'Russian Twist'], ['Bulgarian Split Squat', 'Burpee', 'Pike Push-Up', 'Inverted Row', 'Mountain Climber', 'Flutter Kicks']) },
}

const SPLITS = {
  gym: {
    muscle: { 3: ['FULL_A', 'FULL_B', 'FULL_C'], 4: ['UPPER_A', 'LOWER_A', 'UPPER_B', 'LOWER_B'], 5: ['PUSH', 'PULL', 'LEGS', 'UPPER_A', 'LOWER_A'] },
    strength: { 3: ['FULL_A', 'FULL_B', 'FULL_C'], 4: ['UPPER_A', 'LOWER_A', 'UPPER_B', 'LOWER_B'], 5: ['PUSH', 'PULL', 'LEGS', 'UPPER_A', 'LOWER_A'] },
    fatloss: { 3: ['FULL_A', 'FULL_B', 'FULL_C'], 4: ['UPPER_A', 'LOWER_A', 'UPPER_B', 'LOWER_B'], 5: ['FULL_A', 'CARDIO', 'FULL_B', 'CARDIO', 'FULL_C'] },
    general: { 3: ['FULL_A', 'FULL_B', 'FULL_C'], 4: ['UPPER_A', 'LOWER_A', 'UPPER_B', 'LOWER_B'], 5: ['FULL_A', 'CARDIO', 'FULL_B', 'CARDIO', 'FULL_C'] },
  },
  home: { 3: ['HA', 'HB', 'HC'], 4: ['HA', 'HB', 'CARDIO', 'HC'], 5: ['HA', 'HB', 'CARDIO', 'HC', 'CARDIO'] },
}

const GOALS = {
  muscle: { label: 'Muscle Gain', syn: ['muscle gain', 'muscle building', 'bulking'], rest: '60 to 120 seconds', note: 'Eat in a small calorie surplus with enough protein and add reps or weight each week.' },
  strength: { label: 'Strength', syn: ['strength', 'get stronger'], rest: '2 to 3 minutes on main lifts, 90 seconds on the rest', note: 'Keep reps low on the main lifts, and add weight only when form stays solid.' },
  fatloss: { label: 'Fat Loss', syn: ['fat loss', 'weight loss', 'lose weight'], rest: '45 to 60 seconds', note: 'Keep lifting to hold on to muscle, walk daily and eat in a moderate calorie deficit.' },
  general: { label: 'General Fitness', syn: ['general fitness', 'overall fitness'], rest: '60 to 90 seconds', note: 'A balanced mix of strength, cardio and mobility you can sustain.' },
}
const LEVELS = ['beginner', 'intermediate', 'advanced']
const WORDS = { 3: 'three', 4: 'four', 5: 'five' }

const SETS = { beginner: '3', intermediate: '4', advanced: '4 to 5' }
function scheme(goal, level, idx, name) {
  if (/^(Plank|Side Plank)$/.test(name)) return '3 x 20 to 45 s'
  if (/^(Dead Bug|Bird Dog)$/.test(name)) return '2 to 3 x 8 to 10 per side'
  if (/^(Hanging Knee Raise|Ab Wheel Rollout|Russian Twist|Bicycle Crunch|Flutter Kicks)$/.test(name)) return '3 x 10 to 15'
  if (/^(Hollow Hold)$/.test(name)) return '3 x 20 to 30 s'
  if (/^(Brisk Walking|Cycling|Running)$/.test(name)) return '30 to 40 minutes, steady pace'
  const main = idx < 2
  if (goal === 'strength') return main ? `${SETS[level]} x 3 to 6` : '3 x 8 to 10'
  if (goal === 'fatloss') return main ? '3 x 10 to 12' : '2 to 3 x 12 to 15'
  if (goal === 'general') return main ? '3 x 8 to 12' : '2 to 3 x 10 to 15'
  return main ? `${SETS[level]} x 6 to 10` : '3 x 10 to 15'
}
const LEVEL_NOTE = {
  beginner: 'Leave 2 to 3 reps in reserve and focus on form. Add weight slowly.',
  intermediate: 'Leave about 1 to 2 reps in reserve. Add reps first, then weight.',
  advanced: 'Take main sets close to 0 to 1 reps in reserve, and plan a lighter week every 4 to 8 weeks.',
}

function planText(goalKey, level, days, home) {
  const keys = home ? SPLITS.home[days] : SPLITS.gym[goalKey][days]
  const goal = GOALS[goalKey]
  const lines = [`**${days}-day ${home ? 'home (no equipment)' : goal.label} plan, ${level}**`]
  keys.forEach((k, i) => {
    const d = DAYS[k]
    lines.push(`**Day ${i + 1}: ${d.name}**`)
    d.ex[level].forEach((n, j) => lines.push(`- ${n}: ${scheme(goalKey, level, j, n)}`))
    if (!home && goalKey === 'fatloss' && !d.cardio) lines.push('- Finisher: 10 minutes of intervals or a 20 to 30 minute brisk walk')
  })
  lines.push(`Rest between sets: ${home ? '45 to 90 seconds' : goal.rest}.`)
  lines.push(LEVEL_NOTE[level])
  lines.push(home ? 'Make exercises harder over time with slower reps, pauses and harder variations. Inverted rows work under a sturdy table.' : goal.note)
  lines.push('Warm up for 5 to 10 minutes first. Ask "how do I do <exercise>?" for form tips, and speak to your trainer for a plan tailored to you.')
  return lines.join('\n')
}

function weekText(level) {
  const W = {
    beginner: ['Mon: Full body A', 'Tue: 30 minute brisk walk plus core', 'Wed: Full body B', 'Thu: Rest or gentle mobility', 'Fri: Full body C', 'Sat: Fun cardio such as cycling, swimming or a sport', 'Sun: Rest'],
    intermediate: ['Mon: Upper body A', 'Tue: Lower body A', 'Wed: 30 minute cardio plus mobility', 'Thu: Upper body B', 'Fri: Lower body B', 'Sat: Sport or easy cardio', 'Sun: Rest'],
    advanced: ['Mon: Push day', 'Tue: Pull day', 'Wed: Leg day', 'Thu: Active recovery (walk, mobility)', 'Fri: Upper body', 'Sat: Lower body', 'Sun: Rest'],
  }
  return `**7-day workout plan, ${level}**\n${W[level].map((l) => `- ${l}`).join('\n')}\nUse the "${level} 4-day or 3-day plan" for the exact exercises, or ask me for a specific day. Rest days are when you recover, so don't skip them.`
}

export function buildPlanEntries() {
  const out = []
  for (const g of Object.keys(GOALS)) {
    for (const level of LEVELS) {
      for (const days of [3, 4, 5]) {
        const variants = []
        for (const s of GOALS[g].syn) {
          for (const d of [String(days), WORDS[days]]) {
            variants.push(`${d} day ${s} workout plan ${level}`, `${level} ${s} routine ${d} days a week`, `${s} plan for ${level} ${d} days week`)
          }
        }
        out.push({ id: `plan-${g}-${level}-${days}`, cat: 'plan', entity: null, intent: 'plan', title: `${days}-day ${GOALS[g].label} plan (${level})`, variants, answer: planText(g, level, days, false), footer: null })
      }
    }
    out.push({
      id: `plan-${g}-overview`, cat: 'plan', entity: null, intent: 'plan', title: `${GOALS[g].label} training overview`,
      variants: GOALS[g].syn.flatMap((s) => [`workout plan for ${s}`, `best workout routine for ${s}`, `how to train for ${s}`, `${s} workout`, `${s} plan`]),
      answer: `**Training for ${GOALS[g].label.toLowerCase()}**\n${GOALS[g].note}\n- Beginners: 3 full-body days a week\n- Intermediate: 4-day upper/lower\n- Advanced: 5 days push/pull/legs plus upper/lower\nTell me your level and days per week, for example "4 day ${GOALS[g].syn[0]} plan for intermediate", and I'll lay out the exact session plan.`,
      footer: null,
    })
  }
  for (const level of LEVELS) {
    for (const days of [3, 4, 5]) {
      const variants = []
      for (const d of [String(days), WORDS[days]]) variants.push(`${d} day home workout plan ${level}`, `no equipment workout plan ${d} days ${level}`, `bodyweight workout plan ${level} ${d} days`)
      out.push({ id: `plan-home-${level}-${days}`, cat: 'plan', entity: null, intent: 'plan', title: `${days}-day home plan (${level})`, variants, answer: planText('general', level, days, true), footer: null })
    }
    const generic = level === 'beginner' ? ['7 day workout plan', 'weekly workout plan', 'create a 7 day workout plan for me', 'full week workout schedule', '7 day gym routine', 'one week workout plan'] : []
    out.push({ id: `plan-week-${level}`, cat: 'plan', entity: null, intent: 'plan', title: `7-day schedule (${level})`, variants: [...generic, `7 day workout plan ${level}`, `${level} weekly workout schedule`, `seven day gym routine ${level}`], answer: weekText(level), footer: null })
  }
  out.push({
    id: 'plan-home-overview', cat: 'plan', entity: null, intent: 'plan', title: 'Home workout overview',
    variants: ['home workout plan', 'no equipment workout plan', 'bodyweight workout plan', 'how to workout at home'],
    answer: '**Home workouts that work**\n- Train 3 to 5 days a week using squats or lunges, push-ups, rows under a table, glute bridges and core work\n- Progress by adding reps, slowing the tempo or moving to harder variations\n- Add walking or skipping for cardio\nTell me your level and days per week, for example "4 day home workout plan for beginner", for a full schedule.',
    footer: null,
  })
  return out
}
