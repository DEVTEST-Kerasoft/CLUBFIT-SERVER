// Email on/off switches per kind of automatic message (Settings → WhatsApp / Email notifications).
// A gym that never touched them has every kind on.
export const EMAIL_KINDS = ['renewal', 'birthday', 'invoice', 'announcement', 'welcome']

/** `emailNotifications` is gym.settings.emailNotifications (may be undefined or a Mongoose subdocument). */
export function emailKindOn(emailNotifications, kind) {
  return emailNotifications?.[kind] !== false
}
