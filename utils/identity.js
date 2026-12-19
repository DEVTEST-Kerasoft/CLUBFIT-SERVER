/**
 * Canonical forms used to decide "is this the same phone / email?".
 * The original text is always kept as typed; these keys exist only for comparison
 * and for the database's unique indexes.
 */

export const digitsOf = (v) => String(v ?? '').replace(/\D/g, '')

/** Phone → last 10 digits, so "+91 98765 43210", "098765-43210" and "9876543210" are one number. */
export function phoneKey(phone) {
  const d = digitsOf(phone)
  return d.length > 10 ? d.slice(-10) : d
}

/** 7–15 digits (E.164 allows up to 15). Rejects "abc", "12", pasted junk. */
export function isValidPhone(phone) {
  const n = digitsOf(phone).length
  return n >= 7 && n <= 15
}

/** What staff must enter for a member's phone: exactly 10 digits — no spaces, dashes, "+91" or letters. */
export const isTenDigitPhone = (phone) => /^\d{10}$/.test(String(phone ?? '').trim())
export const PHONE_RULE_MESSAGE = 'Enter a valid 10-digit phone number — digits only, no spaces or symbols.'

/** Plain "name@domain.tld" shape check (no spaces, one @, a dot in the domain). */
export const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email ?? '').trim())
export const EMAIL_RULE_MESSAGE = 'Enter a valid email address, like name@example.com.'

/** Matches stored phone strings in ANY formatting that end with these digits — for older rows that have no phoneKey yet. */
export function phoneRegex(key) {
  return new RegExp(`${String(key).split('').join('\\D*')}\\D*$`)
}

/**
 * Email → comparison key. Lower-case, ignores "+tag" (name+gym@x.com delivers to name@x.com)
 * and, for Gmail, dots in the name and the googlemail.com alias — all of which reach the same inbox.
 */
export function emailKey(email) {
  const e = String(email ?? '').trim().toLowerCase()
  const at = e.lastIndexOf('@')
  if (at < 1) return e
  let local = e.slice(0, at).split('+')[0]
  let domain = e.slice(at + 1)
  if (domain === 'googlemail.com') domain = 'gmail.com'
  if (domain === 'gmail.com') local = local.replace(/\./g, '')
  return local ? `${local}@${domain}` : e
}
