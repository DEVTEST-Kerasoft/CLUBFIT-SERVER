import { Router } from 'express'
import { memberProtect } from '../middleware/memberAuth.js'
import { crowdForecast } from '../services/finance.service.js'

const router = Router()
router.get('/crowd', memberProtect, (req, res, next) =>
  crowdForecast(req.gymId).then((d) => res.json(d)).catch(next))
export default router
