/**
 * Maps body parts / conditions mentioned in a message to the kind of doctor worth seeing.
 * Used to build the "I'm an AI, not a doctor" footer on injury and health answers.
 * Order matters: first match for a pattern wins, and up to 2 distinct suggestions are shown.
 */
const RULES = [
  { re: /\b(chest pain|heart|palpitation|blood pressure|bp\b|hypertension|cholesterol)\b/i, who: 'a cardiologist or general physician' },
  { re: /\b(asthma|wheez|breathless|short of breath|lung)\b/i, who: 'a pulmonologist or general physician' },
  { re: /\b(diabet|blood sugar|thyroid|pcos|hormon|testosterone)\b/i, who: 'an endocrinologist or diabetologist' },
  { re: /\b(pregnan|postpartum|post partum|diastasis|pelvic floor|period|menstrual|menopause)\b/i, who: 'a gynaecologist (plus a pelvic-floor physiotherapist where relevant)' },
  { re: /\b(kidney|urine|urinary)\b/i, who: 'a general physician or nephrologist' },
  { re: /\b(stomach|gut|acidity|acid reflux|ibs|bloating|constipation|digestion)\b/i, who: 'a gastroenterologist or general physician' },
  { re: /\b(hernia|groin bulge)\b/i, who: 'a general surgeon' },
  { re: /\b(eating disorder|anorexia|bulimia|binge|purge)\b/i, who: 'a psychiatrist or psychologist, together with a registered dietitian' },
  { re: /\b(numb|tingl|nerve|sciatica|pins and needles|carpal)\b/i, who: 'a neurologist or orthopaedic/spine specialist' },
  { re: /\b(back|spine|spinal|disc|lumbar|slipped)\b/i, who: 'an orthopaedic/spine specialist, physiatrist or physiotherapist' },
  { re: /\b(neck|cervical)\b/i, who: 'an orthopaedic/spine specialist or physiotherapist' },
  { re: /\b(knee|acl|mcl|meniscus|kneecap|patella|it band|iliotibial)\b/i, who: 'an orthopaedic doctor (sports medicine) or physiotherapist' },
  { re: /\b(shoulder|rotator|collarbone|clavicle)\b/i, who: 'an orthopaedic shoulder or sports-medicine specialist' },
  { re: /\b(elbow|tennis elbow|golfer)\b/i, who: 'an orthopaedic or sports-medicine doctor' },
  { re: /\b(wrist|hand|finger|thumb)\b/i, who: 'an orthopaedic hand specialist' },
  { re: /\b(hip|groin|glute|pelvis|hamstring|quad|thigh)\b/i, who: 'an orthopaedic or sports-medicine doctor, or a physiotherapist' },
  { re: /\b(ankle|achilles|foot|feet|heel|plantar|shin|calf|toe)\b/i, who: 'an orthopaedic foot and ankle specialist, sports-medicine doctor or podiatrist' },
  { re: /\b(dizz|faint|blackout|lightheaded)\b/i, who: 'a general physician (a cardiologist if it is heart-related)' },
  { re: /\b(muscle|strain|sprain|tear|pulled|joint|tendon|ligament|fracture|bone|injur)\b/i, who: 'an orthopaedic or sports-medicine doctor, or a physiotherapist' },
  { re: /\b(diet|nutrition|meal plan|allerg|intolerance)\b/i, who: 'a registered dietitian' },
]

const DEFAULT_WHO = 'a general physician or sports-medicine doctor'

/** @returns {string[]} up to `max` distinct specialist suggestions for the text. */
export function specialistsFor(text, max = 2) {
  const out = []
  for (const r of RULES) {
    if (r.re.test(text) && !out.includes(r.who)) out.push(r.who)
    if (out.length >= max) break
  }
  return out.length ? out : [DEFAULT_WHO]
}

export const AI_NOT_DOCTOR_MARKER = 'not a doctor'

/** Footer for injury / medical-ish answers. `context` is the user's message plus the matched entry's text. */
export function injuryFooter(context) {
  const who = specialistsFor(context).join(' or ')
  return `⚠️ I'm an AI fitness assistant, ${AI_NOT_DOCTOR_MARKER}, and I can't diagnose injuries. If pain is sharp, follows a fall or twist, comes with swelling, numbness or weakness, or doesn't settle in a week or two, please see ${who}.`
}

export function healthFooter(context) {
  const who = specialistsFor(context).join(' or ')
  return `⚠️ I'm an AI assistant, ${AI_NOT_DOCTOR_MARKER}. If you have a medical condition, take medication or feel unwell, please check with ${who} before changing your routine.`
}

export const DIET_NUDGE = '🥗 For a plan tailored to you (health conditions, allergies, budget, preferences), please speak with your gym trainer or a registered dietitian.'
