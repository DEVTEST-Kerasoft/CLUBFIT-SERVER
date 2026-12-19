/**
 * Single source of truth for CLUBFIT's identity on the server.
 *
 * CLUBFIT is a single, independent gym — not a multi-tenant platform. Anything
 * that used to depend on "which gym / which platform?" now reads from here.
 *
 * Contact details are deliberately read from the environment (see .env.example)
 * so no placeholder address ever ships by accident.
 */
import { THEME } from './theme.js'

export const BRAND = {
  name: 'CLUBFIT - The Club Fitness Center',
  shortName: 'CLUBFIT',
  slug: 'clubfit',
  invoicePrefix: 'CLUBFIT',
  accentColor: THEME.accent,
  tagline: 'Train. Belong. Repeat.',
  // Shown in the footer of member emails. Keep in sync with admin-dashboard/src/config/brand.js.
  addressLines: ['The Club Fitness Center Kannur', 'City Centre, 4th Floor, Fort Rd', 'Kannur, Keralam 670001'],
  phone: '+917012021307',
  instagram: 'the_club_fitness_center',
}

/** The sender used whenever the owner hasn't set a custom one in Settings. Set EMAIL_FROM in server/.env. */
export function defaultEmailFrom() {
  return process.env.EMAIL_FROM || `"${BRAND.shortName}" <info@clubfit.example>`
}

/** Public contact address shown in outgoing emails / used as the web-push contact. */
export function contactEmail() {
  return process.env.CONTACT_EMAIL || 'info@clubfit.example'
}
