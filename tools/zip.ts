import { crc32, inflateRawSync } from 'node:zlib'
import { Refused, type Reason } from './problems.ts'

const MOST_PACKAGE_BYTES = 50_000_000
const MOST_UNPACKED_BYTES = 200_000_000
const MOST_FILES = 10_000

const LOCAL = 0x04034b50
const LISTED = 0x02014b50
const END = 0x06054b50

const refuse = (reason: Reason, message: string, file?: string): never => {
  throw new Refused({ reason, message, ...(file ? { file } : {}) })
}

/** All files in a zip by their name. Every limit counts what is really there, not what the zip says. */
export function readZip(zip: Buffer): Map<string, Buffer> {
  if (zip.length > MOST_PACKAGE_BYTES) refuse('too-large', 'the file is larger than 50 MB')
  const files = new Map<string, Buffer>()
  let left = MOST_UNPACKED_BYTES
  const names = new Set<string>()
  for (const entry of list(zip)) {
    if (isDangerous(entry.name)) refuse('dangerous-name', 'a name must be a path inside the package, without .. and \\', entry.name)
    if (entry.isLink) refuse('dangerous-name', 'links are not allowed', entry.name)
    if (names.has(entry.name)) refuse('dangerous-name', 'this name is in the zip twice', entry.name)
    names.add(entry.name)
    if (entry.name.endsWith('/')) continue // a folder
    if (files.size === MOST_FILES) refuse('too-large', 'it has more than 10,000 files')
    const data = unpack(zip, entry, left)
    left -= data.length
    files.set(entry.name, data)
  }
  return files
}

type Entry = { name: string, isLink: boolean, isLocked: boolean, method: number, crc: number, packedSize: number, size: number, at: number }

/** The list at the end of the zip. The copies of these fields before each file aren't used, because some programs leave them empty. */
function list(zip: Buffer): Entry[] {
  const looksLikeZip = zip.length >= 4 && zip.readUInt32LE(0) === LOCAL
  let end = zip.length - 22
  while (end >= 0 && zip.readUInt32LE(end) !== END) end--
  if (end < 0) return looksLikeZip ? refuse('damaged', 'the end of the zip is missing') : refuse('not-a-package', 'the file is not a zip')
  const entries: Entry[] = []
  let at = zip.readUInt32LE(end + 16)
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    if (at + 46 > end || zip.readUInt32LE(at) !== LISTED) refuse('damaged', 'the list of files in the zip is damaged')
    const nameEnd = at + 46 + zip.readUInt16LE(at + 28)
    entries.push({
      name: zip.toString('utf8', at + 46, nameEnd),
      isLink: (zip.readUInt32LE(at + 38) >>> 28) === 0o12,
      isLocked: (zip.readUInt16LE(at + 8) & 1) === 1,
      method: zip.readUInt16LE(at + 10),
      crc: zip.readUInt32LE(at + 16),
      packedSize: zip.readUInt32LE(at + 20),
      size: zip.readUInt32LE(at + 24),
      at: zip.readUInt32LE(at + 42),
    })
    at = nameEnd + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return entries
}

const isDangerous = (name: string) =>
  name === '' || name.startsWith('/') || /[\\\0]/.test(name) || /^[a-z]:/i.test(name) || name.split('/').includes('..')

function unpack(zip: Buffer, entry: Entry, left: number): Buffer {
  const { name, at } = entry
  if (entry.isLocked) refuse('damaged', 'it needs a password', name)
  if (at + 30 > zip.length || zip.readUInt32LE(at) !== LOCAL) refuse('damaged', 'the zip is damaged here', name)
  const start = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28)
  if (start + entry.packedSize > zip.length) refuse('damaged', 'the zip is damaged here', name)
  const packed = zip.subarray(start, start + entry.packedSize)
  const data = entry.method === 0 ? packed
    : entry.method === 8 ? inflate(packed, Math.min(entry.size, left))
    : refuse('damaged', 'it is compressed in a way that is not supported', name)
  if (data === 'broken') return refuse('damaged', 'it can\'t be unpacked', name)
  if (data === 'larger' ? entry.size > left : data.length > left) refuse('too-large', 'it unpacks to more than 200 MB')
  if (data === 'larger' || data.length !== entry.size) return refuse('damaged', 'its size is not the one in the zip', name)
  if (crc32(data) !== entry.crc) refuse('damaged', 'its checksum is wrong', name)
  return data
}

/** Stops as soon as there is more than [most]. */
function inflate(packed: Buffer, most: number): Buffer | 'larger' | 'broken' {
  try {
    const data = inflateRawSync(packed, { maxOutputLength: Math.max(most, 1) })
    return data.length > most ? 'larger' : data
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 'larger' : 'broken'
  }
}

/** The same bytes for the same files on every computer: not compressed, because sounds don't get smaller, and without the time. */
export function writeZip(files: Map<string, Buffer>): Buffer {
  const before: Buffer[] = []
  const listed: Buffer[] = []
  let at = 0
  for (const [path, data] of files) {
    const name = Buffer.from(path)
    const fields = Buffer.alloc(26)
    fields.writeUInt16LE(20, 0)
    fields.writeUInt16LE(0x800, 2) // names are UTF-8
    fields.writeUInt16LE(0x21, 8) // 1980-01-01
    fields.writeUInt32LE(crc32(data), 10)
    fields.writeUInt32LE(data.length, 14)
    fields.writeUInt32LE(data.length, 18)
    fields.writeUInt16LE(name.length, 22)
    const place = Buffer.alloc(14)
    place.writeUInt32LE(at, 10)
    before.push(number(LOCAL), fields, name, data)
    listed.push(number(LISTED), Buffer.from([20, 0]), fields, place, name)
    at += 30 + name.length + data.length
  }
  const all = Buffer.concat(listed)
  const end = Buffer.alloc(18)
  end.writeUInt16LE(files.size, 4)
  end.writeUInt16LE(files.size, 6)
  end.writeUInt32LE(all.length, 8)
  end.writeUInt32LE(at, 12)
  return Buffer.concat([...before, all, number(END), end])
}

function number(value: number): Buffer {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(value)
  return bytes
}
