import { Router } from 'express'
import Article from '../models/Article.js'
import { protect, authorize } from '../middleware/auth.js'
import { uploadArticleMedia, ARTICLE_IMAGE_MAX_BYTES, handleUploadErrors } from '../middleware/upload.js'
import { uploadImageBuffer, uploadVideoBuffer, deleteAsset } from '../services/cloudinaryUpload.service.js'
import { containsRegex } from '../utils/search.js'
import { generateArticleDraft, LENGTHS } from '../services/articleAI.service.js'

const router = Router()
const CATEGORIES = ['workout', 'diet']
const MAX_BLOCKS = 60

// Only plain web links are accepted for external media / covers (no javascript:, data: etc.)
function cleanUrl(u) {
  const v = String(u ?? '').trim()
  return /^https?:\/\/[^\s]+$/i.test(v) ? v.slice(0, 2000) : ''
}

/** Validates and normalises what the editor sends. Returns { error } or { data }. */
function parseBody(body, { partial = false } = {}) {
  const out = {}
  if (!partial || body.title !== undefined) {
    const title = String(body.title ?? '').trim()
    if (!title) return { error: 'Please add a title.' }
    out.title = title.slice(0, 160)
  }
  if (!partial || body.category !== undefined) {
    if (!CATEGORIES.includes(body.category)) return { error: 'Choose Workout or Diet.' }
    out.category = body.category
  }
  if (body.summary !== undefined) out.summary = String(body.summary).trim().slice(0, 400)
  if (body.isPublished !== undefined) out.isPublished = body.isPublished === true || body.isPublished === 'true'

  if (body.coverUrl !== undefined) {
    const url = cleanUrl(body.coverUrl)
    if (body.coverUrl && !url) return { error: 'The cover image link must start with http:// or https://' }
    out.coverUrl = url
    out.coverSource = url && body.coverSource === 'upload' ? 'upload' : 'link'
    out.coverPublicId = url && out.coverSource === 'upload' ? String(body.coverPublicId || '') : ''
  }

  if (body.blocks !== undefined) {
    if (!Array.isArray(body.blocks)) return { error: 'Article content is invalid.' }
    if (body.blocks.length > MAX_BLOCKS) return { error: `An article can have at most ${MAX_BLOCKS} sections.` }
    const blocks = []
    for (const b of body.blocks) {
      if (b?.type === 'text') {
        const text = String(b.text ?? '').trim()
        if (text) blocks.push({ type: 'text', text: text.slice(0, 20000) })
      } else if (b?.type === 'image' || b?.type === 'video') {
        const url = cleanUrl(b.url)
        if (!url) return { error: `A ${b.type} section has no valid ${b.type === 'image' ? 'image' : 'video'} file or link.` }
        const upload = b.source === 'upload'
        blocks.push({
          type: b.type, url, source: upload ? 'upload' : 'link',
          publicId: upload ? String(b.publicId || '') : '',
          caption: String(b.caption ?? '').trim().slice(0, 200),
          duration: upload && b.type === 'video' ? Math.max(0, Number(b.duration) || 0) : 0,
        })
      }
    }
    out.blocks = blocks
  }
  return { data: out }
}

/** Every uploaded Cloudinary asset an article owns, as [{ publicId, resourceType }] */
function ownedAssets(a) {
  const list = []
  if (a.coverPublicId) list.push({ publicId: a.coverPublicId, resourceType: 'image' })
  for (const b of a.blocks || []) {
    if (b.source === 'upload' && b.publicId) list.push({ publicId: b.publicId, resourceType: b.type === 'video' ? 'video' : 'image' })
  }
  return list
}

// POST /api/articles/media — upload one image/video file; the editor then puts the returned link into the article
router.post('/media', protect, authorize('owner', 'manager', 'trainer'), handleUploadErrors(uploadArticleMedia), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'Choose an image or video file first.' })
    const isVideo = req.file.mimetype.startsWith('video/')
    if (!isVideo && req.file.size > ARTICLE_IMAGE_MAX_BYTES) return res.status(400).json({ message: 'Images must be under 5MB.' })
    if (isVideo) {
      const up = await uploadVideoBuffer(req.file.buffer, 'clubfit/articles', Infinity)
      return res.status(201).json({ type: 'video', url: up.url, publicId: up.publicId, duration: up.duration })
    }
    const up = await uploadImageBuffer(req.file.buffer, 'clubfit/articles')
    res.status(201).json({ type: 'image', url: up.url, publicId: up.publicId })
  } catch (err) { next(err) }
})

// DELETE /api/articles/media — drop an uploaded file the editor no longer wants (only clubfit/articles files)
router.post('/media/discard', protect, authorize('owner', 'manager', 'trainer'), async (req, res) => {
  const { publicId, type } = req.body || {}
  if (typeof publicId === 'string' && publicId.startsWith('clubfit/articles/')) deleteAsset(publicId, type === 'video' ? 'video' : 'image')
  res.json({ ok: true })
})

// Generating costs money, so each person gets a limited number per hour (kept in memory — resets on restart).
const GEN_LIMIT = 10
const GEN_WINDOW_MS = 60 * 60 * 1000
const genLog = new Map() // userId -> [timestamps]
function takeGenerationSlot(userId) {
  const now = Date.now()
  const recent = (genLog.get(String(userId)) || []).filter((t) => now - t < GEN_WINDOW_MS)
  if (recent.length >= GEN_LIMIT) { genLog.set(String(userId), recent); return false }
  recent.push(now)
  genLog.set(String(userId), recent)
  return true
}

// POST /api/articles/generate — drafts an article on a topic with the gym's AI model. Nothing is saved: the
// editor loads the draft (unpublished) so staff can edit it and add images / videos first.
// Body: { topic, category: 'workout'|'diet', length?: 'short'|'medium'|'long', notes? }
router.post('/generate', protect, authorize('owner', 'manager', 'trainer'), async (req, res, next) => {
  try {
    const topic = String(req.body.topic ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
    if (topic.length < 3) return res.status(400).json({ message: 'Tell the AI what the article should be about (a few words at least).' })
    if (!CATEGORIES.includes(req.body.category)) return res.status(400).json({ message: 'Choose Workout or Diet.' })
    const length = Object.keys(LENGTHS).includes(req.body.length) ? req.body.length : 'medium'
    const notes = String(req.body.notes ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)

    if (!takeGenerationSlot(req.user._id)) {
      return res.status(429).json({ message: `You\u2019ve generated ${GEN_LIMIT} articles in the last hour. Please try again a little later.` })
    }

    try {
      const draft = await generateArticleDraft({ topic, category: req.body.category, length, notes })
      res.json({ ...draft, category: req.body.category })
    } catch (err) {
      console.error('[articles] AI generation failed:', err.message)
      const configProblem = err.status === 503 || err.status === 400
      res.status(err.status === 504 ? 504 : configProblem ? 503 : 502).json({
        message: err.userMessage || (err.status === 504
          ? 'The AI took too long to write this. Please try again.'
          : 'The AI couldn\u2019t write the article just now. Please try again.'),
      })
    }
  } catch (err) { next(err) }
})

// GET /api/articles — staff list (drafts included); ?search= matches title / summary / author
router.get('/', protect, async (req, res, next) => {
  try {
    const { category, search } = req.query
    const filter = { gymId: req.gymId }
    if (CATEGORIES.includes(category)) filter.category = category
    const rx = containsRegex(search)
    if (rx) filter.$or = [{ title: rx }, { summary: rx }, { authorName: rx }]
    const articles = await Article.find(filter).select('-blocks').sort({ createdAt: -1 }).limit(300)
    res.json(articles)
  } catch (err) { next(err) }
})

router.get('/:id', protect, async (req, res, next) => {
  try {
    const a = await Article.findOne({ _id: req.params.id, gymId: req.gymId })
    if (!a) return res.status(404).json({ message: 'Article not found' })
    res.json(a)
  } catch (err) { next(err) }
})

router.post('/', protect, authorize('owner', 'manager', 'trainer'), async (req, res, next) => {
  try {
    const { error, data } = parseBody(req.body)
    if (error) return res.status(400).json({ message: error })
    const a = await Article.create({ ...data, gymId: req.gymId, authorId: req.user?._id, authorName: req.user?.name || '' })
    res.status(201).json(a)
  } catch (err) { next(err) }
})

router.patch('/:id', protect, authorize('owner', 'manager', 'trainer'), async (req, res, next) => {
  try {
    const { error, data } = parseBody(req.body, { partial: true })
    if (error) return res.status(400).json({ message: error })
    const a = await Article.findOne({ _id: req.params.id, gymId: req.gymId })
    if (!a) return res.status(404).json({ message: 'Article not found' })

    const before = ownedAssets(a)
    const wasPublished = a.isPublished
    Object.assign(a, data)
    if (data.isPublished && !wasPublished) a.publishedAt = new Date()
    await a.save()

    // Delete uploaded files that are no longer used by the article
    const keep = new Set(ownedAssets(a).map((x) => x.publicId))
    before.filter((x) => !keep.has(x.publicId)).forEach((x) => deleteAsset(x.publicId, x.resourceType))
    res.json(a)
  } catch (err) { next(err) }
})

router.delete('/:id', protect, authorize('owner', 'manager'), async (req, res, next) => {
  try {
    const a = await Article.findOneAndDelete({ _id: req.params.id, gymId: req.gymId })
    if (!a) return res.status(404).json({ message: 'Article not found' })
    ownedAssets(a).forEach((x) => deleteAsset(x.publicId, x.resourceType))
    res.json({ message: 'Article deleted' })
  } catch (err) { next(err) }
})

export default router
