/**
 * "This month" as the dashboard tiles understand it. The dashboard totals AND the filtered lists the tiles
 * open (Billing → paid this month, Members → new this month) both use this one function, so the number on a
 * tile always equals the number of rows you land on.
 */
export const startOfThisMonth = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), 1)

/** Invoice statuses where money is still owed — "pending payments, including partials". */
export const OUTSTANDING_STATUSES = ['pending', 'partial', 'overdue']
