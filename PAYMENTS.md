# Member payments (membership & PT) — Razorpay

Members can pay CLUBFIT online — for membership enrolment/renewal and for PT
plan purchases — via Razorpay Checkout (UPI, cards, wallets, netbanking).
Everything runs through **CLUBFIT's own Razorpay account**; there is no
platform-level billing any more.

## Setup

No new environment variables — this reuses what's already there:

```
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
```

If these aren't set, online payment is simply unavailable — the member
portal falls back to its original "contact your gym" copy. Nothing breaks.

In the **Razorpay Dashboard → Webhooks**, point a webhook at:

```
<API_URL>/api/webhooks/razorpay
```

with these events enabled:

```
payment.captured
payment_link.paid
```

Also confirm UPI, Cards, Wallets and Netbanking are enabled under
**Dashboard → Payment Methods** (Checkout is configured to explicitly show
only these four, in that order).

## How it works

- **`POST /api/member-portal/payments/invoices/:id/order`** — pay an
  existing pending invoice (e.g. one staff created at the front desk).
- **`POST /api/member-portal/payments/membership/checkout`** — self-serve
  buy/renew/switch a membership plan (`{ planId }`).
- **`POST /api/member-portal/payments/pt/checkout`** — self-serve buy a PT
  plan (`{ ptPlanId }`).
- **`POST /api/member-portal/payments/verify`** — called by the frontend
  right after Razorpay Checkout succeeds; verifies the signature and
  fulfils the invoice.
- **`GET /api/member-portal/payments/config`** — `{ enabled }`, used by the
  member portal to decide whether to show payment buttons at all.

All four (and the admin's existing `PATCH /api/invoices/:id/mark-paid`, and
the `payment.captured` webhook) funnel into
`services/paymentFulfillment.service.js`'s `fulfillInvoicePayment()`, which
is **idempotent**: it's safe to call twice for the same payment (e.g. the
client-side verify call *and* the webhook both firing), and safe to call on
an invoice that was already active at creation (staff-created invoices) —
it only extends membership / creates the PT plan assignment once, gated by
`Invoice.fulfilled`.

## Data model additions

- `Invoice.type` — `'membership' | 'pt'`
- `Invoice.ptPlanId`, `Invoice.memberPTPlanId`
- `Invoice.fulfilled` — whether the plan/PT effect has been applied yet.
  Defaults `true` (existing behavior, unchanged for staff-created
  invoices); self-checkout invoices are created with this `false` and it
  flips to `true` only once payment is confirmed — so an abandoned
  checkout never grants free membership/PT time.
- `Invoice.paymentMethod` enum gained `wallet`, `emi`, `paylater`
  (Razorpay's actual method values).
- `Invoice.razorpaySignature`

## GST on PT plans

`PTPlan.taxRate` (default **5%**, one of 0/5/12/18/28) works like `MembershipPlan.taxRate`: the PT fee is
GST-**inclusive** and GST is extracted from it. It is used by staff assignment / renewal
(`ptPlanAssignment.service.js`) and the member's own checkout (`/pt/checkout`). Existing PT plans have no
stored rate and read as 5%; past invoices are unchanged (they keep the rate they were created with, i.e. 0%).


## When invoice emails are sent

- **Enrolling a member** sends the welcome email only. **Renewing** sends no email.
- The invoice email (receipt) is sent once, by `fulfillInvoicePayment()`, the moment an invoice becomes
  **paid**: marked paid at the desk, last instalment received, paid through a Razorpay link, a member's own
  checkout, or auto-renew. Pending and part-paid invoices never trigger it.
- **Collect payment → Mark as paid** (after adding / renewing a member, assigning a PT plan, and from Billing) shows
  **Email** and **WhatsApp** checkboxes, only for channels that can work (email on file; phone + WhatsApp opt-in).
  Both start unticked; at least one is required when any is shown, none when neither is available. `PATCH /api/invoices/:id/mark-paid` with `sendEmail` / `sendWhatsapp` sends the
  receipt on only those channels and returns `notifications` with the outcome of each. WhatsApp still needs the
  member's opt-in (consent is never bypassed). Without those fields (Billing page) the automatic behaviour applies.
- Staff can email the member a payment link for an unpaid invoice (`POST /api/invoices/:id/send-payment-link`),
  or re-send the receipt of a paid one (`POST /api/invoices/:id/resend-email`).
- **PT plans** follow the same rules: assigning or renewing one (staff) issues a pending `pt` invoice
  (`services/ptPlanAssignment.service.js`), and the receipt email goes out when it is paid. The plan itself
  starts immediately, so marking the invoice paid is bookkeeping only.
