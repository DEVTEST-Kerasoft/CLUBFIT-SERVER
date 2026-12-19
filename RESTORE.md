# Restoring a database backup (developer only)

**Settings → Database backup → ⬆ Restore from backup (developer)** erases the database the server is connected
to (`MONGO_URI`, i.e. your MongoDB Atlas database) and writes the uploaded backup zip into it.
Use the zip made by **Download database backup**, exactly as downloaded.

It needs **two things**: the owner's login *and* the **developer's authenticator app** (a 6-digit code from
Google Authenticator, Microsoft Authenticator, Authy, 1Password…). Without the code nobody can restore, not even the owner.

## One-time set-up of the authenticator
1. The Restore dialog shows a ready-made line `DEV_ENROLL_SECRET=…`. Add it to `server/.env` and restart the server.
   (Only someone who controls the server can do this — that is what makes the restore developer-only.)
2. Open the Restore dialog again (as owner), press **Check again**, enter the secret → a **QR code** appears.
3. Scan it with the authenticator app, type the 6-digit code it shows → **Finish setup**. Done.
4. Optional but recommended: delete `DEV_ENROLL_SECRET` from `.env` afterwards. The authenticator then can't be replaced
   without editing the server's `.env` again.

The authenticator's secret is stored **encrypted** (AES-256-GCM, key from `DEV_MFA_KEY`, or `JWT_SECRET` if unset) in its own
collection `dev_security`, which is **left out of backups and never erased or overwritten by a restore**. If you change
`DEV_MFA_KEY`/`JWT_SECRET`, set the authenticator up again. A code works once; 5 wrong codes lock the check for 15 minutes.
It works on any connection (including plain-HTTP LAN addresses).

**Passkey alternative (optional, needs HTTPS):** in the set-up screen, "Prefer a passkey instead?" creates a passkey on the
developer's phone (scan a QR) and prints `DEV_PASSKEY_*` lines for `.env`. If both exist, either one unlocks a restore.
A passkey is tied to the dashboard's domain — create it on the live dashboard, not on `localhost`.

## What happens
1. **Verify** (authenticator code or passkey) → a one-time ticket (valid 15 minutes, used once).
2. **Upload & check.** The whole zip is read before anything is touched. Rejected: not a CLUBFIT backup, damaged or
   incomplete files (record counts must match the manifest), and any backup with **no active
   owner account or no gym record** (the app would be locked). You then see what will be erased and what will be restored.
3. **Confirm** by ticking the box and typing the database name. The server then:
   - makes a **safety copy** of the current data in a temporary file (if it can't, nothing is changed),
   - puts the API in **maintenance mode** (503 for everyone; scheduled jobs skip; payment webhooks are retried by Razorpay),
   - erases every collection and inserts the backup's data (raw driver: ids, dates and password/PIN hashes come back exactly),
   - checks each collection's record count; on **any** failure the safety copy is put back automatically,
   - on success deletes the safety copy, resets caches and re-selects the gym.
4. The page shows progress, then asks you to **sign in again** (with an account from the backup — the dialog lists the owners).

## Good to know
- **The audit log is never erased.** The backup's audit entries are merged in (same ids skipped), and every restore,
  denied attempt and authenticator change is recorded (`data.restore`, `data.restore_failed`, `data.restore_denied`, `data.restore_mfa_created`).
- The safety copy is deleted after a *successful* restore. **Download a backup first** if you may want today's data.
- Photos/logos are in Cloudinary and are not touched. Collections in the database but not in the zip are emptied.
- Limits: zip up to `RESTORE_MAX_MB` (default 150 MB); one restore at a time; classic zip only (no ZIP64) — fine for the app's own backups.
- Progress is read from the public `GET /api/restore-progress/:jobId` (random id, no data in the answer), because while
  the users collection is being replaced nobody can be signed in.
- Tests (no database needed): `npm run test:restore`.
