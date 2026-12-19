import { Router } from 'express'
import WhatsAppMessage from '../models/WhatsAppMessage.js'
import { protect, authorize, requireDeveloper } from '../middleware/auth.js'
import { permit } from '../services/permissions.service.js'
import Gym from '../models/Gym.js'
import { getGymStatus, getTemplateSetup, sendTestTemplate, getWalletBalance } from '../services/whatsapp.service.js'
import { WA_TEMPLATE_CATALOG, renderTemplate, isValidTemplateId } from '../utils/whatsappTemplates.js'
import { WA_TYPES } from '../utils/whatsapp.js'

const router = Router()

// GET /api/whatsapp/status — is it set up, which templates are ready, how many members have opted in
router.get('/status', protect, authorize('owner', 'manager'), async (req, res, next) => {
  try { res.json(await getGymStatus(req.gymId)) } catch (err) { next(err) }
})

// GET /api/whatsapp/wallet-balance — Gupshup account balance (Settings → WhatsApp, and the
// low-balance dashboard banner). Owner, manager, and the developer login (role 'owner' — see
// middleware/auth.js) can all see this.
router.get('/wallet-balance', protect, permit('settings.view'), async (req, res, next) => {
  try {
    const { detail, ...result } = await getWalletBalance({ fresh: req.query.fresh === 'true' })
    // The technical reason (URL tried, what Gupshup said) is for the developer login only — the owner and
    // managers just get the plain-language message.
    res.json(req.user?.isDeveloper && detail ? { ...result, detail } : result)
  } catch (err) { next(err) }
})

// GET /api/whatsapp/messages?limit=20 — recent sends with their delivery state
router.get('/messages', protect, authorize('owner', 'manager'), async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20))
    const rows = await WhatsAppMessage.find({ gymId: req.gymId })
      .sort({ createdAt: -1 }).limit(limit)
      .select('type status error createdAt memberId to')
      .populate('memberId', 'name')
      .lean()
    // Show only the last 4 digits of the number — staff know who it is from the name.
    res.json(rows.map(({ to, ...r }) => ({ ...r, toLast4: String(to).slice(-4) })))
  } catch (err) { next(err) }
})

// Template setup (GET/PUT /templates, POST /templates/:type/test) is DEVELOPER-ONLY: submitting templates to Gupshup and
// saving their IDs is a one-off technical step, so the owner/managers never see it.
// GET /api/whatsapp/templates — the sample templates (wording, parameters, sample values) plus
// whether each one has a template ID yet, and where that ID comes from.
router.get('/templates', protect, requireDeveloper, async (req, res, next) => {
  try {
    const setup = await getTemplateSetup(req.gymId)
    res.json({
      templates: WA_TEMPLATE_CATALOG.map((t) => ({ ...t, preview: renderTemplate(t), ...setup[t.type] })),
    })
  } catch (err) { next(err) }
})

// PUT /api/whatsapp/templates — owner: { templates: { renewal: 'id', birthday: '', … } }. An empty value clears the
// dashboard ID (the server's GUPSHUP_TPL_* variable, if any, is used again).
router.put('/templates', protect, requireDeveloper, async (req, res, next) => {
  try {
    const incoming = req.body?.templates
    if (!incoming || typeof incoming !== 'object') return res.status(400).json({ message: 'templates required' })
    const $set = {}
    for (const type of WA_TYPES) {
      if (incoming[type] === undefined) continue
      if (!isValidTemplateId(incoming[type])) return res.status(400).json({ message: 'A template ID can only contain letters, numbers, dashes and underscores.' })
      $set[`settings.whatsapp.templates.${type}`] = incoming[type].trim()
    }
    if (!Object.keys($set).length) return res.status(400).json({ message: 'Nothing to update' })
    await Gym.updateOne({ _id: req.gymId }, { $set })
    const setup = await getTemplateSetup(req.gymId)
    res.json({ templates: setup })
  } catch (err) { next(err) }
})

// POST /api/whatsapp/templates/:type/test — owner: send this template, with its sample values, to { phone }.
router.post('/templates/:type/test', protect, requireDeveloper, async (req, res, next) => {
  try {
    const entry = WA_TEMPLATE_CATALOG.find((t) => t.type === req.params.type)
    if (!entry) return res.status(404).json({ message: 'Unknown template' })
    const result = await sendTestTemplate({
      gymId: req.gymId, type: entry.type, phone: req.body?.phone,
      params: entry.params.map((p) => p.sample),
    })
    if (!result.ok) return res.status(400).json({ message: result.error })
    res.json({ message: 'Test message sent' })
  } catch (err) { next(err) }
})

export default router
