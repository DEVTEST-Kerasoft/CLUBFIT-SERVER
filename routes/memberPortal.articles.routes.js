import { Router } from 'express'
import { memberProtect } from '../middleware/memberAuth.js'
import Article from '../models/Article.js'
import { containsRegex } from '../utils/search.js'

const router = Router()
router.use(memberProtect)

// GET /api/member-portal/articles — published articles (no body), newest first. ?category=workout|diet  ?search=
router.get('/', async (req, res, next) => {
  try {
    const { category, search } = req.query
    const filter = { gymId: req.gymId, isPublished: true }
    if (['workout', 'diet'].includes(category)) filter.category = category
    const rx = containsRegex(search)
    if (rx) filter.$or = [{ title: rx }, { summary: rx }]
    const articles = await Article.find(filter)
      .select('title category summary coverUrl readMinutes publishedAt createdAt')
      .sort({ publishedAt: -1, createdAt: -1 })
      .limit(200)
    res.json(articles)
  } catch (err) { next(err) }
})

// GET /api/member-portal/articles/new-count?since=<ISO date> — how many published articles are newer than `since`
// (all published articles when `since` is missing/invalid). Powers the header badge. Must stay above '/:id'.
router.get('/new-count', async (req, res, next) => {
  try {
    const filter = { gymId: req.gymId, isPublished: true }
    const since = new Date(req.query.since)
    if (req.query.since && !Number.isNaN(since.getTime())) filter.publishedAt = { $gt: since }
    res.json({ count: await Article.countDocuments(filter) })
  } catch (err) { next(err) }
})

// GET /api/member-portal/articles/:id — the full article
router.get('/:id', async (req, res, next) => {
  try {
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) return res.status(404).json({ message: 'Article not found' })
    const a = await Article.findOne({ _id: req.params.id, gymId: req.gymId, isPublished: true })
      .select('-coverPublicId -blocks.publicId')
    if (!a) return res.status(404).json({ message: 'Article not found' })
    res.json(a)
  } catch (err) { next(err) }
})

export default router
