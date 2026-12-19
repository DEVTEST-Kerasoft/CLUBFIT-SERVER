import zlib from 'node:zlib'
import { Readable } from 'node:stream'

/**
 * A small streaming ZIP writer (deflate, data descriptors), so a database backup can be sent to the
 * browser while it is still being read from MongoDB, without holding it in memory and without adding
 * a dependency. Entries are written one after another; call finish() last.
 *
 *   const zip = new ZipWriter(res)
 *   await zip.addBuffer('README.txt', Buffer.from('hello'))
 *   await zip.addStream('members.json', asyncIterableOfStringsOrBuffers)
 *   await zip.finish()
 *
 * Limits: classic ZIP (no ZIP64), so each file and the whole archive must stay under 4 GB, and there can be at
 * most 65,535 files. A gym's data is nowhere near that. Throws if a limit would be crossed.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(buf, crc = 0) {
  let c = (crc ^ 0xffffffff) >>> 0
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function dosDateTime(d) {
  const year = Math.max(1980, d.getFullYear())
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

const U32_MAX = 0xffffffff
const FLAGS = 0x0808 // bit 3: sizes/CRC follow the data; bit 11: file names are UTF-8

export class ZipWriter {
  constructor(out) {
    this.out = out
    this.offset = 0
    this.entries = []
    this.failed = null
    out.once?.('close', () => { if (!out.writableFinished) this.failed = this.failed || new Error('The download was cancelled before it finished.') })
    out.once?.('error', (e) => { this.failed = this.failed || e })
  }

  /** Write a chunk, waiting for the destination to drain. Rejects if the destination went away. */
  async _write(buf) {
    if (this.failed) throw this.failed
    this.offset += buf.length
    if (this.offset > U32_MAX) throw new Error('Backup is too large for a single ZIP file.')
    if (this.out.write(buf)) return
    await new Promise((resolve, reject) => {
      const done = () => { cleanup(); this.failed ? reject(this.failed) : resolve() }
      const cleanup = () => { this.out.off('drain', done); this.out.off('close', done); this.out.off('error', done) }
      this.out.once('drain', done); this.out.once('close', done); this.out.once('error', done)
    })
  }

  /** Add a file whose content arrives as an (async) iterable of strings / Buffers. */
  async addStream(name, source, { mtime = new Date() } = {}) {
    if (this.entries.length >= 0xffff) throw new Error('Too many files for a single ZIP file.')
    const nameBuf = Buffer.from(name, 'utf8')
    const { time, date } = dosDateTime(mtime)
    const offset = this.offset

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)            // version needed
    lh.writeUInt16LE(FLAGS, 6)
    lh.writeUInt16LE(8, 8)             // deflate
    lh.writeUInt16LE(time, 10)
    lh.writeUInt16LE(date, 12)
    // crc / sizes (14..25) stay 0: they follow in the data descriptor
    lh.writeUInt16LE(nameBuf.length, 26)
    await this._write(Buffer.concat([lh, nameBuf]))

    let crc = 0, usize = 0, csize = 0
    async function* tap() {
      for await (const chunk of source) {
        const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')
        crc = crc32(b, crc); usize += b.length
        yield b
      }
    }
    const input = Readable.from(tap(), { objectMode: false })
    const deflate = zlib.createDeflateRaw({ level: 6 })
    input.on('error', (e) => deflate.destroy(e))
    input.pipe(deflate)
    for await (const chunk of deflate) {
      csize += chunk.length
      await this._write(chunk)
    }
    if (usize > U32_MAX) throw new Error('A file in the backup is too large for a single ZIP file.')

    const dd = Buffer.alloc(16)
    dd.writeUInt32LE(0x08074b50, 0)
    dd.writeUInt32LE(crc >>> 0, 4)
    dd.writeUInt32LE(csize, 8)
    dd.writeUInt32LE(usize, 12)
    await this._write(dd)

    this.entries.push({ nameBuf, time, date, crc: crc >>> 0, csize, usize, offset })
  }

  addBuffer(name, buf, opts) {
    return this.addStream(name, [Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'utf8')], opts)
  }

  /** Write the central directory and end the archive (does not end the destination stream). */
  async finish() {
    const cdStart = this.offset
    for (const e of this.entries) {
      const h = Buffer.alloc(46)
      h.writeUInt32LE(0x02014b50, 0)
      h.writeUInt16LE(20, 4)           // version made by
      h.writeUInt16LE(20, 6)           // version needed
      h.writeUInt16LE(FLAGS, 8)
      h.writeUInt16LE(8, 10)
      h.writeUInt16LE(e.time, 12)
      h.writeUInt16LE(e.date, 14)
      h.writeUInt32LE(e.crc, 16)
      h.writeUInt32LE(e.csize, 20)
      h.writeUInt32LE(e.usize, 24)
      h.writeUInt16LE(e.nameBuf.length, 28)
      h.writeUInt32LE(e.offset, 42)
      await this._write(Buffer.concat([h, e.nameBuf]))
    }
    const cdSize = this.offset - cdStart
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(this.entries.length, 8)
    end.writeUInt16LE(this.entries.length, 10)
    end.writeUInt32LE(cdSize, 12)
    end.writeUInt32LE(cdStart, 16)
    await this._write(end)
    return { bytes: this.offset, files: this.entries.length }
  }
}
