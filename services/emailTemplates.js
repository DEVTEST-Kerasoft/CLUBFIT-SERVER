/**
 * CLUBFIT member emails (welcome + invoice) — dark, red-accent, matching the public website.
 *
 * Email clients ignore most modern CSS, so everything here is table-based with inline styles
 * and hex colours (no CSS variables, no web fonts, no flexbox). Colours come from
 * config/theme.js (accent) and mirror admin-dashboard/src/theme/theme.css (surfaces).
 *
 * These functions only BUILD the HTML — sending stays in email.service.js.
 */
import { BRAND, contactEmail } from '../config/brand.js'
import { THEME } from '../config/theme.js'

// ── Palette (same values as the website theme) ───────────────────────────
const C = {
  page:   '#0C1213',          // page background
  card:   '#131B1D',          // card surface
  deep:   '#080D0E',          // inset panels
  line:   '#223033',          // hairlines / borders
  cream:  '#F2F7F7',          // main text
  muted:  '#8A9A9D',          // secondary text
  soft:   '#B9C7C9',          // body copy on dark
  accent: THEME.accent,       // brand teal
  onAccent: THEME.onAccent,
}
const FONT = "'Inter','Helvetica Neue',Helvetica,Arial,sans-serif"
const MONO = "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace"

// ── Helpers ──────────────────────────────────────────────────────────────
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there'

/**
 * Owner's custom body text (Settings → Email): escaped, {{placeholders}} filled, line breaks kept.
 * Returns null when the gym hasn't customised this message, so the default copy is used.
 */
function customBodyHtml(template, vars) {
  if (!template?.trim()) return null
  const filled = escapeHtml(template).replace(/\n/g, '<br/>')
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => (key in vars ? escapeHtml(String(vars[key])) : `{{${key}}}`))
  return `<p style="margin:0;font-size:15px;line-height:1.7;color:${C.soft}">${filled}</p>`
}

function button(href, label) {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0">
    <tr><td align="center" bgcolor="${C.accent}" style="border-radius:10px">
      <a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:14px;font-weight:700;color:${C.onAccent};text-decoration:none;border-radius:10px">${escapeHtml(label)}</a>
    </td></tr>
  </table>`
}

/** Two-column label/value rows inside a bordered inset panel. */
function detailsPanel(rows) {
  const body = rows.filter(Boolean).map(([label, value, opts = {}], i, arr) => `
    <tr>
      <td style="padding:14px 18px;${i < arr.length - 1 ? `border-bottom:1px solid ${C.line};` : ''}font-family:${FONT};font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:${C.muted}">${escapeHtml(label)}</td>
      <td align="right" style="padding:14px 18px;${i < arr.length - 1 ? `border-bottom:1px solid ${C.line};` : ''}font-family:${opts.mono ? MONO : FONT};font-size:14px;font-weight:600;color:${C.cream};${opts.capitalize ? 'text-transform:capitalize;' : ''}">${escapeHtml(value)}</td>
    </tr>`).join('')
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.deep}" style="background:${C.deep};border:1px solid ${C.line};border-radius:12px;border-collapse:separate">
    ${body}
  </table>`
}

/**
 * The shared shell: red top bar, header (logo or CLUBFIT wordmark + tagline), content, footer.
 * `label` is the small tag at the top right ("WELCOME", "RECEIPT").
 */
function shell({ preheader, label, gymName, logo, content, emailSignature, emailFooterText }) {
  const logoUrl = logo || process.env.EMAIL_LOGO_URL
  const wordmark = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(gymName)}" height="42" style="display:block;height:42px;max-width:200px;border:0">`
    : `<div style="font-family:${FONT};font-size:30px;line-height:1;font-weight:900;letter-spacing:-1px;color:${C.cream}">${escapeHtml(BRAND.shortName)}<span style="color:${C.accent}">.</span></div>
       <div style="margin-top:6px;font-family:${FONT};font-size:10px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${C.accent}">${escapeHtml(BRAND.tagline)}</div>`

  const signature = emailSignature
    ? `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${C.soft};white-space:pre-line">${escapeHtml(emailSignature)}</p>`
    : ''
  const footerLine = emailFooterText
    ? `<p style="margin:0 0 12px;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted};white-space:pre-line">${escapeHtml(emailFooterText)}</p>`
    : ''

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${escapeHtml(gymName)}</title>
</head>
<body style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-size:1px;line-height:1px">${escapeHtml(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page}">
  <tr><td align="center" style="padding:32px 12px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">

      <tr><td style="padding:0 4px 20px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td align="left" valign="middle">${wordmark}</td>
          <td align="right" valign="middle">
            <span style="display:inline-block;padding:6px 12px;border:1px solid ${C.line};border-radius:999px;font-family:${FONT};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${C.muted}">${escapeHtml(label)}</span>
          </td>
        </tr></table>
      </td></tr>

      <tr><td bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.line};border-top:4px solid ${C.accent};border-radius:16px;padding:40px 36px;border-collapse:separate">
        ${content}
        ${signature}
      </td></tr>

      <tr><td align="center" style="padding:28px 16px 0">
        ${footerLine}
        <p style="margin:0 0 6px;font-family:${FONT};font-size:12px;line-height:1.7;color:${C.muted}">
          <strong style="color:${C.soft}">${escapeHtml(gymName)}</strong><br>
          ${BRAND.addressLines.map(escapeHtml).join(', ')}<br>
          <a href="tel:${escapeHtml(BRAND.phone.replace(/[^\d+]/g, ''))}" style="color:${C.muted};text-decoration:none">${escapeHtml(BRAND.phone)}</a>
          &nbsp;·&nbsp;
          <a href="mailto:${escapeHtml(contactEmail())}" style="color:${C.muted};text-decoration:none">${escapeHtml(contactEmail())}</a>
        </p>
        <p style="margin:12px 0 0;font-family:${FONT};font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#4a4a45">${escapeHtml(BRAND.tagline)}</p>
      </td></tr>

    </table>
  </td></tr>
</table>
</body></html>`
}

const eyebrow = (text) =>
  `<p style="margin:0 0 14px;font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${C.accent}">${escapeHtml(text)}</p>`
const headline = (html) =>
  `<h1 style="margin:0;font-family:${FONT};font-size:34px;line-height:1.1;font-weight:900;letter-spacing:-1px;color:${C.cream}">${html}</h1>`
const lead = (html) =>
  `<p style="margin:16px 0 0;font-family:${FONT};font-size:15px;line-height:1.7;color:${C.soft}">${html}</p>`

// ── Welcome ──────────────────────────────────────────────────────────────
export function welcomeEmailHtml({
  gymName, memberName, planName, expiryDate, portalUrl,
  logo, emailSignature, emailFooterText, welcomeEmailBody,
}) {
  const custom = customBodyHtml(welcomeEmailBody, { memberName, gymName, planName, expiryDate })
  const hero = custom || `
    ${eyebrow('Membership confirmed')}
    ${headline(`Welcome to ${escapeHtml(BRAND.shortName)},<br><span style="color:${C.accent}">${escapeHtml(firstName(memberName))}.</span>`)}
    ${lead(`You’re in. Your membership at <strong style="color:${C.cream}">${escapeHtml(gymName)}</strong> is active. Train the way you move &mdash; we’ll see you on the floor.`)}`

  const content = `
    ${hero}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    ${detailsPanel([
      ['Plan', planName],
      ['Valid until', expiryDate],
    ])}
    ${portalUrl ? `
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    ${button(portalUrl, 'Open the member app')}
    <p style="margin:14px 0 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted}">Sign in with your registered phone number and PIN. Ask the front desk if you need your PIN.</p>` : ''}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    <p style="margin:0 0 24px;font-family:${FONT};font-size:14px;line-height:1.7;color:${C.soft}">Questions about your plan or your first session? Just reply to this email or call us.</p>`

  return shell({
    preheader: `Your ${planName} membership is active until ${expiryDate}.`,
    label: 'Welcome', gymName, logo, content, emailSignature, emailFooterText,
  })
}

// ── Invoice / receipt ────────────────────────────────────────────────────
export function invoiceEmailHtml({
  gymName, memberName, invoiceNumber, planName,
  baseAmount, taxRate, taxAmount, totalAmount, paymentMethod, pdfUrl, pdfAttached,
  logo, emailSignature, emailFooterText, invoiceEmailBody,
}) {
  const custom = customBodyHtml(invoiceEmailBody, { memberName, gymName, invoiceNumber, planName, totalAmount })
  const hero = custom || `
    ${eyebrow('Payment received')}
    ${headline(`Thanks,<br><span style="color:${C.accent}">${escapeHtml(firstName(memberName))}.</span>`)}
    ${lead(`Here’s your receipt from <strong style="color:${C.cream}">${escapeHtml(gymName)}</strong>. Keep this email for your records.`)}`

  const content = `
    ${hero}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>

    <!-- Amount -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.deep}" style="background:${C.deep};border:1px solid ${C.line};border-radius:12px;border-collapse:separate">
      <tr><td style="padding:22px 24px">
        <p style="margin:0;font-family:${FONT};font-size:12px;letter-spacing:2px;text-transform:uppercase;color:${C.muted}">Total paid</p>
        <p style="margin:6px 0 0;font-family:${FONT};font-size:40px;line-height:1.1;font-weight:900;letter-spacing:-1px;color:${C.cream}">${inr(totalAmount)}</p>
      </td></tr>
    </table>
    <div style="height:16px;line-height:16px;font-size:0">&nbsp;</div>

    ${detailsPanel([
      ['Invoice no.', invoiceNumber, { mono: true }],
      ['Plan', planName],
      paymentMethod ? ['Payment method', paymentMethod, { capitalize: true }] : null,
    ])}
    <div style="height:16px;line-height:16px;font-size:0">&nbsp;</div>

    <!-- Breakdown -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td style="padding:8px 4px;font-family:${FONT};font-size:14px;color:${C.muted}">Base amount</td>
        <td align="right" style="padding:8px 4px;font-family:${FONT};font-size:14px;color:${C.soft}">${inr(baseAmount)}</td>
      </tr>
      <tr>
        <td style="padding:8px 4px;font-family:${FONT};font-size:14px;color:${C.muted}">GST (${escapeHtml(taxRate)}%)</td>
        <td align="right" style="padding:8px 4px;font-family:${FONT};font-size:14px;color:${C.soft}">${inr(taxAmount)}</td>
      </tr>
      <tr>
        <td style="padding:14px 4px 0;border-top:2px solid ${C.accent};font-family:${FONT};font-size:16px;font-weight:800;color:${C.cream}">Total paid</td>
        <td align="right" style="padding:14px 4px 0;border-top:2px solid ${C.accent};font-family:${FONT};font-size:16px;font-weight:800;color:${C.cream}">${inr(totalAmount)}</td>
      </tr>
    </table>

    ${pdfUrl ? `<div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>${button(pdfUrl, 'Download PDF invoice')}` : ''}
    ${pdfAttached ? `<div style="height:20px;line-height:20px;font-size:0">&nbsp;</div><p style="margin:0;font-family:${FONT};font-size:13px;line-height:1.6;color:${C.soft}">Your invoice ${escapeHtml(invoiceNumber)} is attached to this email as a PDF.</p>` : ''}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    <p style="margin:0 0 24px;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted}">Questions about this receipt? Reply to this email or contact us at the gym.</p>`

  return shell({
    preheader: `Receipt ${invoiceNumber}: ${inr(totalAmount)} for ${planName}.`,
    label: 'Receipt', gymName, logo, content, emailSignature, emailFooterText,
  })
}

// ── Payment link (invoice awaiting payment) ──────────────────────────────
export function paymentLinkEmailHtml({
  gymName, memberName, invoiceNumber, planName, amountDue, totalAmount, paymentUrl,
  logo, emailSignature, emailFooterText,
}) {
  const partial = Number(amountDue) < Number(totalAmount)
  const content = `
    ${eyebrow('Payment due')}
    ${headline(`Hi <span style="color:${C.accent}">${escapeHtml(firstName(memberName))}.</span>`)}
    ${lead(`Here’s your secure payment link from <strong style="color:${C.cream}">${escapeHtml(gymName)}</strong>. Pay online in a minute; your receipt follows by email once the payment goes through.`)}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.deep}" style="background:${C.deep};border:1px solid ${C.line};border-radius:12px;border-collapse:separate">
      <tr><td style="padding:22px 24px">
        <p style="margin:0;font-family:${FONT};font-size:12px;letter-spacing:2px;text-transform:uppercase;color:${C.muted}">${partial ? 'Balance due' : 'Amount due'}</p>
        <p style="margin:6px 0 0;font-family:${FONT};font-size:40px;line-height:1.1;font-weight:900;letter-spacing:-1px;color:${C.cream}">${inr(amountDue)}</p>
      </td></tr>
    </table>
    <div style="height:16px;line-height:16px;font-size:0">&nbsp;</div>

    ${detailsPanel([
      ['Invoice no.', invoiceNumber, { mono: true }],
      ['Plan', planName],
      partial ? ['Invoice total', inr(totalAmount)] : null,
    ])}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    ${button(paymentUrl, `Pay ${inr(amountDue)} now`)}
    <div style="height:20px;line-height:20px;font-size:0">&nbsp;</div>
    <p style="margin:0 0 24px;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted}">This link is valid for 14 days. Questions? Reply to this email or contact us at the gym.</p>`

  return shell({
    preheader: `Pay ${inr(amountDue)} for invoice ${invoiceNumber}.`,
    label: 'Payment link', gymName, logo, content, emailSignature, emailFooterText,
  })
}

// ── Backup reminder (to the owner / contact address) ─────────────────────
export function backupReminderEmailHtml({ gymName, daysSince, lastBackupLabel, settingsUrl }) {
  const never = daysSince == null
  const content = `
    ${eyebrow('Backup reminder')}
    ${headline(`Time for a<br><span style="color:${C.accent}">backup.</span>`)}
    ${lead(never
      ? `<strong style="color:${C.cream}">${escapeHtml(gymName)}</strong> has no saved backup yet. Download one now so your members, invoices and records are safe if anything ever goes wrong.`
      : `The last backup of <strong style="color:${C.cream}">${escapeHtml(gymName)}</strong> was <strong style="color:${C.cream}">${escapeHtml(daysSince)} days ago</strong> (${escapeHtml(lastBackupLabel)}). Download a fresh one now so your members, invoices and records are safe if anything ever goes wrong.`)}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    ${detailsPanel([
      ['Last backup', never ? 'Never' : lastBackupLabel],
      ['Recommended', 'At least once a week'],
    ])}
    ${settingsUrl ? `<div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>${button(settingsUrl, 'Open Settings → Backup')}` : ''}
    <div style="height:24px;line-height:24px;font-size:0">&nbsp;</div>
    <p style="margin:0 0 24px;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted}">Sign in as the owner, open Settings, and choose “Download database backup”. You’ll get this reminder once a week until a backup is taken.</p>`

  return shell({
    preheader: never ? 'No backup has been taken yet.' : `Your last backup was ${daysSince} days ago.`,
    label: 'Backup', gymName, content,
  })
}

// ── Renewal reminder ─────────────────────────────────────────────────────
export function renewalEmailHtml({
  gymName, memberName, expiryDate, daysLeft, portalUrl,
  logo, emailSignature, emailFooterText, renewalEmailBody,
}) {
  const dayWord = `${daysLeft} day${daysLeft === 1 ? '' : 's'}`
  const custom = customBodyHtml(renewalEmailBody, { memberName, gymName, expiryDate, daysLeft })
  const hero = custom || `
    ${eyebrow('Membership expiring')}
    ${headline(`${escapeHtml(dayWord)} left,<br><span style="color:${C.accent}">${escapeHtml(firstName(memberName))}.</span>`)}
    ${lead(`Your membership at <strong style="color:${C.cream}">${escapeHtml(gymName)}</strong> ends on <strong style="color:${C.cream}">${escapeHtml(expiryDate)}</strong>. Renew now and keep your momentum going.`)}`

  const content = `
    ${hero}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    ${detailsPanel([
      ['Expires on', expiryDate],
      ['Time left', dayWord],
    ])}
    ${portalUrl ? `
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    ${button(portalUrl, 'Open the member app')}` : ''}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    <p style="margin:0 0 24px;font-family:${FONT};font-size:14px;line-height:1.7;color:${C.soft}">You can also renew at the front desk, or just reply to this email and we’ll help.</p>`

  return shell({
    preheader: `Your membership expires on ${expiryDate} (${dayWord} left).`,
    label: 'Reminder', gymName, logo, content, emailSignature, emailFooterText,
  })
}

// ── Enquiry received (lead acknowledgement) ──────────────────────────────
export function leadAckEmailHtml({ name, pricingUrl }) {
  const content = `
    ${eyebrow('Enquiry received')}
    ${headline(`We got your message,<br><span style="color:${C.accent}">${escapeHtml(firstName(name))}.</span>`)}
    ${lead(`Thanks for your interest in <strong style="color:${C.cream}">${escapeHtml(BRAND.name)}</strong>. Our team will get back to you shortly.`)}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    ${pricingUrl ? `${button(pricingUrl, 'See membership pricing')}<div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>` : ''}
    <p style="margin:0 0 24px;font-family:${FONT};font-size:14px;line-height:1.7;color:${C.soft}">Prefer to talk now? Call us on <a href="tel:${escapeHtml(BRAND.phone.replace(/[^\d+]/g, ''))}" style="color:${C.cream};text-decoration:underline">${escapeHtml(BRAND.phone)}</a>.</p>`

  return shell({
    preheader: 'Thanks for reaching out. We’ll be in touch shortly.',
    label: 'Enquiry', gymName: BRAND.name, content,
  })
}

// ── Birthday ─────────────────────────────────────────────────────────────
export function birthdayEmailHtml({ gymName, memberName, logo, emailSignature, emailFooterText }) {
  const content = `
    ${eyebrow('Happy birthday')}
    ${headline(`Happy birthday,<br><span style="color:${C.accent}">${escapeHtml(firstName(memberName))}.</span>`)}
    ${lead(`Wishing you strength and good health from everyone at <strong style="color:${C.cream}">${escapeHtml(gymName)}</strong>. Here’s to another year of moving well.`)}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    <p style="margin:0 0 24px;font-family:${FONT};font-size:14px;line-height:1.7;color:${C.soft}">Team ${escapeHtml(BRAND.shortName)}</p>`
  return shell({
    preheader: `Happy birthday from everyone at ${gymName}.`,
    label: 'Birthday', gymName, logo, content, emailSignature, emailFooterText,
  })
}

// ── Announcement (important announcements) ──────────────────────────────
export function announcementEmailHtml({ gymName, memberName, title, body, logo, emailSignature, emailFooterText }) {
  const bodyHtml = escapeHtml(body).replace(/\n/g, '<br/>')
  const content = `
    ${eyebrow('Announcement')}
    ${headline(escapeHtml(title))}
    <p style="margin:0 0 6px;font-family:${FONT};font-size:14px;line-height:1.7;color:${C.muted}">Hi ${escapeHtml(firstName(memberName))},</p>
    <p style="margin:0;font-family:${FONT};font-size:15px;line-height:1.7;color:${C.soft}">${bodyHtml}</p>
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    <p style="margin:0 0 24px;font-family:${FONT};font-size:14px;line-height:1.7;color:${C.soft}">Team ${escapeHtml(BRAND.shortName)}</p>`
  return shell({
    preheader: String(body || title || '').slice(0, 110),
    label: 'Announcement', gymName, logo, content, emailSignature, emailFooterText,
  })
}

// ── Password reset (staff) ───────────────────────────────────────────────
export function passwordResetEmailHtml({ gymName, resetUrl }) {
  const content = `
    ${eyebrow('Password reset')}
    ${headline(`Reset your<br><span style="color:${C.accent}">password.</span>`)}
    ${lead(`We received a request to reset the password for your <strong style="color:${C.cream}">${escapeHtml(gymName)}</strong> account. Use the button below to choose a new one.`)}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    ${button(resetUrl, 'Reset password')}
    <p style="margin:20px 0 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted}">This link expires in 1 hour. If you didn’t request this, you can safely ignore this email &mdash; your password won’t change.</p>
    <p style="margin:16px 0 24px;font-family:${FONT};font-size:11px;line-height:1.6;color:#5f5f58;word-break:break-all">Button not working? Paste this link into your browser:<br><a href="${escapeHtml(resetUrl)}" style="color:${C.muted}">${escapeHtml(resetUrl)}</a></p>`
  return shell({
    preheader: 'Use this link within 1 hour to choose a new password.',
    label: 'Security', gymName, content,
  })
}

// ── Test email (Settings → Email sender) ─────────────────────────────────
export function testEmailHtml({ gymName, from, replyTo, to, logo, emailSignature, emailFooterText }) {
  const content = `
    ${eyebrow('Email check')}
    ${headline(`Your email sender<br><span style="color:${C.accent}">is working.</span>`)}
    ${lead(`This test message was sent from your ${escapeHtml(BRAND.shortName)} settings. Members will receive welcome, receipt and reminder emails the same way.`)}
    <div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>
    ${detailsPanel([
      ['From', from],
      replyTo ? ['Reply-to', replyTo] : null,
      ['Sent to', to],
    ])}
    <p style="margin:20px 0 24px;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted}">Sent via Resend.</p>`
  return shell({
    preheader: 'Your email sender settings are working.',
    label: 'Test', gymName, logo, content, emailSignature, emailFooterText,
  })
}
