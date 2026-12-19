/**
 * One place that decides how people's names and email addresses are STORED. Wired into the Mongoose models
 * as setters (models/Member, Lead, User, MemberAuth, MemberWaiver), so it applies on every create and update
 * no matter which route, import or script writes the record — what is typed doesn't matter.
 *
 *   formatPersonName('  jOHN   mcdonald ')  → 'John Mcdonald'
 *   formatPersonName("priya o'neil-smith")   → "Priya O'Neil-Smith"
 *   formatPersonName('k. ravi kumar')        → 'K. Ravi Kumar'
 *   formatEmail('  Priya@Gmail.COM ')        → 'priya@gmail.com'
 *
 * Names: every word starts with a capital and the rest is lower case — first, middle and last name alike.
 * A capital also follows a hyphen, apostrophe or full stop, so "O'Neil", "Anne-Marie" and initials ("K.R.") come
 * out right. (The one trade-off of a fixed rule: a deliberately mixed-case name like "McDonald" becomes "Mcdonald".)
 */

// A letter that begins a word: start of text, or right after whitespace, hyphen, apostrophe (straight/curly) or full stop.
const WORD_START = /(^|[\s\-'’.])(\p{L})/gu

export function formatPersonName(value) {
  if (typeof value !== 'string') return value
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('en')
    .replace(WORD_START, (_, sep, ch) => sep + ch.toLocaleUpperCase('en'))
}

export function formatEmail(value) {
  if (typeof value !== 'string') return value
  return value.trim().toLowerCase()
}

/** A "From" / reply-to value: a plain address, or `Display Name <address>` — only the address part is lower-cased. */
export function formatSenderEmail(value) {
  if (typeof value !== 'string') return value
  const v = value.trim()
  const m = v.match(/^(.*?)<([^<>]+)>\s*$/)
  return m ? `${m[1].trim()} <${m[2].trim().toLowerCase()}>`.trim() : v.toLowerCase()
}

// Small words that stay lower case inside a heading ("Pull Up and Push Up"), unless they come first.
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'with'])

/**
 * How the NAME or TITLE of a thing is stored (plan, exercise, equipment, announcement, complaint subject…):
 * every word starts with a capital. Unlike person names the rest of each word is left exactly as typed, so
 * acronyms and brand spellings survive — "hiit cardio" → "Hiit Cardio" but "HIIT cardio" → "HIIT Cardio",
 * "TRX row" → "TRX Row", "3 months premium" → "3 Months Premium".
 *
 *   formatHeading('  full body   beginner ') → 'Full Body Beginner'
 *   formatHeading('pull up and push up')     → 'Pull Up and Push Up'
 */
export function formatHeading(value) {
  if (typeof value !== 'string') return value
  // Only a word that STARTS with a letter is touched: "21s" and "(bar)" stay exactly as typed.
  const capitalise = (w) => w.replace(/^\p{L}/u, (ch) => ch.toLocaleUpperCase('en'))
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : capitalise(w)))
    .join(' ')
}
