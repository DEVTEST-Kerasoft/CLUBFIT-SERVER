import crypto from 'node:crypto'

/**
 * Authenticator-app codes (TOTP, RFC 6238): the 6-digit codes in Google Authenticator, Microsoft Authenticator,
 * Authy, 1Password, etc. HMAC-SHA1, 30-second steps. Pure functions, no database, no network.
 */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(buf) {
  let bits = 0, value = 0, out = ''
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[\s=-]/g, '')
  let bits = 0, value = 0
  const out = []
  for (const ch of clean) {
    const i = B32.indexOf(ch)
    if (i < 0) throw new Error('Invalid base32')
    value = (value << 5) | i; bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(out)
}

/** A new random secret (160 bits, as authenticator apps expect), base32. */
export const generateTotpSecret = () => base32Encode(crypto.randomBytes(20))

export function hotp(secretBuf, counter, digits = 6) {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(counter))
  const h = crypto.createHmac('sha1', secretBuf).update(msg).digest()
  const off = h[h.length - 1] & 0xf
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]
  return String(bin % 10 ** digits).padStart(digits, '0')
}

export const totpStep = (now = Date.now(), period = 30) => Math.floor(now / 1000 / period)
export const totpCode = (secretB32, now = Date.now(), { period = 30, digits = 6 } = {}) =>
  hotp(base32Decode(secretB32), totpStep(now, period), digits)

/**
 * Checks a typed code. Accepts the current 30-second step and one either side (clock drift), but never a step that
 * has already been used (`lastStep`), so a code can't be replayed. Resolves { ok, step }.
 */
export function verifyTotp(secretB32, code, { now = Date.now(), window = 1, lastStep = 0, period = 30, digits = 6 } = {}) {
  const typed = String(code ?? '').replace(/\s/g, '')
  if (!new RegExp(`^\\d{${digits}}$`).test(typed)) return { ok: false }
  const secret = base32Decode(secretB32)
  const cur = totpStep(now, period)
  let matched = null
  for (let s = cur - window; s <= cur + window; s++) {
    const expected = hotp(secret, s, digits)
    // compare every candidate (no early exit) in constant time
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(typed)) && matched === null) matched = s
  }
  if (matched === null || matched <= lastStep) return { ok: false }
  return { ok: true, step: matched }
}

/** The otpauth:// link an authenticator app reads from a QR code. */
export const otpauthUri = ({ secret, account, issuer }) =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
