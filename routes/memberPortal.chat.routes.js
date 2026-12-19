import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { memberProtect } from '../middleware/memberAuth.js'
import Member      from '../models/Member.js'
import WorkoutPlan from '../models/WorkoutPlan.js'
import DietPlan    from '../models/DietPlan.js'
import ChatUsage   from '../models/ChatUsage.js'
import { withUserMessage } from '../utils/errors.js'
import { istDateKey } from '../utils/dateIST.js'
import { respond, SUGGESTIONS } from '../services/fitbot/index.js'
import { generate, sanitizeMessages } from '../services/fitbot/llm.js'

const router = Router()

// All chat routes require member JWT
router.use(memberProtect)

// Per-member burst limit (the global limiter is per IP, and a whole gym shares one IP).
const chatLimiter = rateLimit({
  windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.memberId || 'anon'),
  handler: (_req, res) => res.status(429).json({ message: 'You\u2019re sending messages too fast. Please wait a moment.' }),
})

const DAILY_LLM_LIMIT = () => Number(process.env.FITBOT_DAILY_LLM_LIMIT) || 25

/** Atomically counts one LLM call for today; false once the member's daily budget is used up. */
async function reserveLlmCall(memberId, gymId) {
  const day = istDateKey(new Date())
  const bump = () => ChatUsage.findOneAndUpdate(
    { memberId, day }, { $inc: { llmCalls: 1 }, $setOnInsert: { gymId } }, { upsert: true, new: true },
  )
  let doc
  try { doc = await bump() } catch (err) {
    if (err.code !== 11000) throw err   // two first-of-the-day requests raced on the unique index
    doc = await bump()
  }
  return doc.llmCalls <= DAILY_LLM_LIMIT()
}

/** Member data used for personalised answers and the LLM prompt (loaded only when needed). */
async function loadMemberContext(memberId, gymId) {
  const [member, workoutPlans, dietPlans] = await Promise.all([
    Member.findById(memberId).populate('assignedTrainerId', 'name').select('name healthNotes assignedTrainerId').lean(),
    WorkoutPlan.find({ gymId, assignedTo: memberId, isActive: true }).select('name goal days').lean(),
    DietPlan.find({ gymId, assignedTo: memberId, isActive: true }).select('name goal targetCalories targetProtein').lean(),
  ])
  return {
    firstName: member?.name?.split(' ')[0] || '',
    trainerName: member?.assignedTrainerId?.name || '',
    healthNotes: member?.healthNotes || '',
    workoutPlans, dietPlans,
  }
}

/**
 * POST /api/member-portal/chat
 * Body: { messages: [{ role: 'user'|'assistant', content }] }  (full history, last item = the new question)
 * Reply: { reply, source }   source: kb | calc | local | guard | llm | kb-fallback | kb-budget
 *
 * CLUBFIT Bot only answers fitness questions. Most are answered from the built-in knowledge base for free;
 * the LLM (AI_PROVIDER) is called only when the knowledge base has no confident answer.
 * See services/fitbot/ for the guard, matcher, knowledge base and LLM adapter.
 */
router.post('/', chatLimiter, async (req, res, next) => {
  try {
    const messages = sanitizeMessages(req.body?.messages)
    if (!messages.length) return res.status(400).json({ message: 'messages array required' })

    let ctx
    const out = await respond({
      messages,
      deps: {
        loadMemberContext: () => (ctx ||= loadMemberContext(req.memberId, req.gymId)),
        reserveLlmCall: () => reserveLlmCall(req.memberId, req.gymId),
        generate,
      },
    })
    res.json({ reply: out.reply, source: out.source })
  } catch (err) {
    console.error('[CLUBFIT Bot]', err.message)
    // The provider's own error text (keys, quotas, model names) is for logs/dev only.
    next(withUserMessage(err, err.userMessage || 'The AI coach couldn\u2019t reply right now. Please try again in a moment.', err.status || 502))
  }
})

/** GET /api/member-portal/chat/suggestions — quick-start prompts that the knowledge base answers instantly. */
router.get('/suggestions', (_req, res) => {
  res.json(SUGGESTIONS.slice(0, 6))
})

export default router
