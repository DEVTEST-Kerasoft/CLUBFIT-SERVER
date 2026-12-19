import { Router } from 'express'
import crypto from 'crypto'
import { handleGupshupEvent } from '../services/whatsapp.service.js'

const router = Router()

/**
 * Gupshup callback URL:  POST <API_URL>/api/webhooks/gupshup?token=<GUPSHUP_WEBHOOK_TOKEN>
 * Receives delivery receipts (sent / delivered / read / failed) and the replies members
 * send back on WhatsApp — which is how "STOP" / "START" are honoured.
 *
 * Gupshup doesn't sign its callbacks, so the URL itself carries a secret token. Without
 * GUPSHUP_WEBHOOK_TOKEN set the endpoint refuses everything: an open endpoint would let
 * anyone on the internet opt members in or out.
 *
 * Always answers 200 once the token checks out — even if processing hits a problem —
 * so Gupshup doesn't retry a bad event forever. Mounted before the body-parser and
 * rate limiter in app.js (see there).
 */

function tokenMatches(given) {
  const expected = process.env.GUPSHUP_WEBHOOK_TOKEN
  if (!expected || typeof given !== 'string') return false
  // Hash both sides so timingSafeEqual gets equal-length buffers whatever was sent.
  const a = crypto.createHash('sha256').update(given).digest()
  const b = crypto.createHash('sha256').update(expected).digest()
  return crypto.timingSafeEqual(a, b)
}

// Gupshup may probe the URL when it is saved in the console.
router.get('/', (req, res) => {
  if (!tokenMatches(req.query.token)) return res.sendStatus(401)
  res.json({ ok: true })
})

router.post('/', async (req, res) => {
  if (!process.env.GUPSHUP_WEBHOOK_TOKEN) return res.status(503).json({ message: 'Webhook token not configured' })
  if (!tokenMatches(req.query.token)) return res.sendStatus(401)

  const result = await handleGupshupEvent(req.body)
  if (process.env.NODE_ENV !== 'production') console.log('[WhatsApp webhook]', req.body?.type, JSON.stringify(result))
  res.json({ ok: true })
})

export default router
