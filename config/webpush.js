import webpush from 'web-push'
import { contactEmail } from './brand.js'

const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    VAPID_SUBJECT || `mailto:${contactEmail()}`,
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY
  )
}

export default webpush
