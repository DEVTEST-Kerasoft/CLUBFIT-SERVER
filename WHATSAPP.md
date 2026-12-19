# WhatsApp notifications (Gupshup)

CLUBFIT sends WhatsApp messages through **its own Gupshup WhatsApp number**.
Every message is a pre-approved **template**, and goes only to members who **opted in**.

| Kind | When | Who gets it |
| --- | --- | --- |
| `renewal` | once, **3 days before** membership expiry (daily 9 AM IST job) | opted-in active members |
| `birthday` | on the member's birthday (8 AM IST job) | opted-in members with a DOB |
| `invoice` | when an invoice is paid (receipt, with a link to the member app) – one per invoice | opted-in members |
| `announcement` | only announcements ticked **Important** in Engage | opted-in members of the chosen audience |
| `welcome` | right after enrolment | members the front desk ticked "agrees to WhatsApp" for |

Email and push are unchanged (renewal email/push still go at 7 / 3 / 1 days).

## 1. Gupshup setup
1. Create a WhatsApp app in the Gupshup console and register your business number.
2. Put `GUPSHUP_API_KEY`, `GUPSHUP_APP_NAME`, `GUPSHUP_SOURCE` in `server/.env`.
3. Create and get approved the five templates below; then put each template's **ID** in the dashboard (**Settings → WhatsApp message templates**, owner only) or in `GUPSHUP_TPL_*`. An ID saved in the dashboard wins over the server variable.
4. In the console set the **callback URL** to
   `https://<your-api>/api/webhooks/gupshup?token=<GUPSHUP_WEBHOOK_TOKEN>`
   (delivery receipts + members' STOP / START replies). Without `GUPSHUP_WEBHOOK_TOKEN` the endpoint rejects everything.
5. Set `MEMBER_PORTAL_URL` (used for the invoice link).

## 2. Templates (language: English; parameters are positional)
Meta decides the final category; suggestions in brackets.

**renewal** (Utility) – `GUPSHUP_TPL_RENEWAL`
```
Hi {{1}}, your membership at {{2}} expires in {{3}} days (on {{4}}). Renew at the front desk or in the member app to keep your access. Reply STOP to opt out of WhatsApp updates.
```
**birthday** (Marketing) – `GUPSHUP_TPL_BIRTHDAY`
```
Happy Birthday, {{1}}! 🎂 Wishing you strength and good health from all of us at {{2}}. Reply STOP to opt out of WhatsApp updates.
```
**invoice** (Utility) – `GUPSHUP_TPL_INVOICE`  ({{3}} invoice no., {{4}} plan, {{5}} amount, {{6}} link)
```
Hi {{1}}, we've received your payment at {{2}}. Invoice {{3}} for {{4}}: ₹{{5}}. View or download it any time here: {{6}}. Reply STOP to opt out of WhatsApp updates.
```
**announcement** (Utility/Marketing) – `GUPSHUP_TPL_ANNOUNCEMENT`  ({{3}} title, {{4}} message)
```
Hi {{1}}, important update from {{2}} - {{3}}: {{4}} Reply STOP to opt out of WhatsApp updates.
```
**welcome** (Utility) – `GUPSHUP_TPL_WELCOME`  ({{3}} plan, {{4}} valid until)
```
Welcome to {{2}}, {{1}}! 💪 Your {{3}} membership is active until {{4}}. Reply STOP to opt out of WhatsApp updates.
```
Each template needs sample values when you submit it. Keep the parameter order exactly as above.
The same wording, parameter lists and sample values are shown in **Settings → WhatsApp message templates** (with copy buttons and a **Send test** button); they come from `server/utils/whatsappTemplates.js`.

## 3. Opt-in / opt-out
Consent defaults to **off** for everyone. It is switched on only by:
- the member, in the app (**Profile → WhatsApp updates**), or by replying `START` on WhatsApp;
- staff, via the checkbox when enrolling or in **Edit member** (the member agreed at the desk).

It is switched off by the member's toggle, by replying `STOP` (also `UNSUBSCRIBE`, `CANCEL`, `END`, `QUIT`) – or by staff.
Changing a member's phone number resets consent (the new number may belong to someone else).
Each change is recorded on the member (`whatsapp.history`: who, when, how).

The owner can switch WhatsApp off entirely, or per kind, in **Settings → WhatsApp**.

**Existing members are not opted in.** If consent was already collected (e.g. on the enrolment form), record it once with
`node scripts/backfillWhatsappConsent.js --gym=<gymId> --confirm-consent-collected` (omit the flag for a dry run).

## 4. Good to know
- Delivery log: **Settings → WhatsApp** (kept 90 days). Statuses: submitted → sent → delivered → read, or failed with Gupshup's reason.
- Duplicates are blocked per message (same renewal date / invoice / birthday year / announcement + member).
- Tests that don't need Gupshup or MongoDB: `npm run test:whatsapp`.
- Written against Gupshup's self-serve API (`POST /wa/api/v1/template/msg`, `apikey` header). Send one test template to your own number before go-live.
