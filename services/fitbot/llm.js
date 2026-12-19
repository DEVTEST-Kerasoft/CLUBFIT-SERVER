import { devOr } from '../../utils/errors.js'
import { buildThinkingConfig, acceptsTemperature, minOutputTokens } from '../../utils/geminiConfig.js'

/**
 * Provider adapter for the CLUBFIT Bot LLM fallback. Supports OpenAI, Anthropic and Gemini (AI_PROVIDER).
 * Messages are expected to be sanitised already (roles user/assistant only, alternating, last = user).
 */
const TIMEOUT_MS = Number(process.env.FITBOT_LLM_TIMEOUT_MS) || 25000
const MAX_TOKENS = Number(process.env.FITBOT_MAX_TOKENS) || 600

function fail(message, status = 502, userMessage) {
  const err = new Error(message)
  err.status = status
  if (userMessage) err.userMessage = userMessage
  return err
}

async function post(url, headers, body, label, timeoutMs = TIMEOUT_MS) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal })
    if (!res.ok) {
      const e = await res.json().catch(() => ({}))
      throw fail(e.error?.message || `${label} API error (${res.status})`, 502)
    }
    return await res.json()
  } catch (err) {
    if (err.name === 'AbortError') throw fail(`${label} request timed out`, 504)
    throw err
  } finally { clearTimeout(timer) }
}

/**
 * `maxTokens`, `timeoutMs` and `temperature` default to the short-chat values; callers that write longer
 * text (e.g. the admin article generator) pass bigger ones.
 */
export async function generate({ system, messages, maxTokens = MAX_TOKENS, timeoutMs = TIMEOUT_MS, temperature = 0.4 }) {
  const provider = (process.env.AI_PROVIDER || 'gemini').toLowerCase()

  if (provider === 'openai') {
    if (!process.env.OPENAI_API_KEY) throw fail('OPENAI_API_KEY not set', 503, devOr('AI service not configured. Set OPENAI_API_KEY in server/.env', 'The AI coach is temporarily unavailable. Please try again later.'))
    const data = await post('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, {
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini', max_tokens: maxTokens, temperature,
      messages: [{ role: 'system', content: system }, ...messages],
    }, 'OpenAI', timeoutMs)
    return data.choices?.[0]?.message?.content
  }

  if (provider === 'anthropic') {
    if (!process.env.ANTHROPIC_API_KEY) throw fail('ANTHROPIC_API_KEY not set', 503, devOr('AI service not configured. Set ANTHROPIC_API_KEY in server/.env', 'The AI coach is temporarily unavailable. Please try again later.'))
    const data = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, {
      model: process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001', max_tokens: maxTokens, temperature, system, messages,
    }, 'Anthropic', timeoutMs)
    return data.content?.[0]?.text
  }

  if (provider === 'gemini') {
    if (!process.env.GEMINI_API_KEY) throw fail('GEMINI_API_KEY not set', 503, devOr('AI service not configured. Set GEMINI_API_KEY in server/.env', 'The AI coach is temporarily unavailable. Please try again later.'))
    const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash'
    const generationConfig = { maxOutputTokens: Math.max(maxTokens, minOutputTokens(model)) }
    if (acceptsTemperature(model)) generationConfig.temperature = temperature
    const thinking = buildThinkingConfig(model)
    if (thinking) generationConfig.thinkingConfig = thinking
    // API key goes in a header, not the URL, so it can't leak into proxy or access logs.
    const data = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': process.env.GEMINI_API_KEY }, {
      system_instruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig,
    }, 'Gemini', timeoutMs)
    return data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('')
  }

  throw fail(`Unknown AI_PROVIDER: ${provider}`, 400, devOr(`Unknown AI_PROVIDER: ${provider}. Use 'openai', 'anthropic' or 'gemini'`, 'The AI coach is temporarily unavailable. Please try again later.'))
}

/**
 * Conversation hygiene before anything reaches a provider: only user/assistant roles (a client must never be
 * able to inject a "system" message), bounded length, alternating turns, starting and ending with the user.
 */
export function sanitizeMessages(raw, { maxMessages = 12, maxChars = 1000 } = {}) {
  if (!Array.isArray(raw)) return []
  const cleaned = []
  for (const m of raw.slice(-maxMessages * 2)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue
    const content = m.content.replace(/\u0000/g, '').trim().slice(0, maxChars)
    if (!content) continue
    const last = cleaned[cleaned.length - 1]
    if (last && last.role === m.role) last.content += `\n${content}`
    else cleaned.push({ role: m.role, content })
  }
  while (cleaned.length && cleaned[0].role !== 'user') cleaned.shift()
  while (cleaned.length && cleaned[cleaned.length - 1].role !== 'user') cleaned.pop()
  return cleaned.slice(-maxMessages)
}
