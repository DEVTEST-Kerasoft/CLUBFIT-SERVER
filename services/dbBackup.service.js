import mongoose from 'mongoose'
import Gym from '../models/Gym.js'
import DevSecurity from '../models/DevSecurity.js'
import { ZipWriter } from '../utils/zipStream.js'

/**
 * Full database backup: every collection in the database as its own JSON file, zipped.
 *
 * The files are MongoDB Extended JSON (ObjectIds as {"$oid": ...}, dates as {"$date": ...}), one JSON
 * array per collection, so they import straight into a new Atlas cluster with MongoDB Compass
 * ("Import Data") or `mongoimport --jsonArray`, keeping the original _ids, references and dates.
 * The README.txt inside the zip says how.
 *
 * Streamed: documents are read through a cursor, compressed and sent as they arrive, so the size of
 * the database does not matter to server memory.
 */

const { EJSON } = mongoose.mongo.BSON
let running = false

export const isBackupRunning = () => running

const stamp = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) // YYYY-MM-DD

function readme({ dbName, exportedAt, collections }) {
  const total = collections.reduce((n, c) => n + c.documents, 0)
  return [
    'CLUBFIT database backup',
    '====================',
    `Taken:       ${exportedAt.toISOString()}`,
    `Database:    ${dbName}`,
    `Collections: ${collections.length}   Documents: ${total}`,
    '',
    'WHAT IS IN HERE',
    '  One <collection>.json file per collection, in MongoDB Extended JSON (a JSON array).',
    '  manifest.json lists every collection with its document count and indexes.',
    '  Uploaded images (profile photos, transformation photos, logos) live in Cloudinary, not in the',
    '  database: the files here only hold their web addresses. Keep your Cloudinary account too.',
    '',
    'KEEP IT SAFE',
    '  This backup holds everything: member details, staff accounts (password hashes), PIN hashes, waivers',
    '  and payment records. Store it somewhere private and never email or share it.',
    '',
    'RESTORE INTO A NEW MONGODB ATLAS DATABASE',
    '  1. In Atlas, create the cluster and a database user, then copy the connection string.',
    '  2. Unzip this file. Then EITHER:',
    '',
    '     a) MongoDB Compass: connect, create a database, and for each collection use',
    '        "Add Data" > "Import JSON or CSV file", pick the matching .json file, and choose JSON.',
    '',
    '     b) Command line (MongoDB Database Tools), from inside the unzipped folder:',
    '',
    '        for f in *.json; do',
    '          [ "$f" = "manifest.json" ] && continue',
    '          mongoimport --uri "<YOUR_ATLAS_CONNECTION_STRING>" --db <DATABASE_NAME> \\',
    '            --collection "${f%.json}" --file "$f" --jsonArray',
    '        done',
    '',
    '  3. Point the server at the new database: set MONGO_URI in server/.env to the Atlas connection string',
    '     (include the database name) and restart. Indexes are recreated automatically on start.',
    '',
  ].join('\n')
}

async function* collectionJson(cursor, counter) {
  yield '[\n'
  let first = true
  for await (const doc of cursor) {
    counter.n++
    yield (first ? '' : ',\n') + EJSON.stringify(doc) // relaxed Extended JSON
    first = false
  }
  yield '\n]\n'
}

/**
 * Streams the zip into `res`. Resolves with a summary once everything has been handed to the
 * network; rejects if the download was cancelled or the database failed part-way.
 */
export async function streamDatabaseBackup(res) {
  if (running) throw Object.assign(new Error('A backup is already being prepared. Please wait a minute and try again.'), { status: 429 })
  running = true
  try {
    const db = mongoose.connection.db
    const exportedAt = new Date()
    const infos = (await db.listCollections({}, { nameOnly: false }).toArray())
      // dev_security (the developer's authenticator secret) is never exported: it must not travel in a backup file.
      .filter((c) => c.type !== 'view' && !c.name.startsWith('system.') && c.name !== DevSecurity.collection.name)
      .sort((a, b) => a.name.localeCompare(b.name))

    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', `attachment; filename="clubfit-database-backup-${stamp()}.zip"`)
    res.setHeader('Cache-Control', 'no-store')

    const zip = new ZipWriter(res)
    const collections = []
    // The README comes first in the zip but needs the counts, so the counts come from the DB up front.
    for (const info of infos) {
      collections.push({ name: info.name, documents: await db.collection(info.name).estimatedDocumentCount() })
    }
    await zip.addBuffer('README.txt', readme({ dbName: db.databaseName, exportedAt, collections }), { mtime: exportedAt })

    const manifest = { app: 'CLUBFIT', format: 'mongodb-extended-json', database: db.databaseName, exportedAt: exportedAt.toISOString(), collections: [] }
    let documents = 0
    for (const info of infos) {
      const coll = db.collection(info.name)
      const counter = { n: 0 }
      await zip.addStream(`${info.name}.json`, collectionJson(coll.find({}, { batchSize: 500 }), counter), { mtime: exportedAt })
      let indexes = []
      try { indexes = await coll.indexes() } catch { /* index list is informational only */ }
      manifest.collections.push({ name: info.name, file: `${info.name}.json`, documents: counter.n, options: info.options || {}, indexes })
      documents += counter.n
    }
    manifest.totalDocuments = documents
    await zip.addBuffer('manifest.json', JSON.stringify(manifest, null, 2), { mtime: exportedAt })

    const { bytes } = await zip.finish()
    await new Promise((resolve, reject) => {
      if (res.writableFinished) return resolve()
      res.once('finish', resolve); res.once('close', () => (res.writableFinished ? resolve() : reject(new Error('The download was cancelled before it finished.'))))
      res.end()
    })
    return { bytes, collections: infos.length, documents }
  } finally {
    running = false
  }
}

/** Remembers that a backup was completed (this is what clears the reminders). */
export async function recordBackup(gymId, userId, { bytes, collections, documents }) {
  await Gym.updateOne({ _id: gymId }, {
    $set: { 'backup.lastAt': new Date(), 'backup.lastBy': userId, 'backup.lastSizeBytes': bytes, 'backup.lastCollections': collections, 'backup.lastDocuments': documents },
    $unset: { 'backup.reminderSentAt': 1 },
  })
}
