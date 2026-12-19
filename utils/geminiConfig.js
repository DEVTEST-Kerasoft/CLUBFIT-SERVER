/**
 * Gemini "thinking" tokens are deducted from maxOutputTokens. Left unmanaged, a model can spend its
 * whole budget reasoning and return nothing visible. The knob differs by generation:
 *   Gemini 3.8+  -> thinkingConfig.thinkingLevel ('low' | 'medium' | 'high') — 'minimal' is NOT supported (400)
 *   Gemini 3.x   -> thinkingConfig.thinkingLevel ('minimal' | 'low' | ...)   (mixing with thinkingBudget is a 400)
 *   Gemini 2.5   -> thinkingConfig.thinkingBudget: 0 disables thinking
 *   Gemini 2.0/1.5 -> no thinking support, leave unset
 * Shared by the CLUBFIT Bot chat and the food scanner.
 */

/** Gemini 3.8 and later (3.8, 3.9, 3.10, 4.x…). */
const isGemini38Plus = (model) => {
  const m = /^gemini-(\d+)(?:\.(\d+))?/.exec(model || '')
  if (!m) return false
  const major = Number(m[1]), minor = Number(m[2] || 0)
  return major > 3 || (major === 3 && minor >= 8)
}

export function buildThinkingConfig(model) {
  if (isGemini38Plus(model)) return { thinkingLevel: 'low' }
  if (/^gemini-3/.test(model)) return { thinkingLevel: model.includes('pro') ? 'low' : 'minimal' }
  if (/^gemini-2\.5/.test(model)) return { thinkingBudget: 0 }
  return null
}

/** Gemini 3.8+ deprecates temperature / top_p / top_k — leave them out and let the model use its default. */
export const acceptsTemperature = (model) => !isGemini38Plus(model)

/** Gemini 3.8 always reasons a little (lowest level is 'low'), so give replies room beyond the visible answer. */
export const minOutputTokens = (model) => (isGemini38Plus(model) ? 2048 : 0)
