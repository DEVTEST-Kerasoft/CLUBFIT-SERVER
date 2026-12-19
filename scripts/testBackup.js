// Run: npm run test:backup   (no database, no network)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { backupState, shouldEmailReminder, BACKUP_INTERVAL_DAYS } from '../utils/backupSchedule.js'
import { ZipWriter, crc32 } from '../utils/zipStream.js'

let n = 0
const t = async (name, fn) => { await fn(); n++; console.log('  ✓', name) }
const DAY = 24 * 60 * 60 * 1000
const now = new Date('2026-11-28T10:00:00Z')
const ago = (days) => new Date(now.getTime() - days * DAY)

await t('the interval is 7 days', () => assert.equal(BACKUP_INTERVAL_DAYS, 7))

await t('a backup from the last 7 days is not overdue', () => {
  const s = backupState({ lastAt: ago(3), createdAt: ago(400), now })
  assert.equal(s.overdue, false); assert.equal(s.showReminder, false); assert.equal(s.daysSince, 3)
  assert.equal(backupState({ lastAt: ago(7), createdAt: ago(400), now }).overdue, false) // exactly 7 days: still fine
})

await t('older than 7 days is overdue and shows the reminder', () => {
  const s = backupState({ lastAt: ago(8), createdAt: ago(400), now })
  assert.equal(s.overdue, true); assert.equal(s.showReminder, true); assert.equal(s.daysSince, 8)
})

await t('never backed up: reminder shows at once, email waits a week from creation', () => {
  const fresh = backupState({ lastAt: null, createdAt: ago(2), now })
  assert.equal(fresh.neverBackedUp, true); assert.equal(fresh.showReminder, true); assert.equal(fresh.overdue, false)
  const old = backupState({ lastAt: null, createdAt: ago(30), now })
  assert.equal(old.overdue, true); assert.equal(old.daysSince, null)
})

await t('emails only when overdue, and at most once a week', () => {
  const overdue = backupState({ lastAt: ago(10), now })
  assert.equal(shouldEmailReminder({ state: overdue, reminderSentAt: null, now }), true)
  assert.equal(shouldEmailReminder({ state: overdue, reminderSentAt: ago(1), now }), false)
  assert.equal(shouldEmailReminder({ state: overdue, reminderSentAt: ago(6.5), now }), false)
  assert.equal(shouldEmailReminder({ state: overdue, reminderSentAt: ago(7), now }), true)
  const ok = backupState({ lastAt: ago(2), now })
  assert.equal(shouldEmailReminder({ state: ok, reminderSentAt: null, now }), false)
})

await t('crc32 matches the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926)
})

await t('zip writer produces a valid archive (checked with unzip when available)', async () => {
  const file = path.join(os.tmpdir(), `clubfit-backup-test-${process.pid}.zip`)
  const out = fs.createWriteStream(file)
  const zip = new ZipWriter(out)
  await zip.addBuffer('README.txt', 'héllo\n')
  async function* docs() { yield '[\n'; for (let i = 0; i < 5000; i++) yield `${i ? ',\n' : ''}{"_id":{"$oid":"${i.toString(16).padStart(24, '0')}"},"n":${i}}`; yield '\n]\n' }
  await zip.addStream('members.json', docs())
  await zip.addStream('empty.json', [])
  const { files } = await zip.finish()
  await new Promise((r) => out.end(r))
  assert.equal(files, 3)
  try {
    const listing = execFileSync('unzip', ['-t', file], { encoding: 'utf8' })
    assert.match(listing, /No errors detected/)
    const json = JSON.parse(execFileSync('unzip', ['-p', file, 'members.json'], { encoding: 'utf8', maxBuffer: 1 << 26 }))
    assert.equal(json.length, 5000); assert.equal(json[4999].n, 4999)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e // no `unzip` installed: skip the external check
    console.log('    (unzip not installed — skipped external check)')
  } finally { fs.rmSync(file, { force: true }) }
})

console.log(`\n${n} checks passed`)
