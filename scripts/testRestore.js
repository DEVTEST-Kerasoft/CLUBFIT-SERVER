// Run: npm run test:restore   (no database, no network — MongoDB is replaced by a small in-memory fake)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import mongoose from 'mongoose'
import { ZipWriter } from '../utils/zipStream.js'
import { openZip } from '../utils/zipRead.js'
import crypto from 'node:crypto'
import { isoCBOR, isoBase64URL } from '@simplewebauthn/server/helpers'
import { base32Encode, base32Decode, generateTotpSecret, hotp, totpCode, verifyTotp, otpauthUri } from '../utils/totp.js'
import { encryptSecret, decryptSecret } from '../services/devMfa.service.js'
import { devPasskeyConfig, enrollmentOpen, enrollSecretMatches, ExpiringStore, verifyDevAssertion } from '../utils/devPasskey.js'
import { indexEntries, validateManifest, parseCollectionJson, inspectBackup, applyBackup } from '../services/dbRestore.service.js'

const { EJSON, ObjectId } = mongoose.mongo.BSON
let n = 0
const t = async (name, fn) => { await fn(); n++; console.log('  ✓', name) }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clubfit-restore-test-'))
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }))

async function makeZip(name, files) {
  const file = path.join(tmp, name)
  const out = fs.createWriteStream(file)
  const zip = new ZipWriter(out)
  for (const [fname, content] of Object.entries(files)) await zip.addBuffer(fname, content)
  await zip.finish()
  await new Promise((r) => out.end(r))
  return file
}
const rejects = async (p, re) => { try { await p } catch (e) { assert.match(e.message, re); assert.equal(e.status, 400); return } assert.fail('should have thrown') }

// A realistic backup: gyms + users (with an owner) + members + an audit log.
const gymId = new ObjectId(), ownerId = new ObjectId(), memberId = new ObjectId(), auditId = new ObjectId()
const docs = {
  gyms:      [{ _id: gymId, name: 'CLUBFIT', createdAt: new Date('2026-01-01T00:00:00Z') }],
  users:     [{ _id: ownerId, gymId, name: 'Owner', email: 'o@x.in', role: 'owner', isActive: true, passwordHash: '$2a$10$abc' }],
  members:   [{ _id: memberId, gymId, name: 'Rahul', membershipExpiryDate: new Date('2026-12-01T00:00:00Z') }],
  auditlogs: [{ _id: auditId, gymId, action: 'member.create', summary: 'old entry' }],
}
const manifestFor = (d, extra = {}) => JSON.stringify({
  app: 'CLUBFIT', format: 'mongodb-extended-json', database: 'clubfit-old', exportedAt: '2026-11-28T00:00:00.000Z',
  collections: Object.entries(d).map(([name, arr]) => ({ name, file: `${name}.json`, documents: arr.length })), ...extra,
})
const filesFor = (d, extra) => ({
  'README.txt': 'hi', 'manifest.json': manifestFor(d, extra),
  ...Object.fromEntries(Object.entries(d).map(([k, arr]) => [`${k}.json`, `[\n${arr.map((x) => EJSON.stringify(x)).join(',\n')}\n]\n`])),
})

// ── in-memory stand-in for the MongoDB driver's db ───────────────────────
function fakeDb(initial = {}, { failInsertFor = null } = {}) {
  const data = new Map(Object.entries(initial).map(([k, v]) => [k, [...v]]))
  const coll = (name) => ({
    deleteMany: async () => { data.set(name, []) },
    insertMany: async (arr) => {
      if (name === failInsertFor && !coll.failed) { coll.failed = true; throw new Error('simulated disk full') }
      const cur = data.get(name) || []
      const seen = new Set(cur.map((d) => String(d._id)))
      const dups = arr.filter((d) => seen.has(String(d._id)))
      data.set(name, [...cur, ...arr.filter((d) => !seen.has(String(d._id)))])
      if (dups.length) throw Object.assign(new Error('E11000'), { writeErrors: dups.map(() => ({ code: 11000 })) })
    },
    countDocuments: async () => (data.get(name) || []).length,
    estimatedDocumentCount: async () => (data.get(name) || []).length,
  })
  return { data, databaseName: 'clubfit-live', collection: coll, listCollections: () => ({ toArray: async () => [...data.keys()].map((name) => ({ name, type: 'collection' })) }) }
}
const useDb = (db) => { mongoose.connection.db = db }

await t('zip reader reads what the zip writer wrote (stored + deflate entries)', async () => {
  const file = await makeZip('a.zip', { 'one.json': '[1,2,3]', 'two.txt': 'x'.repeat(5000) })
  const zip = await openZip(file)
  assert.deepEqual(zip.entries.map((e) => e.name), ['one.json', 'two.txt'])
  assert.equal((await zip.read(zip.entries[0])).toString(), '[1,2,3]')
  assert.equal((await zip.read(zip.entries[1])).length, 5000)
  await zip.close()
})

await t('zip reader rejects non-zips, damaged data and zip bombs', async () => {
  const notZip = path.join(tmp, 'not.zip'); fs.writeFileSync(notZip, 'this is definitely not a zip file at all')
  await rejects(openZip(notZip), /isn’t a zip/)
  const good = await makeZip('b.zip', { 'x.json': '[1,2,3,4,5,6,7,8,9]' })
  const buf = fs.readFileSync(good)
  const flipped = Buffer.from(buf); flipped[40] ^= 0xff           // corrupt some of the entry data
  const damaged = path.join(tmp, 'damaged.zip'); fs.writeFileSync(damaged, flipped)
  const dz = await openZip(damaged)
  await rejects(dz.read(dz.entries[0]), /damaged|unpacked/)
  await dz.close()
  const big = await makeZip('big.zip', { 'big.json': 'a'.repeat(100000) })
  const bz = await openZip(big, { maxEntryBytes: 1000 })
  await rejects(bz.read(bz.entries[0]), /too large/)
  await bz.close()
})

await t('zip reader also reads archives made by other tools (stored method, no data descriptor)', async () => {
  // hand-built single stored entry
  const name = Buffer.from('s.json'), data = Buffer.from('[]')
  const { crc32 } = await import('../utils/zipStream.js')
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc32(data), 14); lh.writeUInt32LE(2, 18); lh.writeUInt32LE(2, 22); lh.writeUInt16LE(name.length, 26)
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt32LE(crc32(data), 16); cd.writeUInt32LE(2, 20); cd.writeUInt32LE(2, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(0, 42)
  const cdStart = lh.length + name.length + data.length
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(cd.length + name.length, 12); eocd.writeUInt32LE(cdStart, 16)
  const file = path.join(tmp, 'stored.zip'); fs.writeFileSync(file, Buffer.concat([lh, name, data, cd, name, eocd]))
  const zip = await openZip(file)
  assert.equal((await zip.read(zip.entries[0])).toString(), '[]')
  await zip.close()
})

await t('zip entries are indexed by file name; junk and folders are ignored; duplicates refused', () => {
  const e = (name, isDir = false) => ({ name, isDir })
  const idx = indexEntries([e('backup/'), e('backup/users.json'), e('__MACOSX/backup/._users.json'), e('backup/.DS_Store'), e('manifest.json')])
  assert.deepEqual([...idx.keys()].sort(), ['manifest.json', 'users.json'])
  assert.throws(() => indexEntries([e('a/x.json'), e('b/x.json')]), /two files/)
})

await t('manifest validation', () => {
  const ok = { app: 'CLUBFIT', format: 'mongodb-extended-json', collections: [{ name: 'users', documents: 2 }] }
  assert.equal(validateManifest(ok).length, 1)
  assert.throws(() => validateManifest({ ...ok, app: 'other' }), /another app/)
  assert.throws(() => validateManifest({ ...ok, format: 'csv' }), /format/)
  assert.throws(() => validateManifest({ ...ok, collections: [] }), /no collections/)
  assert.doesNotThrow(() => validateManifest({ ...ok, collections: [] }, { allowEmpty: true }))
  for (const name of ['../etc', 'system.users', 'a/b', '', 'x'.repeat(101), '$cmd']) assert.throws(() => validateManifest({ ...ok, collections: [{ name, documents: 1 }] }), /invalid name/, name)
  assert.throws(() => validateManifest({ ...ok, collections: [{ name: 'a', documents: 1 }, { name: 'a', documents: 1 }] }), /twice/)
  assert.throws(() => validateManifest({ ...ok, collections: [{ name: 'a', documents: -1 }] }), /count/)
})

await t('collection files: Extended JSON comes back as ObjectIds and Dates; bad shapes are rejected', () => {
  const [d] = parseCollectionJson(Buffer.from(EJSON.stringify([{ _id: memberId, at: new Date('2026-05-05T00:00:00Z') }]) ), 'x')
  assert.ok(d._id instanceof ObjectId); assert.ok(d.at instanceof Date)
  assert.equal(parseCollectionJson(Buffer.from('\ufeff[]'), 'x').length, 0)
  assert.throws(() => parseCollectionJson(Buffer.from('{"a":1}'), 'x'), /list of records/)
  assert.throws(() => parseCollectionJson(Buffer.from('[{"a":1}]'), 'x'), /_id/)
  assert.throws(() => parseCollectionJson(Buffer.from('not json'), 'x'), /valid JSON/)
})

await t('inspect accepts a good backup and reports what is inside', async () => {
  useDb(fakeDb())
  const file = await makeZip('good.zip', filesFor(docs))
  const s = await inspectBackup(file)
  assert.equal(s.totalDocuments, 4); assert.equal(s.collections.length, 4)
  assert.equal(s.owners[0].email, 'o@x.in'); assert.equal(s.sourceDatabase, 'clubfit-old')
  assert.ok(s.warnings.some((w) => /clubfit-live/.test(w))); assert.ok(s.warnings.some((w) => /audit log/.test(w)))
})

await t('inspect rejects wrong, incomplete or lock-out backups before anything is touched', async () => {
  useDb(fakeDb())
  await rejects(inspectBackup(await makeZip('nomanifest.zip', { 'users.json': '[]' })), /manifest\.json is missing/)
  await rejects(inspectBackup(await makeZip('count.zip', { ...filesFor(docs), 'members.json': '[]' })), /manifest says 1/)
  await rejects(inspectBackup(await makeZip('missing.zip', (() => { const f = filesFor(docs); delete f['members.json']; return f })())), /missing “members\.json”/)
  const noOwner = { ...docs, users: [{ ...docs.users[0], role: 'manager' }] }
  await rejects(inspectBackup(await makeZip('noowner.zip', filesFor(noOwner))), /no active owner/)
  const inactive = { ...docs, users: [{ ...docs.users[0], isActive: false }] }
  await rejects(inspectBackup(await makeZip('inactive.zip', filesFor(inactive))), /no active owner/)
  const { gyms, ...noGym } = docs
  await rejects(inspectBackup(await makeZip('nogym.zip', filesFor(noGym))), /no gym record/)
})

await t('restore erases the live data, writes the backup, keeps (and merges) the audit log', async () => {
  const stale = { _id: new ObjectId(), name: 'will be erased' }
  const liveAudit = { _id: new ObjectId(), action: 'live.entry' }
  const db = fakeDb({ members: [stale], gyms: [stale], leftovers: [stale], auditlogs: [liveAudit, docs.auditlogs[0]] })
  useDb(db)
  const phases = []
  const r = await applyBackup(await makeZip('apply.zip', filesFor(docs)), { progress: (p) => phases.push(p) })
  assert.equal(r.collections, 4); assert.equal(r.documents, 4)
  assert.deepEqual(db.data.get('members').map((d) => String(d._id)), [String(memberId)])
  assert.deepEqual(db.data.get('leftovers'), [])                       // not in the backup → emptied
  assert.equal(db.data.get('users')[0].passwordHash, '$2a$10$abc')     // written as-is
  assert.equal(db.data.get('auditlogs').length, 2)                     // live entry kept, duplicate id not doubled
  assert.ok(phases.includes('clearing') && phases.includes('restoring'))
})

await t('a failed insert surfaces as an error (the caller then rolls back from the safety copy)', async () => {
  const db = fakeDb({}, { failInsertFor: 'members' })
  useDb(db)
  await assert.rejects(applyBackup(await makeZip('fail.zip', filesFor(docs))), /simulated disk full/)
})

await t('the safety-copy path accepts an empty database (lenient)', async () => {
  useDb(fakeDb({ members: [{ _id: memberId }] }))
  const empty = await makeZip('empty.zip', { 'manifest.json': JSON.stringify({ app: 'CLUBFIT', format: 'mongodb-extended-json', collections: [] }) })
  await assert.rejects(applyBackup(empty), /no collections/)
  const r = await applyBackup(empty, { lenient: true })
  assert.equal(r.collections, 0)
})

await t('developer passkey config comes only from the environment', () => {
  assert.equal(devPasskeyConfig({}), null)
  assert.equal(devPasskeyConfig({ DEV_PASSKEY_ID: 'abc' }), null)
  const c = devPasskeyConfig({ DEV_PASSKEY_ID: ' abc ', DEV_PASSKEY_PUBLIC_KEY: Buffer.from([1, 2, 3]).toString('base64url'), DEV_PASSKEY_TRANSPORTS: 'hybrid, usb' })
  assert.equal(c.id, 'abc'); assert.deepEqual([...c.publicKey], [1, 2, 3]); assert.deepEqual(c.transports, ['hybrid', 'usb'])
})

await t('enrolment secret: must be long, compared in constant time', () => {
  assert.equal(enrollmentOpen({}), false); assert.equal(enrollmentOpen({ DEV_ENROLL_SECRET: 'short' }), false)
  const env = { DEV_ENROLL_SECRET: 'a-long-enough-secret-value' }
  assert.equal(enrollmentOpen(env), true)
  assert.equal(enrollSecretMatches('a-long-enough-secret-value', env), true)
  assert.equal(enrollSecretMatches('nope', env), false)
  assert.equal(enrollSecretMatches(undefined, env), false)
  assert.equal(enrollSecretMatches('anything', {}), false)
})

await t('one-time values expire and can be used once', () => {
  let now = 1000
  const s = new ExpiringStore(100, () => now)
  s.set('k', { a: 1 })
  assert.deepEqual(s.peek('k'), { a: 1 }); assert.deepEqual(s.take('k'), { a: 1 }); assert.equal(s.take('k'), undefined)
  s.set('k2', 1); now += 101; assert.equal(s.peek('k2'), undefined)
})

// A software "phone": an ES256 passkey that signs WebAuthn assertions the way a real authenticator does.
function softwarePasskey(rpID = 'admin.example.com') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = publicKey.export({ format: 'jwk' })
  const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]))
  const id = isoBase64URL.fromBuffer(crypto.randomBytes(16))
  const env = { DEV_PASSKEY_ID: id, DEV_PASSKEY_PUBLIC_KEY: Buffer.from(cose).toString('base64url') }
  function assert_({ challenge, origin = `https://${rpID}`, flags = 0x05, counter = 7, rp = rpID, key = privateKey, type = 'webauthn.get' }) {
    const clientDataJSON = Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
    const authData = Buffer.concat([crypto.createHash('sha256').update(rp).digest(), Buffer.from([flags]), Buffer.from([0, 0, 0, counter])])
    const signature = crypto.sign('sha256', Buffer.concat([authData, crypto.createHash('sha256').update(clientDataJSON).digest()]), key)
    return { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response: {
      clientDataJSON: isoBase64URL.fromBuffer(clientDataJSON), authenticatorData: isoBase64URL.fromBuffer(authData), signature: isoBase64URL.fromBuffer(signature) } }
  }
  return { env, cfg: devPasskeyConfig(env), sign: assert_ }
}

await t('developer passkey: a correct, user-verified assertion is accepted', async () => {
  const pk = softwarePasskey()
  const ctx = { expectedChallenge: 'chal-1', origin: 'https://admin.example.com', rpID: 'admin.example.com', cfg: pk.cfg }
  assert.equal(await verifyDevAssertion({ ...ctx, response: pk.sign({ challenge: 'chal-1' }) }), true)
  assert.equal(await verifyDevAssertion({ ...ctx, response: pk.sign({ challenge: 'chal-1', counter: 0 }) }), true) // synced passkeys report 0
})

await t('developer passkey: wrong challenge, origin, site, key, missing fingerprint/face check or no config are all refused', async () => {
  const pk = softwarePasskey()
  const other = softwarePasskey()
  const ctx = { expectedChallenge: 'chal-1', origin: 'https://admin.example.com', rpID: 'admin.example.com', cfg: pk.cfg }
  assert.equal(await verifyDevAssertion({ ...ctx, response: pk.sign({ challenge: 'chal-2' }) }), false)                       // replay / wrong challenge
  assert.equal(await verifyDevAssertion({ ...ctx, response: pk.sign({ challenge: 'chal-1', origin: 'https://evil.example' }) }), false)
  assert.equal(await verifyDevAssertion({ ...ctx, response: pk.sign({ challenge: 'chal-1', rp: 'evil.example' }) }), false)    // phishing site
  assert.equal(await verifyDevAssertion({ ...ctx, response: pk.sign({ challenge: 'chal-1', flags: 0x01 }) }), false)           // user present but NOT verified
  assert.equal(await verifyDevAssertion({ ...ctx, response: pk.sign({ challenge: 'chal-1', key: crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey }) }), false) // someone else's key
  assert.equal(await verifyDevAssertion({ ...ctx, response: other.sign({ challenge: 'chal-1' }) }), false)                      // a different passkey
  assert.equal(await verifyDevAssertion({ ...ctx, cfg: null, response: pk.sign({ challenge: 'chal-1' }) }), false)             // nothing configured
  assert.equal(await verifyDevAssertion({ ...ctx, expectedChallenge: undefined, response: pk.sign({ challenge: 'chal-1' }) }), false)
  assert.equal(await verifyDevAssertion({ ...ctx, response: { id: pk.cfg.id } }), false)                                       // garbage
})

await t('authenticator codes match the RFC 6238 test vectors', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'))
  assert.equal(hotp(base32Decode(secret), 1, 8), '94287082')             // T = 59 s
  assert.equal(totpCode(secret, 59_000), '287082')
  assert.equal(totpCode(secret, 1111111109_000), '081804')
  assert.equal(totpCode(secret, 2000000000_000), '279037')
  assert.equal(base32Decode(base32Encode(Buffer.from('hello world'))).toString(), 'hello world')
  assert.equal(generateTotpSecret().length, 32)
})

await t('authenticator codes: clock drift allowed, replay and junk refused', () => {
  const secret = generateTotpSecret(), now = 1_800_000_000_000
  const code = totpCode(secret, now)
  const r = verifyTotp(secret, code, { now }); assert.equal(r.ok, true)
  assert.equal(verifyTotp(secret, code, { now, lastStep: r.step }).ok, false)          // same code twice
  assert.equal(verifyTotp(secret, ` ${code.slice(0, 3)} ${code.slice(3)} `, { now }).ok, true) // typed with a space
  assert.equal(verifyTotp(secret, code, { now: now + 30_000 }).ok, true)                // one step late
  assert.equal(verifyTotp(secret, code, { now: now + 120_000 }).ok, false)              // too old
  for (const bad of ['', '12345', '1234567', 'abcdef', null, undefined]) assert.equal(verifyTotp(secret, bad, { now }).ok, false, String(bad))
  assert.equal(verifyTotp(secret, code === '000000' ? '000001' : '000000', { now }).ok, false)
  const uri = otpauthUri({ secret, account: 'Developer', issuer: 'CLUBFIT Restore' })
  assert.ok(uri.startsWith('otpauth://totp/CLUBFIT%20Restore%3ADeveloper?secret=' + secret))
})

await t('the saved authenticator secret is encrypted and tied to the server key', () => {
  const env = { DEV_MFA_KEY: 'key-one' }
  const blob = encryptSecret('JBSWY3DPEHPK3PXP', env)
  assert.ok(!blob.includes('JBSWY3DPEHPK3PXP'))
  assert.equal(decryptSecret(blob, env), 'JBSWY3DPEHPK3PXP')
  assert.throws(() => decryptSecret(blob, { DEV_MFA_KEY: 'key-two' }))
  const [iv, tag, enc] = blob.split('.')
  assert.throws(() => decryptSecret([iv, tag, (enc[0] === 'A' ? 'B' : 'A') + enc.slice(1)].join('.'), env))   // tampered
  assert.notEqual(encryptSecret('x', env), encryptSecret('x', env))                              // fresh IV each time
})

await t('restore never touches the developer authenticator collection', async () => {
  const secretDoc = { _id: new ObjectId(), key: 'restore', totpSecretEnc: 'keep-me' }
  const db = fakeDb({ dev_security: [secretDoc], members: [{ _id: new ObjectId() }] })
  useDb(db)
  const withDev = { ...docs, dev_security: [{ _id: new ObjectId(), key: 'restore', totpSecretEnc: 'attacker-supplied' }] }
  const r = await applyBackup(await makeZip('dev.zip', filesFor(withDev)))
  assert.deepEqual(db.data.get('dev_security'), [secretDoc])      // not erased, not replaced
  assert.equal(r.collections, 4)                                  // the protected one isn't counted
})

console.log(`\n${n} groups passed`)
process.exit(0)
