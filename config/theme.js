/**
 * CLUBFIT THEME — colours the SERVER needs (emails, default brand colour).
 *
 * Email clients can't read CSS variables, so these are plain hex values. Keep them in sync
 * with the apps' theme files when you re-theme:
 *   admin-dashboard/src/theme/theme.css   and   member-portal/src/theme.css
 * See THEME.md at the project root for the full checklist.
 */
export const THEME = {
  accent:   '#1D95A5',   // brand teal — buttons & header bands in emails, default Gym "brand colour"
  onAccent: '#0A1A1D',   // text placed on the accent colour
}
