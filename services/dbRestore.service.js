import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import mongoose from 'mongoose'
import Gym from '../models/Gym.js'
import User from '../models/User.js'
import DevSecurity from '../models/DevSecurity.js'
import AuditLog from '../models/AuditLog.js'
import { openZip } from '../utils/zipRead.js'
import { setMaintenance } from '../utils/maintenance.js'
import { randomToken } from '../utils/devPasskey.js'
import { streamDatabaseBackup } from './dbBackup.service.js'
import { ensureGym } from './gym.service.js'
import { invalidateAllPermissions } from './permissions.service.js'

/**
 * Restore a database backup (the zip made by dbBackup.service.js) INTO THE DATABASE THE SERVER IS CONNECTED
 * TO (MONGO_URI — i.e. your MongoDB Atlas database): everything currently there is erased first, then the
 * uploaded data is written in.
 *
 * Safety, because this is the most destructive thing the app can do:
 *   1. inspectBackup() reads and checks the WHOLE zip before anything is touched — wrong app, damaged
 *      files, wrong counts, or a backup with no active owner account (which would lock everyone out) are
 *      rejected up front.
 *   2. Before wiping, a safety copy of the current database is written to a temporary file. If the restore
 *      fails part-way, that copy is put back automatically ("rolled back").
 *   3. While it runs the whole API answers 503 (maintenance mode) so nothing writes into the half-restored data.
 *   4. The audit log is never erased: the backup's entries are merged in (same ids skipped) so there is
 *      always a record of who restored what.
 * Writes go through the raw driver (not Mongoose), so passwords, PIN hashes, dates and ids come back exactly
 * as they were exported — no hooks run.
 */

const { EJSON } = mongoose.mongo.BSON
export const RESTORE_DIR = path.join(os.tmpdir(), 'clubfit-restore')
const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/
const BATCH = 500
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status })

const auditCollection = () => AuditLog.collection.name
// The developer's authenticator secret: never erased, never replaced, never part of a backup (see models/DevSecurity.js).
const isProtected = (name) => name === DevSecurity.collection.name

/* ── reading a backup ─────────────────────────────────────────────────────── */

/** basename → zip entry, ignoring folders and the junk macOS / Windows add when a folder is zipped. */
export function indexEntries(entries) {
  const files = new Map()
  for (const e of entries) {
    if (e.isDir || e.name.startsWith('__MACOSX/')) continue
    const base = e.name.split('/').pop()
    if (!base || base.startsWith('.') || base === 'Thumbs.db') continue
    if (files.has(base)) throw bad(`The zip has two files called “${base}”.`)
    files.set(base, e)
  }
  return files
}

export function validateManifest(manifest, { allowEmpty = false } = {}) {
  if (!manifest || typeof manifest !== 'object') throw bad('manifest.json isn’t valid.')
  if (manifest.app !== 'CLUBFIT') throw bad('This isn’t a CLUBFIT database backup (manifest says another app).')
  if (manifest.format !== 'mongodb-extended-json') throw bad('This backup uses a format this version can’t restore.')
  const list = manifest.collections
  if (!Array.isArray(list) || (!allowEmpty && list.length === 0)) throw bad('The backup lists no collections.')
  if (list.length > 300) throw bad('The backup lists too many collections.')
  const seen = new Set()
  for (const c of list) {
    if (!c || typeof c.name !== 'string' || !NAME_RE.test(c.name) || c.name.startsWith('system.')) throw bad('The backup has a collection with an invalid name.')
    if (seen.has(c.name)) throw bad(`The backup lists “${c.name}” twice.`)
    if (!Number.isInteger(c.documents) || c.documents < 0) throw bad(`The backup has a bad document count for “${c.name}”.`)
    seen.add(c.name)
  }
  return list
}

/** One collection file → array of documents (BSON types restored). Throws a plain-language error if it isn't one. */
export function parseCollectionJson(buf, name) {
  let text = buf.toString('utf8')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  let docs
  try { docs = EJSON.parse(text) } catch { throw bad(`“${name}.json” isn’t valid JSON.`) }
  if (!Array.isArray(docs)) throw bad(`“${name}.json” should hold a list of records.`)
  for (const d of docs) if (!d || typeof d !== 'object' || d._id === undefined) throw bad(`“${name}.json” has a record without an _id.`)
  return docs
}

async function loadManifest(zip, files, opts) {
  const entry = files.get('manifest.json')
  if (!entry) throw bad('This isn’t a CLUBFIT backup: manifest.json is missing. Upload the zip exactly as it was downloaded.')
  let manifest
  try { manifest = JSON.parse((await zip.read(entry)).toString('utf8')) } catch (e) { if (e.status) throw e; throw bad('manifest.json isn’t valid.') }
  return { manifest, list: validateManifest(manifest, opts) }
}

/**
 * Checks the whole zip without changing anything. Resolves to a summary for the confirmation screen;
 * throws an Error with `.status` 400 and a plain-language message if the file can't be restored.
 */
export async function inspectBackup(zipPath) {
  const zip = await openZip(zipPath)
  try {
    const files = indexEntries(zip.entries)
    const { manifest, list } = await loadManifest(zip, files)

    const gymsName = Gym.collection.name
    const usersName = User.collection.name
    const collections = []
    let owners = []
    let gyms = 0
    for (const c of list) {
      if (isProtected(c.name)) continue
      const entry = files.get(`${c.name}.json`)
      if (!entry) throw bad(`The zip is missing “${c.name}.json”.`)
      const docs = parseCollectionJson(await zip.read(entry), c.name)
      if (docs.length !== c.documents) throw bad(`“${c.name}.json” holds ${docs.length} records but the manifest says ${c.documents}. The backup is incomplete.`)
      collections.push({ name: c.name, documents: docs.length })
      if (c.name === gymsName) gyms = docs.length
      if (c.name === usersName) owners = docs.filter((u) => u.role === 'owner' && u.isActive !== false).map((u) => ({ name: u.name, email: u.email }))
    }
    if (gyms === 0) throw bad('This backup has no gym record, so the app couldn’t start from it.')
    if (owners.length === 0) throw bad('This backup has no active owner account. Restoring it would lock everyone out, so it was rejected.')

    const warnings = []
    const db = mongoose.connection.db
    if (manifest.database && manifest.database !== db.databaseName) warnings.push(`This backup was taken from a database called “${manifest.database}”; it will be restored into “${db.databaseName}”.`)
    if (collections.some((c) => c.name === auditCollection())) warnings.push('The audit log is never erased: the backup’s entries are added to the current ones.')
    return {
      exportedAt: manifest.exportedAt || null,
      sourceDatabase: manifest.database || null,
      collections,
      totalDocuments: collections.reduce((n, c) => n + c.documents, 0),
      owners: owners.slice(0, 5),
      warnings,
    }
  } finally {
    await zip.close()
  }
}

/** What is in the live database right now (for the "this will be erased" line). */
export async function currentDatabaseSummary() {
  const db = mongoose.connection.db
  const infos = (await db.listCollections({}, { nameOnly: true }).toArray()).filter((c) => c.type !== 'view' && !c.name.startsWith('system.') && !isProtected(c.name))
  let documents = 0
  for (const c of infos) documents += await db.collection(c.name).estimatedDocumentCount()
  return { databaseName: db.databaseName, collections: infos.length, documents }
}

/* ── writing it ───────────────────────────────────────────────────────────── */

const isDuplicateOnly = (e) => {
  if (e?.code === 11000 && !e.writeErrors) return true
  const errs = [].concat(e?.writeErrors || [])
  return errs.length > 0 && errs.every((w) => (w.code ?? w.err?.code) === 11000)
}

async function insertAll(coll, docs, { ignoreDuplicates = false } = {}) {
  for (let i = 0; i < docs.length; i += BATCH) {
    try { await coll.insertMany(docs.slice(i, i + BATCH), { ordered: false }) }
    catch (e) { if (ignoreDuplicates && isDuplicateOnly(e)) continue; throw e }
  }
}

/**
 * Erase the live database (except the audit log) and write the zip's data in. `progress(phase, detail)` is called as it goes.
 * `lenient` is used for the safety copy during a rollback (an empty database is a valid thing to put back).
 */
export async function applyBackup(zipPath, { progress = () => {}, lenient = false } = {}) {
  const db = mongoose.connection.db
  const zip = await openZip(zipPath)
  try {
    const files = indexEntries(zip.entries)
    const { list } = await loadManifest(zip, files, { allowEmpty: lenient })
    const keep = auditCollection()

    progress('clearing', {})
    const existing = (await db.listCollections({}, { nameOnly: true }).toArray()).filter((c) => c.type !== 'view' && !c.name.startsWith('system.'))
    for (const c of existing) if (c.name !== keep && !isProtected(c.name)) await db.collection(c.name).deleteMany({})

    let done = 0
    for (const c of list) {
      if (isProtected(c.name)) { done++; continue }
      progress('restoring', { collection: c.name, done, total: list.length })
      const entry = files.get(`${c.name}.json`)
      if (!entry) throw bad(`The zip is missing “${c.name}.json”.`)
      const docs = parseCollectionJson(await zip.read(entry), c.name)
      const coll = db.collection(c.name)
      if (c.name === keep) {
        await insertAll(coll, docs, { ignoreDuplicates: true })
      } else {
        await insertAll(coll, docs)
        const n = await coll.countDocuments({})
        if (n !== docs.length) throw new Error(`“${c.name}” has ${n} records after restoring but should have ${docs.length}.`)
      }
      done++
    }
    const restored = list.filter((c) => !isProtected(c.name))
    return { collections: restored.length, documents: restored.reduce((n, c) => n + c.documents, 0) }
  } finally {
    await zip.close()
  }
}

/** Writes a full backup of the live database to `file` (same zip as the Download button). */
async function snapshotToFile(file) {
  const out = fs.createWriteStream(file, { mode: 0o600 })
  out.setHeader = () => {} // streamDatabaseBackup is written for an HTTP response
  await streamDatabaseBackup(out)
}

/* ── jobs (restore runs in the background; the browser polls) ─────────────── */

const jobs = new Map() // id -> job
let busy = false
const JOB_KEEP_MS = 30 * 60 * 1000

const publicJob = (j) => ({
  status: j.status, phase: j.phase, detail: j.detail, startedAt: j.startedAt, finishedAt: j.finishedAt || null,
  result: j.result || null, error: j.error || null, rolledBack: !!j.rolledBack, rollbackFailed: !!j.rollbackFailed,
})

/** Progress of a restore job. Looked up by its random id (a capability), because during a restore nobody can be signed in. */
export const getRestoreJob = (id) => (jobs.has(id) ? publicJob(jobs.get(id)) : null)
export const isRestoreBusy = () => busy

/**
 * Starts the restore of `zipPath` in the background and returns the job id at once.
 * `actor` = { userId, name, role, gymId, ip } for the audit entry.
 */
export function startRestore({ zipPath, actor }) {
  if (busy) throw bad('A restore is already running.', 409)
  fs.mkdirSync(RESTORE_DIR, { recursive: true, mode: 0o700 })
  busy = true
  const id = randomToken(16)
  const job = { status: 'running', phase: 'starting', detail: {}, startedAt: new Date().toISOString() }
  jobs.set(id, job)
  setTimeout(() => jobs.delete(id), JOB_KEEP_MS).unref?.()

  const progress = (phase, detail) => { job.phase = phase; job.detail = detail || {} }
  const snapshot = path.join(RESTORE_DIR, `before-restore-${id}.zip`)

  ;(async () => {
    setMaintenance(true)
    const t0 = Date.now()
    try {
      progress('snapshot', {})
      try { await snapshotToFile(snapshot) }
      catch (e) { throw bad(`A safety copy of the current data couldn’t be made, so nothing was changed. (${e.message})`, 500) }

      try {
        job.result = { ...(await applyBackup(zipPath, { progress })), seconds: Math.round((Date.now() - t0) / 1000) }
      } catch (err) {
        progress('rolling-back', {})
        try { await applyBackup(snapshot, { progress, lenient: true }); job.rolledBack = true }
        catch (rbErr) { job.rollbackFailed = true; job.snapshotPath = snapshot; console.error('[restore] ROLLBACK FAILED — safety copy kept at', snapshot, rbErr.message) }
        throw err
      }

      progress('finishing', {})
      invalidateAllPermissions()
      await ensureGym().catch((e) => console.error('[restore] ensureGym failed:', e.message))
      job.status = 'done'; job.phase = 'done'
    } catch (err) {
      console.error('[restore] failed:', err.message)
      job.status = 'failed'
      job.error = err.status ? err.message : `The restore failed: ${err.message}`
    } finally {
      job.finishedAt = new Date().toISOString()
      setMaintenance(false)
      busy = false
      fs.promises.rm(zipPath, { force: true }).catch(() => {})
      if (!job.rollbackFailed) fs.promises.rm(snapshot, { force: true }).catch(() => {})
      await writeRestoreAudit(actor, job).catch((e) => console.error('[restore] audit entry failed:', e.message))
    }
  })()

  return id
}

async function writeRestoreAudit(actor, job) {
  // The restore replaced the gym (and users) data, so file the entry under a gym that exists now.
  const gym = (await Gym.exists({ _id: actor.gymId })) || (await Gym.findOne().select('_id').lean())
  if (!gym) return
  const ok = job.status === 'done'
  await AuditLog.create({
    gymId: gym._id, actorId: actor.userId, actorName: actor.name, actorRole: actor.role,
    action: ok ? 'data.restore' : 'data.restore_failed', entityType: 'export',
    summary: ok
      ? `Restored the database from a backup file (${job.result.collections} collections, ${job.result.documents} records) — all previous data was replaced`
      : `Database restore FAILED${job.rolledBack ? ' (rolled back — previous data was put back)' : job.rollbackFailed ? ' (rollback also failed — previous data may be missing)' : ' (nothing was changed)'}: ${job.error}`.slice(0, 480),
    ip: actor.ip,
  })
}
