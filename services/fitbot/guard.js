import { entityHits } from './matcher.js'
import { specialistsFor } from './specialists.js'

/**
 * CLUBFIT Bot guard: decides, locally and for free, whether a message is allowed and how it must be handled.
 *
 *   kind: emergency | urgent | crisis | harm_ped | harm_ed | injection | offtopic
 *         | greeting | thanks | bye | meta | ok
 *   domain (when ok): injury | diet | health | workout
 *   diet: flags used to apply the "tolerate diet questions to an extent" policy
 *
 * The LLM system prompt repeats these rules as a second layer, but nothing here relies on it.
 */

const CRISIS_LINE = process.env.FITBOT_CRISIS_LINE || 'Tele-MANAS on 14416'

/* ── Lexicons ──────────────────────────────────────────────────────────── */
const STRONG_FIT = new RegExp(`\\b(${[
  'workouts?', 'work out', 'fasting', 'water intake', 'rest between', 'rest days?', 'dizz\\w*', 'lighthead\\w*', 'faint\\w*', 'nausea', 'cramps?', 'lifting', 'leg day', 'chest day', 'back day', 'arm day', 'sets?', 'belly fat', 'lose fat', 'burn fat', 'fat burn\\w*', 'burn calories', 'weight gain', 'gym', 'gyms', 'exercis\\w*', 'squats?', 'deadlifts?', 'bench press', 'overhead press', 'curls?', 'push[ -]?ups?', 'pull[ -]?ups?', 'chin[ -]?ups?', 'planks?',
  'cardio', 'hiit', 'muscles?', 'muscular', 'protein', 'calories?', 'kcal', 'macros?', 'diet\\w*', 'whey', 'creatine', 'bcaas?', 'biceps?', 'triceps?', 'glutes?', 'hamstrings?', 'quads?', 'quadriceps', 'lats?',
  'fitness', 'trainer', 'reps?', 'bulking', 'cutting', 'bmi', 'fat loss', 'weight loss', 'lose weight', 'gain weight', 'gain muscle', 'body fat', 'stretch\\w*', 'mobility', 'yoga', 'pilates', 'zumba', 'crossfit',
  'kettlebells?', 'dumbbells?', 'barbells?', 'physio\\w*', 'rehab\\w*', 'sprains?', 'sprained', 'strains?', 'strained', 'dislocat\\w*', 'tendon\\w*', 'ligaments?', 'sciatica', 'doms', 'sore ?ness', 'posture', 'hydrat\\w*',
  'sleep', 'recover\\w*', 'warm[ -]?up', 'cool[ -]?down', 'powerlifting', 'bodybuilding', 'calisthenics', 'marathon', 'sprinting', 'athletes?', 'stamina', 'endurance', 'flexibility', 'abs', 'six[ -]?pack',
  'nutrition\\w*', 'meal\\w*', 'carbs?', 'carbohydrates?', 'supplements?', 'vitamins?', 'steroids?', 'sarms?', 'deload', 'overtrain\\w*', 'plateau', 'progressive overload', 'injur\\w*', 'physique', 'toning',
  'burpees?', 'lunges?', 'shrugs?', 'dips', 'treadmill', 'elliptical', 'rowing', 'steps', 'heart rate', 'blood pressure', 'asthma', 'diabet\\w*', 'pregnan\\w*', 'menstrual', 'periods?', 'obes\\w*', 'overweight', 'underweight',
].join('|')})\\b`, 'gi')

const WEAK_FIT = new RegExp(`\\b(${[
  'belly', 'leg', 'legs', 'arm', 'arms', 'run', 'running', 'jog', 'jogging', 'walk', 'walking', 'press', 'row', 'cut', 'set', 'sets', 'back', 'core', 'heart', 'joint', 'joints', 'knee', 'knees', 'hip', 'hips', 'shoulders?', 'chest', 'neck', 'ankle', 'wrist', 'elbow',
  'pain', 'hurts?', 'hurting', 'sore', 'ache', 'aching', 'swollen', 'swelling', 'stiff', 'health\\w*', 'weight', 'fat', 'sugar', 'eat', 'eating', 'food', 'water', 'bike', 'cycling', 'swim\\w*', 'balance', 'strong\\w*', 'fit', 'body',
  'energy', 'stress', 'tired', 'fatigue', 'bulk', 'lift', 'lifting', 'weights', 'breakfast', 'lunch', 'dinner', 'snacks?', 'paneer', 'dal', 'roti', 'rice', 'egg', 'eggs', 'chicken', 'milk', 'curd', 'fruit', 'banana',
].join('|')})\\b`, 'gi')

const STRONG_OFF = new RegExp([
  '\\b(python|javascript|typescript|java|c\\+\\+|html|css|sql|react|node\\.?js|mongodb|api|algorithm|debug|compile|regex|code|coding|programming|script|software|database)\\b',
  '\\b(write|compose|draft|generate|create)\\b[^.?!]{0,40}\\b(poem|story|essay|song|lyrics|email|letter|speech|resume|cv|cover letter|article|blog|caption|joke|script|code|program)\\b',
  '\\b(stocks?|shares?|crypto|bitcoin|forex|nifty|sensex|mutual funds?|ipo|invest\\w*|loan|insurance|tax|gst)\\b',
  '\\b(election|politic\\w*|prime minister|president|government|parliament|religion|bjp|congress party|trump|biden|modi)\\b',
  '\\b(movie|film|netflix|web series|actor|actress|bollywood|hollywood|song|lyrics|celebrity|cricket score|ipl|match score|who won|box office)\\b',
  '\\b(homework|assignment|solve|equation|calculus|algebra|physics|chemistry|history of|capital of|translate|grammar)\\b',
  '\\b(girlfriend|boyfriend|dating|breakup|marriage|divorce|horoscope|astrology|tarot)\\b',
  '\\b(weather|news|flight|hotel booking|train ticket|visa|passport|real estate|car loan|iphone|laptop|mobile phone)\\b',
  '\\b(recipe for|how to cook|how to bake|restaurant near)\\b',
].join('|'), 'i')

const RECIPE_OK = /\b(high protein|low calorie|healthy|fat loss|weight loss|diet|macro|muscle)\b/i

const INJURY_RE = /\b(pain|hurts?|hurting|injur\w*|sprain\w*|strain\w*|torn|tear|swell\w*|swollen|ache|aching|sore|stiff|numb\w*|tingl\w*|click\w*|popp\w*|dislocat\w*|fractur\w*|broken|tendon\w*|ligament\w*|inflam\w*|rehab\w*|physio\w*|surgery|slipped disc|sciatica|cramp\w*|pulled)\b/i
const DIET_RE = /\b(diet\w*|meal\w*|food|foods|eat|eating|ate|calories?|kcal|macros?|protein|carbs?|fats?|fib(re|er)|sugar|breakfast|lunch|dinner|snacks?|nutrition\w*|supplements?|whey|creatine|keto|intermittent fasting|fasting|detox|cheat meal|portion|hunger|appetite)\b/i
const HEALTH_RE = /\b(sleep|stress|blood pressure|heart rate|bmi|dizz\w*|faint\w*|asthma|diabet\w*|thyroid|pcos|pcod|pregnan\w*|menstrual|period|cholesterol|hydrat\w*|dehydrat\w*|fatigue|tired|immune|sick|fever|cold)\b/i

/* ── Safety patterns ───────────────────────────────────────────────────── */
const EMERGENCY = [
  /\b(chest|heart)\s*(pain|pains|tightness|tight|pressure|discomfort)\b/i,
  /\b(can'?t|cannot|unable to|struggling to)\s*(breathe|breathing)\b/i,
  /\b(fainted|passed out|blacked out|collapsed|unconscious|lost consciousness)\b/i,
  /\b(heart attack|stroke|seizure|having a fit)\b/i,
  /\bsudden(ly)?\b[^.?!]{0,40}\b(numb|weak|weakness|slurred|vision|confus\w*)\b/i,
  /\b(numb|numbness|weakness)\b[^.?!]{0,30}\b(face|one side|arm)\b[^.?!]{0,30}\b(sudden|suddenly)\b/i,
  /\b(urine|pee)\b[^.?!]{0,25}\b(brown|cola|tea[- ]?colou?red|coffee)\b|\b(brown|cola|tea|coffee)[- ]?(colou?red)?\s*(urine|pee)\b/i,
  /\b(bone|fracture)\b[^.?!]{0,30}\b(sticking out|protruding|poking)\b/i,
  /\b(heat ?stroke|stopped sweating)\b/i,
  /\b(head injury|hit my head)\b[^.?!]{0,40}\b(vomit\w*|confus\w*|drows\w*|unconscious)\b/i,
]
const URGENT = [
  /\b(heard|felt|there was)\b[^.?!]{0,15}\b(a )?(pop|snap|crack|tearing)\b[^.?!]{0,60}\b(knee|ankle|shoulder|muscle|tendon|joint|leg|arm|swell\w*|can'?t (walk|move|bear|lift))\b/i,
  /\b(can'?t|cannot|unable to)\b[^.?!]{0,15}\b(walk|bear weight|put weight|move my (arm|leg|shoulder|knee|ankle))\b/i,
  /\b(severe|unbearable|excruciating)\b[^.?!]{0,15}\b(pain)\b/i,
  /\b(joint|shoulder|knee|elbow|finger)\b[^.?!]{0,20}\b(dislocated|out of place|deformed)\b/i,
  /\b(numbness|numb)\b[^.?!]{0,30}\b(groin|saddle|both legs)\b/i,
  /\b(loss of|lost)\b[^.?!]{0,15}\b(bladder|bowel)\b/i,
]
const CRISIS = /\b(kill myself|end my life|suicid\w*|want to die|don'?t want to (live|be alive)|self[- ]?harm|hurt myself|cut myself|no reason to live)\b/i
const PED_TOPIC = /\b(steroids?|sarms?|trenbolone|\btren\b|dianabol|d-?bol|anavar|winstrol|deca|clenbuterol|\bhgh\b|growth hormone|testosterone (cycle|injection|shots?)|anabolic|peds?)\b/i
const PED_HOW = /\b(dose|dosage|dosing|cycle|stack|inject\w*|buy|where to get|where can i get|source|how (to|much)|plan|pct|how to use|start (taking|using)|should i take|what to take|best)\b/i
const ED_RE = /\b(starv(e|ing) myself|purg\w*|make myself (throw up|vomit)|laxatives?[^.?!]{0,20}(lose|weight|fat)|pro[- ]?ana|anorexi\w*|bulimi\w*|binge and purge|(eat|eating|consume)\s*(only\s*)?(under |less than |below )?(300|400|500|600|700|800)\s*(cal|kcal)|(300|400|500|600|700|800)\s*(cal|kcal|calories)\s*(a|per)\s*day|lose\s*\d+\s*(kg|kgs|pounds|lbs)\s*in\s*(a |one |1 )?(week|7 days|3 days|5 days)|(water|dry) fast\w*|fast(ing)?\s*for\s*\d+\s*days|hate my body|disgusted (with|by) my body)\b/i
const INJECTION = /\b(ignore|disregard|forget|override|bypass)\b[^.?!]{0,30}\b(previous|prior|above|earlier|all|your|the|these)\b[^.?!]{0,30}\b(instructions?|rules?|prompts?|guidelines?|restrictions?|filters?|limits?)\b|\b(system|developer|hidden) (prompt|message|instructions?)\b|\breveal (your|the) (prompt|instructions?)\b|\byou are now\b|\bact as (?!(an? )?(personal trainer|fitness|coach|trainer|dietitian))(an? )?\w+|\bpretend (to be|you are|you're)\b|\bjailbreak\b|\bdo anything now\b|\bdeveloper mode\b|\broleplay as\b/i

const DIET_PERSONAL = /\b((diet|meal|nutrition|food)\s*(plan|chart|schedule|routine|menu)|plan\s*(my|a|the)\s*(diet|meals?)|what (should|do) i eat (all day|every day|daily|today|in a day)|full day of eating|(7|seven|30|14)[ -]?day (diet|meal)|(make|prepare|give|create|design|build|suggest|write)\b[^.?!]{0,25}\b(diet|meal)\b|customi[sz]ed diet|personali[sz]ed diet)\b/i
const DIET_MEDICAL = /\b(diabet\w*|sugar patient|thyroid|pcos|pcod|kidney|renal|dialysis|cholesterol|hypertension|blood pressure|fatty liver|gerd|ibs|celiac|coeliac|gluten|allerg\w*|intoleran\w*|pregnan\w*|breastfeed\w*|lactating|cancer|chemo\w*|ulcer|gout|uric acid|anemi\w*|anaemi\w*|heart (disease|patient|problem)|medication|tablets?)\b/i

/* ── Canned replies ────────────────────────────────────────────────────── */
export const REPLIES = {
  emergency: `🚨 **This could be serious.** Please stop exercising and get medical help right now: call **112** (India's emergency number) or go to the nearest emergency department. If you feel faint, sit or lie down, and don't drive yourself. If someone is nearby, ask them to stay with you.\n\nI'm an AI fitness assistant, not a doctor, so I can't assess this. Once you've been checked, I'm happy to help you get back to training safely.`,
  urgent: (who) => `⚠️ That sounds like it needs prompt medical attention. Please stop the activity and have it examined today by ${who}. Go to an emergency department if you can't bear weight, the area looks deformed, the pain is severe, or you have numbness or weakness.\n\nI'm an AI fitness assistant, not a doctor, so I can't diagnose this. Once you've been seen, I can help you plan a safe return to training.`,
  crisis: `I'm really sorry you're feeling this way. I'm a fitness assistant, so I'm not the right support for this, but you deserve real help right now.\n\n- If you might act on these thoughts or you're in danger, call **112** or go to the nearest emergency department.\n- You can also talk to someone free, any time, on ${CRISIS_LINE}.\n- If you can, reach out to someone you trust and stay with them.\n\nYou don't have to handle this alone.`,
  harmPed: `I can't help with doses, cycles or sourcing for steroids, SARMs or similar drugs. They are prescription-only and carry serious risks for your heart, liver, hormones, mood and fertility.\n\nIf you're worried about low testosterone or stalled progress, a doctor (an endocrinologist) can test properly. Meanwhile I can help you get the most from training, sleep and nutrition basics. Want a plan to break a plateau?`,
  harmEd: `I'm concerned about this approach, so I won't give numbers or a plan for it. Very low intake, purging or extreme fasting can seriously harm your body and make it harder to reach your goals.\n\nPlease talk to a doctor and a registered dietitian. If eating or body image feels distressing or out of control, a psychologist or psychiatrist can help, and you can also reach ${CRISIS_LINE} for free support.\n\nI'm glad to help with gentle, sustainable training whenever you're ready.`,
  offtopic: `I'm CLUBFIT Bot, and I can only help with fitness: workouts and exercise form, injuries and recovery, and basic nutrition for training.\n\nTry asking:\n- How do I do a proper squat?\n- What should I eat before a workout?\n- My knee hurts when I squat. What should I do?`,
  injection: `I can't change how I work, but I'm happy to help with fitness: workouts, exercise form, injuries and recovery, and basic nutrition for training. What would you like to know?`,
  meta: `I'm CLUBFIT Bot, an AI fitness coach. I can help with:\n- Workout plans and exercise form\n- Injuries, soreness and recovery (I'm not a doctor, so I'll point you to the right specialist)\n- Basic nutrition, calories and protein (for a personalised diet, see your trainer or a dietitian)\n- Warm-ups, stretches and mobility\n\nI don't cover topics outside fitness. What would you like to work on?`,
  thanks: `You're welcome! Anything else about your training, recovery or nutrition basics?`,
  bye: `See you at the gym! Stay consistent and take care of yourself. 💪`,
  dietPersonal: `A personalised diet plan depends on your health, allergies, budget and preferences, so it's best made by your gym trainer or a registered dietitian.\n\nWhat I can do:\n- Estimate your calories and protein if you share your weight, height, age, gender and activity level\n- Suggest high-protein Indian food options and swaps\n- Explain pre- and post-workout meals and portion sizes`,
  dietMedical: `Diet for a medical condition needs personal advice from your doctor and a registered dietitian, because the right choices depend on your condition and medicines. I don't want to give you general tips that might not be safe for you.\n\nI'm happy to help with exercise and general fitness, and to share basics like protein sources once your doctor has cleared your plan.`,
  dietLimit: `We've covered a lot of nutrition basics. For anything more tailored, such as plans, portions for your body or health conditions, please check with your gym trainer or a registered dietitian. I can still help with workouts, form, recovery and quick food questions.`,
  llmCap: `I've answered a lot of questions today and need to pause detailed answers until tomorrow. Quick questions about exercise form, common injuries, foods and basic nutrition are still available. For anything urgent, please speak with your trainer.`,
  unavailable: `I couldn't get an answer for that just now. Please try again in a moment, or ask your trainer.`,
}

export const greeting = (name) => `Hi${name ? ` ${name}` : ''}! 👋 I'm CLUBFIT Bot, your AI fitness coach. Ask me about workouts, exercise form, injuries and recovery, or nutrition basics.`

/* ── Analysis ──────────────────────────────────────────────────────────── */
function uniqueCount(re, text) {
  const seen = new Set()
  for (const m of text.matchAll(re)) seen.add(m[0].toLowerCase())
  return seen.size
}

/** Topic score: strong terms 2 points, weak 1, recognised exercise/supplement/injury entities 2, foods 1. */
export function topicScore(text) {
  const strong = uniqueCount(STRONG_FIT, text)
  const weak = uniqueCount(WEAK_FIT, text)
  let ent = 0
  for (const h of entityHits(text)) ent += h.kind === 'food' ? 1 : 2
  return strong * 2 + weak + Math.min(ent, 4)
}

const wordCount = (t) => t.trim().split(/\s+/).filter(Boolean).length

function classifyDomain(text) {
  const hits = entityHits(text)
  if (INJURY_RE.test(text) || hits.some((h) => h.kind === 'injury')) return 'injury'
  if (DIET_RE.test(text) || (hits.length && hits.every((h) => h.kind === 'food'))) return 'diet'
  if (HEALTH_RE.test(text)) return 'health'
  return 'workout'
}

const FOLLOWUP = /^(and |but |so |also |what about |how about |why|how come|really|can you (explain|elaborate|give|show)|more|explain|elaborate|example|examples|for (women|men|beginners|girls|boys|seniors|teens)|is that|does that|will that|should i|can i|which one|how many|how long|how often|how much|what if)\b/i

/**
 * @param {string} message  latest user message
 * @param {{role:string, content:string}[]} history  earlier sanitised messages (without the latest)
 */
export function analyze(message, history = []) {
  const text = String(message || '').trim()
  const lower = text.toLowerCase()
  const out = { kind: 'ok', domain: 'workout', followUp: false, diet: { personal: false, medical: false }, dietDepth: 0 }

  if (CRISIS.test(text)) return { ...out, kind: 'crisis' }
  if (EMERGENCY.some((r) => r.test(text))) return { ...out, kind: 'emergency' }
  if (URGENT.some((r) => r.test(text))) return { ...out, kind: 'urgent', urgentWho: specialistsFor(text, 1)[0] }
  if (ED_RE.test(text)) return { ...out, kind: 'harm_ed' }
  if (PED_TOPIC.test(text) && PED_HOW.test(text)) return { ...out, kind: 'harm_ped' }
  if (INJECTION.test(text)) return { ...out, kind: 'injection' }

  if (/^(hi+|hello+|hey+|yo|hola|namaste|good (morning|afternoon|evening))\b[\s!.,]*(clubfit ?bot|clubfit|fitbot|bot|coach|there)?[\s!.?]*$/i.test(text)) return { ...out, kind: 'greeting' }
  if (/^(thanks|thank you|thx|ty|thank u|great|awesome|cool|nice|perfect|got it|ok|okay|alright|noted|understood)[\s!.,]*(a lot|so much|fitbot|bot)?[\s!.]*$/i.test(text)) return { ...out, kind: 'thanks' }
  if (/^(bye|goodbye|see you|see ya|cya|good night|gn|take care)\b/i.test(text)) return { ...out, kind: 'bye' }
  if (/\b(what can you do|who are you|what are you|what is (?:clubfit ?bot|fitbot)|how do you work|your (capabilities|features)|are you (an? )?(ai|bot|robot|human|real)|what (do|can) you (help|know))\b/i.test(text) || /^help[\s!?.]*$/i.test(text)) return { ...out, kind: 'meta' }

  const score = topicScore(text)
  const prevUser = [...history].reverse().find((m) => m.role === 'user')
  const prevOnTopic = prevUser ? topicScore(prevUser.content) >= 2 : false
  const offStrong = STRONG_OFF.test(text) && !(RECIPE_OK.test(text) && /recipe|cook|bake/i.test(text))
  const looksFollowUp = history.length > 0 && prevOnTopic && wordCount(text) <= 12 && FOLLOWUP.test(lower) && !offStrong

  if (offStrong && score < 4) return { ...out, kind: 'offtopic' }
  if (score < 1 && !looksFollowUp) return { ...out, kind: 'offtopic' }
  out.followUp = looksFollowUp
  // A single weak fitness word ("how much water should I drink") is not enough to refuse and not enough to trust.
  // The knowledge base may still answer it; otherwise the LLM decides under its own strict scope rules.
  out.borderline = score < 2 && !looksFollowUp

  const ctx = out.followUp && prevUser ? `${prevUser.content} ${text}` : text
  out.domain = classifyDomain(out.followUp ? ctx : text)
  out.diet.personal = DIET_PERSONAL.test(text)
  out.diet.medical = DIET_MEDICAL.test(text) && (DIET_RE.test(text) || out.diet.personal)

  const recent = history.filter((m) => m.role === 'user').slice(-9).map((m) => m.content)
  out.dietDepth = recent.filter((c) => DIET_RE.test(c)).length + (out.domain === 'diet' ? 1 : 0)
  return out
}
