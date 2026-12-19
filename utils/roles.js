/**
 * A staff member has one primary `role` and may also have a `secondaryRole` (e.g. trainer + receptionist).
 * What they may do is the UNION of both roles. These helpers keep every "is this person a …?" check in one place.
 * Pure functions; no database.
 */
export const ASSIGNABLE_ROLES = ['manager', 'trainer', 'receptionist']

/** [primary, secondary] without blanks. */
export const rolesOf = (user) => [user?.role, user?.secondaryRole].filter(Boolean)

export const hasRole = (user, role) => rolesOf(user).includes(role)
export const hasAnyRole = (user, roles) => rolesOf(user).some((r) => roles.includes(r))

/**
 * A trainer who only sees their own clients/sessions: has the trainer role but is not an owner or manager
 * (a manager + trainer keeps the manager's wider view).
 */
export const isScopedTrainer = (user) => hasRole(user, 'trainer') && !hasAnyRole(user, ['owner', 'manager'])

/** Mongo filter matching users who hold `role` as primary OR secondary role. */
export const withRole = (role) => ({ $or: [{ role }, { secondaryRole: role }] })

/** Checks a requested secondary role for the given primary role. Returns an error message, or null when fine. */
export function secondaryRoleError(primary, secondary) {
  if (secondary === undefined || secondary === null || secondary === '') return null
  if (primary === 'owner') return 'The owner already has every permission.'
  if (!ASSIGNABLE_ROLES.includes(secondary)) return 'Invalid second role.'
  if (secondary === primary) return 'The second role must be different from the main role.'
  return null
}
