/** What is wrong with a sound for the official library, or null: it must be M4A with AAC, mono, about 32 kbit/s. */
export const problemOfSound = (file: Buffer): string | null => { const read = readSound(file); return typeof read === 'string' ? read : null }

/** The length of a sound in milliseconds, or what is wrong with it. */
export function readSound(file: Buffer): number | string {
  if (file.length < 12 || file.toString('latin1', 4, 8) !== 'ftyp') return 'it is not M4A'
  const media = ['moov', 'trak', 'mdia'].reduce<Buffer | undefined>((box, name) => box && boxIn(box, name), file)
  const header = media && boxIn(media, 'mdhd')
  const kinds = media && ['minf', 'stbl', 'stsd'].reduce<Buffer | undefined>((box, name) => box && boxIn(box, name), media)
  const sound = kinds && boxIn(kinds.subarray(8), 'mp4a') // after the version and the number of kinds
  const details = sound && boxIn(sound.subarray(28), 'esds')
  const samples = boxIn(file, 'mdat')
  if (!header || !details || !samples) return 'it has no AAC sound'

  const channels = channelsIn(details)
  if (channels === null) return 'it has no AAC sound'
  if (channels !== 1) return 'it must be mono'
  const isLong = header[0] === 1
  const perSecond = header.readUInt32BE(isLong ? 20 : 12)
  const duration = isLong ? Number(header.readBigUInt64BE(24)) : header.readUInt32BE(16)
  const rate = Math.round(samples.length * 8 / (duration / perSecond) / 1000)
  return rate >= 16 && rate <= 80 ? duration / perSecond * 1000 : `it has ${rate} kbit/s, but should have about 32`
}

/** The contents of the first box with [name] directly in [box]. */
function boxIn(box: Buffer, name: string): Buffer | undefined {
  for (let at = 0; at + 8 <= box.length;) {
    let size = box.readUInt32BE(at)
    let start = at + 8
    if (size === 1 && at + 16 <= box.length) { size = Number(box.readBigUInt64BE(at + 8)); start = at + 16 }
    if (size === 0) size = box.length - at
    if (size < start - at) return undefined
    if (box.toString('latin1', at + 4, at + 8) === name) return box.subarray(start, at + size)
    at += size
  }
  return undefined
}

/** The number of channels in the AudioSpecificConfig, because the one in mp4a is often wrong. Null if it isn't AAC. */
function channelsIn(details: Buffer): number | null {
  let at = 4
  const next = (tag: number): boolean => {
    if (details[at++] !== tag) return false
    while ((details[at++] ?? 0) & 0x80); // the length, in up to 4 bytes
    return true
  }
  if (!next(3)) return null
  const flags = details[at + 2] ?? 0
  at += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x40 ? 1 + (details[at + 3] ?? 0) : 0) + (flags & 0x20 ? 2 : 0)
  if (!next(4) || details[at] !== 0x40) return null
  at += 13
  if (!next(5) || at + 2 > details.length) return null
  return (details.readUInt16BE(at) >> 3) & 0b1111
}
