/** GST rates a plan can use. 5% is the default (gym memberships, per the current GST rules). */
export const GST_RATES = [0, 5, 12, 18, 28]
export const DEFAULT_GST_RATE = 5

/**
 * Extract tax breakdown from a tax-inclusive price.
 *
 * @param {number} inclusivePrice  - The final price the member pays (GST included)
 * @param {number} taxRate         - GST percentage (default 5)
 * @returns {{ baseAmount, taxAmount, totalAmount }}
 *
 * Formula:
 *   baseAmount  = inclusivePrice / (1 + taxRate/100)
 *   taxAmount   = inclusivePrice - baseAmount
 *   totalAmount = inclusivePrice  (unchanged — what member actually pays)
 */
export function extractTax(inclusivePrice, taxRate = DEFAULT_GST_RATE) {
  const totalAmount = Math.round(inclusivePrice * 100) / 100
  const baseAmount  = Math.round((totalAmount / (1 + taxRate / 100)) * 100) / 100
  const taxAmount   = Math.round((totalAmount - baseAmount) * 100) / 100
  return { baseAmount, taxAmount, totalAmount }
}
