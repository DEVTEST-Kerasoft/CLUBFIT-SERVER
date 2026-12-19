import fs from 'node:fs'
import zlib from 'node:zlib'
import { crc32 } from './zipStream.js'

/**
 * A small ZIP reader for restoring a database backup, with no dependency (the counterpart of ZipWriter in
 * zipStream.js). Reads the central directory of a ZIP file on disk and extracts entries one at a time.
 *
 * Handles "stored" and "deflate" entries, which is what every zip tool writes. Refuses encrypted archives
 * and ZIP64 (> 4 GB / > 65,535 files). Every entry is checked against its CRC-32, and an entry that would
 * unpack to more than `maxEntryBytes` is rejected while it is being inflated (zip-bomb guard).
 */
const bad = (msg) => Object.assign(new Error(msg), { status: 400 })

async function readAt(fh, position, length) {
  const buf = Buffer.alloc(length)
  let got = 0
  while (got < length) {
    const { bytesRead } = await fh.read(buf, got, length - got, position + got)
    if (!bytesRead) throw bad('The zip file looks damaged (it ends too early).')
    got += bytesRead
  }
  return buf
}

/** Opens `filePath` and resolves to { entries, read(entry), close() }. Each entry: { name, method, crc, csize, usize, offset }. */
export async function openZip(filePath, { maxEntries = 2000, maxEntryBytes = 300 * 1024 * 1024, maxTotalBytes = 1024 * 1024 * 1024 } = {}) {
  const fh = await fs.promises.open(filePath, 'r')
  try {
    const { size } = await fh.stat()
    if (size < 22) throw bad('That file isn’t a zip archive.')

    // End-of-central-directory record: within the last 64 KB (the zip comment can push it back).
    const tailLen = Math.min(size, 22 + 0xffff)
    const tail = await readAt(fh, size - tailLen, tailLen)
    let eocd = -1
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
    }
    if (eocd < 0) throw bad('That file isn’t a zip archive.')

    const total = tail.readUInt16LE(eocd + 10)
    const cdSize = tail.readUInt32LE(eocd + 12)
    const cdOffset = tail.readUInt32LE(eocd + 16)
    if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw bad('Zip64 archives aren’t supported. Use the backup file exactly as downloaded.')
    if (total > maxEntries) throw bad('That zip has too many files to be a CLUBFIT backup.')
    if (cdOffset + cdSize > size) throw bad('The zip file looks damaged.')

    const cd = await readAt(fh, cdOffset, cdSize)
    const entries = []
    let p = 0, declared = 0
    for (let i = 0; i < total; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw bad('The zip file looks damaged.')
      const flags = cd.readUInt16LE(p + 8)
      const method = cd.readUInt16LE(p + 10)
      const crc = cd.readUInt32LE(p + 16)
      const csize = cd.readUInt32LE(p + 20)
      const usize = cd.readUInt32LE(p + 24)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      const offset = cd.readUInt32LE(p + 42)
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen)
      p += 46 + nameLen + extraLen + commentLen
      if (flags & 1) throw bad('Password-protected zips aren’t supported.')
      declared += usize
      entries.push({ name, method, crc, csize, usize, offset, isDir: name.endsWith('/') })
    }
    if (declared > maxTotalBytes) throw bad('That zip is too large to be a CLUBFIT backup.')

    async function read(entry) {
      if (entry.usize > maxEntryBytes) throw bad(`“${entry.name}” is too large to restore.`)
      const lh = await readAt(fh, entry.offset, 30)
      if (lh.readUInt32LE(0) !== 0x04034b50) throw bad('The zip file looks damaged.')
      const start = entry.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28)
      const raw = entry.csize ? await readAt(fh, start, entry.csize) : Buffer.alloc(0)
      let data
      if (entry.method === 0) data = raw
      else if (entry.method === 8) {
        try { data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, entry.usize) }) }
        catch { throw bad(`“${entry.name}” couldn’t be unpacked — the zip looks damaged.`) }
      } else throw bad(`“${entry.name}” uses a compression method that isn’t supported.`)
      if (data.length !== entry.usize || crc32(data) !== entry.crc) throw bad(`“${entry.name}” is damaged (checksum mismatch).`)
      return data
    }

    return { entries, read, close: () => fh.close() }
  } catch (err) {
    await fh.close().catch(() => {})
    throw err
  }
}
