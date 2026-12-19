/**
 * The WhatsApp message templates CLUBFIT sends — one per kind (see WA_TYPES in utils/whatsapp.js).
 *
 * WhatsApp only delivers business-initiated messages that use a template Meta has approved, and the
 * wording is fixed at approval time. So these are SAMPLES: the exact text and parameter order to submit
 * to Gupshup / Meta. After approval, the template's ID is saved in Settings → WhatsApp → Message
 * templates (or in the GUPSHUP_TPL_* env variables). Changing the wording here changes only what the
 * dashboard shows — the live message is whatever was approved. Keep the {{n}} order identical to what
 * services/whatsapp.service.js sends.
 *
 * Pure data + helpers: no database, no network (tested by scripts/testWhatsapp.js).
 */
export const WA_TEMPLATE_CATALOG = [
  {
    type: 'renewal', title: 'Membership renewal reminder', category: 'Utility',
    when: '3 days before a membership expires (daily 9 AM IST job).',
    body: 'Hi {{1}}, your membership at {{2}} expires in {{3}} days (on {{4}}). Renew at the front desk or in the member app to keep your access. Reply STOP to opt out of WhatsApp updates.',
    params: [
      { name: 'Member name', sample: 'Rahul' }, { name: 'Gym name', sample: 'CLUBFIT' },
      { name: 'Days left', sample: '3' }, { name: 'Expiry date', sample: '2 Dec 2026' },
    ],
  },
  {
    type: 'birthday', title: 'Birthday greeting', category: 'Marketing',
    when: 'On the member’s birthday (8 AM IST job).',
    body: 'Happy Birthday, {{1}}! 🎂 Wishing you strength and good health from all of us at {{2}}. Reply STOP to opt out of WhatsApp updates.',
    params: [{ name: 'Member name', sample: 'Priya' }, { name: 'Gym name', sample: 'CLUBFIT' }],
  },
  {
    type: 'invoice', title: 'Payment receipt', category: 'Utility',
    when: 'When an invoice is paid — one per invoice.',
    body: 'Hi {{1}}, we\'ve received your payment at {{2}}. Invoice {{3}} for {{4}}: ₹{{5}}. View or download it any time here: {{6}}. Reply STOP to opt out of WhatsApp updates.',
    params: [
      { name: 'Member name', sample: 'Rahul' }, { name: 'Gym name', sample: 'CLUBFIT' },
      { name: 'Invoice number', sample: 'INV-0042' }, { name: 'Plan', sample: '3 Month Membership' },
      { name: 'Amount (no ₹)', sample: '4,500' }, { name: 'Link to the member app', sample: 'https://app.example.com/billing' },
    ],
  },
  {
    type: 'announcement', title: 'Important announcement', category: 'Utility / Marketing',
    when: 'Only announcements ticked “Important” in Engage.',
    body: 'Hi {{1}}, important update from {{2}} - {{3}}: {{4}} Reply STOP to opt out of WhatsApp updates.',
    params: [
      { name: 'Member name', sample: 'Rahul' }, { name: 'Gym name', sample: 'CLUBFIT' },
      { name: 'Announcement title', sample: 'Holiday timings' }, { name: 'Announcement message', sample: 'The gym is open 6 AM to 12 noon on Sunday.' },
    ],
  },
  {
    type: 'welcome', title: 'Welcome after enrolment', category: 'Utility',
    when: 'Right after enrolment, for members who agreed to WhatsApp at the desk.',
    body: 'Welcome to {{2}}, {{1}}! 💪 Your {{3}} membership is active until {{4}}. Reply STOP to opt out of WhatsApp updates.',
    params: [
      { name: 'Member name', sample: 'Rahul' }, { name: 'Gym name', sample: 'CLUBFIT' },
      { name: 'Plan', sample: '3 Month Membership' }, { name: 'Valid until', sample: '2 Mar 2027' },
    ],
  },
]

/** The template text with every {{n}} replaced by `values[n-1]` (the sample values by default). */
export function renderTemplate(entry, values = entry.params.map((p) => p.sample)) {
  return entry.body.replace(/\{\{(\d+)\}\}/g, (_, n) => values[Number(n) - 1] ?? `{{${n}}}`)
}

/** Template IDs saved from the dashboard: letters, digits, dashes, underscores; empty clears it. */
export const isValidTemplateId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{0,100}$/.test(v.trim())
