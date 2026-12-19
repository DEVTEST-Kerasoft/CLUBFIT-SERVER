import { Resend } from 'resend'
import { BRAND, defaultEmailFrom } from '../config/brand.js'
import {
  welcomeEmailHtml, invoiceEmailHtml, paymentLinkEmailHtml, backupReminderEmailHtml, renewalEmailHtml, leadAckEmailHtml,
  birthdayEmailHtml, passwordResetEmailHtml, testEmailHtml, announcementEmailHtml,
} from './emailTemplates.js'

/**
 * Email service — uses the Resend Node.js SDK (resend).
 * No SMTP, no ports, no transport. Just the Resend HTTPS API.
 *
 * Required env var:
 *   RESEND_API_KEY=re_xxxxxxxxxxxxxxxxxxxx
 *
 * Optional:
 *   EMAIL_FROM="CLUBFIT <info@yourdomain.com>"   ← default sender (must be on a domain verified in Resend)
 *
 * In development, if RESEND_API_KEY is not set, emails are logged
 * to the console instead of being sent.
 *
 * Resend rate-limits each team (2 requests/second by default), and the daily
 * cron jobs send emails in a loop, so every send goes through a small
 * sequential queue with a minimum gap, and a 429 is retried with backoff.
 */

let client = null

function getClient() {
  if (client) return client
  const key = process.env.RESEND_API_KEY
  if (!key) {
    console.warn('[email] RESEND_API_KEY not set — emails will be logged to console only')
    return null
  }
  client = new Resend(key)
  return client
}

// ── Throttle: one send at a time, at least MIN_GAP_MS apart ──────────────
const MIN_GAP_MS = Number(process.env.EMAIL_MIN_GAP_MS) || 600
const MAX_RETRIES = 3
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let queueTail = Promise.resolve()
function enqueue(task) {
  const run = queueTail.then(task, task)
  // Keep the chain alive regardless of outcome, and space out the next send.
  queueTail = run.then(() => sleep(MIN_GAP_MS), () => sleep(MIN_GAP_MS))
  return run
}

/**
 * Core send function.
 *
 * @param {object} opts
 * @param {string}  opts.to        - Recipient email
 * @param {string}  opts.subject
 * @param {string}  opts.html
 * @param {string}  [opts.text]    - Plain text version (optional)
 * @param {string}  [opts.from]    - Sender e.g. "CLUBFIT <billing@clubfit.in>" (domain must be verified in Resend).
 *                                   Falls back to EMAIL_FROM env var.
 * @param {string}  [opts.replyTo] - Optional reply-to address
 * @param {{filename:string, content:Buffer}[]} [opts.attachments] - Files to attach (e.g. the invoice PDF)
 */
export async function sendEmail({ to, subject, html, text, from, replyTo, attachments }) {
  if (!to) return   // silently skip — member has no email address

  const senderRaw = from || defaultEmailFrom()
  const resend = getClient()

  // Dev fallback — no API key
  if (!resend) {
    console.log('\n[email:dev] ─────────────────────────────────')
    console.log(`  From:    ${senderRaw}`)
    console.log(`  To:      ${to}`)
    console.log(`  Subject: ${subject}`)
    if (replyTo) console.log(`  Reply-to: ${replyTo}`)
    if (attachments?.length) console.log(`  Attachments: ${attachments.map((a) => `${a.filename} (${a.content?.length || 0} bytes)`).join(', ')}`)
    console.log('[email:dev] ─────────────────────────────────\n')
    return
  }

  const payload = {
    from: senderRaw,          // Resend accepts "Name <email>" or a plain address
    to: [to],
    subject,
    html,
    ...(text ? { text } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(attachments?.length ? { attachments } : {}),
  }

  return enqueue(async () => {
    let lastErr
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        // The Resend SDK does not throw on API errors — it returns { data, error }.
        const { data, error } = await resend.emails.send(payload)
        if (!error) {
          if (process.env.NODE_ENV !== 'production') {
            console.log(`[email] ✉️  ${senderRaw} → ${to} | ${subject} (id: ${data?.id})`)
          }
          return data
        }
        lastErr = error
        const rateLimited = error.statusCode === 429 || error.name === 'rate_limit_exceeded'
        if (!rateLimited || attempt === MAX_RETRIES) break
        await sleep(1000 * 2 ** attempt)   // 1s, 2s, 4s
      } catch (err) {
        // Network-level failure (DNS, timeout, etc.)
        lastErr = err
        if (attempt === MAX_RETRIES) break
        await sleep(1000 * 2 ** attempt)
      }
    }
    const detail = lastErr?.message || 'Unknown error'
    console.error(`[email] ❌ Failed to send to ${to}: ${detail}`)
    throw new Error(`Resend error: ${detail}`)
  })
}

/**
 * Member-facing emails. The HTML lives in ./emailTemplates.js (dark, red-accent, matching the
 * public website) — these functions just pick the subject and hand the result to sendEmail().
 *
 * MEMBER_PORTAL_URL (server/.env) adds an "Open the member app" button; CLIENT_URL adds a
 * "See membership pricing" link to the enquiry acknowledgement. Both are optional.
 */
const portalUrl = () => String(process.env.MEMBER_PORTAL_URL || '').trim().replace(/\/+$/, '') || undefined
const pricingUrl = () => {
  const base = String(process.env.CLIENT_URL || '').trim().replace(/\/+$/, '')
  return base ? `${base}/pricing` : undefined
}

// ── Welcome email ─────────────────────────────────────────────────────────
export async function sendWelcomeEmail({ to, gymName, memberName, planName, expiryDate, from, replyTo, logo, emailSignature, emailFooterText, welcomeEmailBody }) {
  await sendEmail({
    to, from, replyTo,
    subject: `Welcome to ${gymName}`,
    html: welcomeEmailHtml({
      gymName, memberName, planName, expiryDate, portalUrl: portalUrl(),
      logo, emailSignature, emailFooterText, welcomeEmailBody,
    }),
  })
}

// ── Invoice / receipt email ───────────────────────────────────────────────
export async function sendInvoiceEmail({
  to, gymName, memberName,
  invoiceNumber, planName,
  baseAmount, taxRate, taxAmount, totalAmount,
  paymentMethod, pdfUrl, attachments,
  from, replyTo, logo, emailSignature, emailFooterText, invoiceEmailBody,
}) {
  await sendEmail({
    to, from, replyTo, attachments,
    subject: `Receipt: Invoice ${invoiceNumber} from ${gymName}`,
    html: invoiceEmailHtml({
      gymName, memberName, invoiceNumber, planName,
      baseAmount, taxRate, taxAmount, totalAmount, paymentMethod, pdfUrl, pdfAttached: !!attachments?.length,
      logo, emailSignature, emailFooterText, invoiceEmailBody,
    }),
  })
}

// ── Payment link (sent by staff for an unpaid invoice) ────────────────────
export async function sendPaymentLinkEmail({
  to, gymName, memberName, invoiceNumber, planName, amountDue, totalAmount, paymentUrl,
  from, replyTo, logo, emailSignature, emailFooterText,
}) {
  await sendEmail({
    to, from, replyTo,
    subject: `Payment link: Invoice ${invoiceNumber} from ${gymName}`,
    html: paymentLinkEmailHtml({
      gymName, memberName, invoiceNumber, planName, amountDue, totalAmount, paymentUrl,
      logo, emailSignature, emailFooterText,
    }),
  })
}

// ── Backup reminder (owner / contact address) ─────────────────────────────
export async function sendBackupReminderEmail({ to, gymName, daysSince, lastBackupLabel, from, replyTo }) {
  const base = String(process.env.CLIENT_URL || '').trim().replace(/\/+$/, '')
  await sendEmail({
    to, from, replyTo,
    subject: daysSince == null ? `${gymName}: no backup has been taken yet` : `${gymName}: your last backup was ${daysSince} days ago`,
    html: backupReminderEmailHtml({ gymName, daysSince, lastBackupLabel, settingsUrl: base ? `${base}/dashboard/settings` : undefined }),
  })
}

// ── Renewal reminder ──────────────────────────────────────────────────────
export async function sendRenewalReminder({ to, memberName, gymName, expiryDate, daysLeft, from, replyTo, logo, emailSignature, emailFooterText, renewalEmailBody }) {
  await sendEmail({
    to, from, replyTo,
    subject: `Your ${gymName} membership expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`,
    html: renewalEmailHtml({
      gymName, memberName, expiryDate, daysLeft, portalUrl: portalUrl(),
      logo, emailSignature, emailFooterText, renewalEmailBody,
    }),
  })
}

// ── Lead acknowledgement (enquiry received) ──────────────────────────────
export async function sendLeadAckEmail({ to, name }) {
  await sendEmail({
    to,
    subject: `Thanks for reaching out to ${BRAND.shortName}`,
    html: leadAckEmailHtml({ name, pricingUrl: pricingUrl() }),
  })
}

// ── Birthday greeting ─────────────────────────────────────────────────────
export async function sendBirthdayEmail({ to, gymName, memberName, from, replyTo, logo, emailSignature, emailFooterText }) {
  await sendEmail({
    to, from, replyTo,
    subject: `Happy birthday, ${String(memberName || '').trim().split(/\s+/)[0] || 'from all of us'}`,
    html: birthdayEmailHtml({ gymName, memberName, logo, emailSignature, emailFooterText }),
  })
}

// ── Announcement ──────────────────────────────────────────────────────────
export async function sendAnnouncementEmail({ to, gymName, memberName, title, body, from, replyTo, logo, emailSignature, emailFooterText }) {
  await sendEmail({
    to, from, replyTo,
    subject: `${gymName}: ${title}`,
    html: announcementEmailHtml({ gymName, memberName, title, body, logo, emailSignature, emailFooterText }),
  })
}

// ── Staff password reset ──────────────────────────────────────────────────
export async function sendPasswordResetEmail({ to, gymName, resetUrl }) {
  await sendEmail({
    to,
    subject: `Reset your ${BRAND.shortName} password`,
    html: passwordResetEmailHtml({ gymName: gymName || BRAND.name, resetUrl }),
  })
}

// ── Test email (owner checks the sender works) ────────────────────────────
export async function sendTestEmail({ to, gymName, from, replyTo, logo, emailSignature, emailFooterText }) {
  await sendEmail({
    to, from, replyTo,
    subject: `Test email from ${gymName}`,
    html: testEmailHtml({ gymName, from, replyTo, to, logo, emailSignature, emailFooterText }),
  })
}
