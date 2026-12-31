// Makes the example files that are missing, and expected.json. An example that is there is never written again,
// because the apps have the same files. Run it with: node examples/make.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'

const here = import.meta.dirname
const sound = (kind: string) => readFileSync(join(here, 'sounds', `noise.${kind}`))

// ---- A zip writer of its own, because it must also make wrong zips ----

type Entry = {
  name: string
  data?: Uint8Array | string
  /** What the zip says, if that isn't true. */
  size?: number
  crc?: number
  link?: boolean
  locked?: boolean
  /** How the zip says that it's compressed. */
  method?: number
  /** Sizes only after the data, as Finder writes them. */
  streamed?: boolean
}

function zip(entries: Entry[], deflate = true): Buffer {
  const files: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? '')
    const name = Buffer.from(entry.name)
    const packed = deflate && data.length > 0 ? deflateRawSync(data) : data
    const crc = entry.crc ?? crc32(data)
    const size = entry.size ?? data.length
    const flags = 0x800 | (entry.streamed ? 8 : 0) | (entry.locked ? 1 : 0)
    const method = entry.method ?? (deflate && data.length > 0 ? 8 : 0)
    const fields = (hidden: boolean) => {
      const b = Buffer.alloc(26)
      b.writeUInt16LE(20, 0)
      b.writeUInt16LE(flags, 2)
      b.writeUInt16LE(method, 4)
      b.writeUInt16LE(0, 6)
      b.writeUInt16LE(0x5c21, 8) // 2026-01-01
      b.writeUInt32LE(hidden ? 0 : crc, 10)
      b.writeUInt32LE(hidden ? 0 : packed.length, 14)
      b.writeUInt32LE(hidden ? 0 : size, 18)
      b.writeUInt16LE(name.length, 22)
      return b
    }
    const signature = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
    const local = [signature(0x04034b50), fields(entry.streamed ?? false), name, packed]
    if (entry.streamed) {
      const after = Buffer.alloc(16)
      after.writeUInt32LE(0x08074b50, 0)
      after.writeUInt32LE(crc, 4)
      after.writeUInt32LE(packed.length, 8)
      after.writeUInt32LE(size, 12)
      local.push(after)
    }
    const rest = Buffer.alloc(14)
    rest.writeUInt32LE((((entry.link ? 0o120777 : entry.name.endsWith('/') ? 0o040755 : 0o100644) << 16) >>> 0), 6)
    rest.writeUInt32LE(at, 10)
    list.push(signature(0x02014b50), Buffer.from([20, 3]), fields(false), rest, name)
    files.push(...local)
    at += local.reduce((sum, b) => sum + b.length, 0)
  }
  const directory = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...files, directory, end])
}

// ---- Packages ----

type Json = Record<string, any>
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

const smallest = (): Json => ({
  type: 'sayready-package', format: 1, id: 'at-the-bakery', version: 1, title: 'At the bakery',
  parts: [{ id: 'buy-bread', title: 'Buy bread', sentences: [
    { id: 's1', text: 'Good morning, is this bread still warm?' },
    { id: 's2', text: "I'll take two rolls, please." },
  ] }],
})
const withVoice = (kind: string): Json => ({ ...smallest(), voices: [{ id: 'emma', name: 'Emma', sound: kind }] })
/** The sound of a voice with [count] Sentences, and when each of them begins and ends, in milliseconds. */
const sounds = (kind: string, folder = '', voice = 'emma', count = 2): Entry[] => [
  { name: `${folder}voices/${voice}.${kind}`, data: sound(kind) },
  { name: `${folder}voices/${voice}.json`, data: json(Object.fromEntries(Array.from({ length: count }, (_, i) => [`s${i + 1}`, [i * 60, i * 60 + 50]]))) },
]
/** A package with a voice whose times are [times]. */
const timed = (times: unknown) => zip([entry(withVoice('m4a')), sounds('m4a')[0]!, { name: 'voices/emma.json', data: typeof times === 'string' ? times : json(times) }])
const entry = (value: unknown, folder = ''): Entry => ({ name: `${folder}package.json`, data: json(value) })
/** The smallest package after [change]. */
const changed = (change: (p: Json) => void, start = smallest()) => { change(start); return zip([entry(start)]) }
const sentences = (count: number, text: (i: number) => string, from = 1) =>
  Array.from({ length: count }, (_, i) => ({ id: `s${from + i}`, text: text(from + i) }))
/** One Sentence with 10 words, another one for each number. */
const ten = (i: number) => `This is number ${i} of many Sentences in this part.`

const everything = (): Json => ({
  ...smallest(), version: 7, level: 'intermediate', category: 'daily-life',
  purpose: 'Buy bread and ask what is in it', description: 'Bakery, bread, roll, cake',
  author: 'MyNewWish', license: 'CC BY-SA 4.0',
  parts: [...smallest().parts, { id: 'ask-about-the-cake', title: 'Ask about the cake', sentences: [
    { id: 's3', text: 'Are there nuts in this cake?' },
    { id: 's4', text: 'Then I would like one piece to take away.' },
  ] }],
  voices: [
    { id: 'emma', name: 'Emma', accent: 'en-US', gender: 'female', sound: 'm4a' },
    { id: 'tom', name: 'Tom', accent: 'en-GB', sound: 'wav' },
  ],
})
const everythingFiles = (): Entry[] => [
  entry(everything()),
  { name: 'translations/zh-Hans.json', data: json({
    title: '在面包店', purpose: '买面包，并询问里面有什么', description: '面包店 面包 蛋糕',
    parts: { 'buy-bread': '买面包', 'ask-about-the-cake': '询问蛋糕' },
    sentences: { s1: '早上好，这个面包还是热的吗？', s2: '请给我两个小面包。', s3: '这个蛋糕里有坚果吗？', s4: '那我要一块带走。' },
  }) },
  { name: 'translations/de.json', data: json({ title: 'In der Bäckerei' }) },
  ...sounds('m4a', '', 'emma', 4), ...sounds('wav', '', 'tom', 4),
]

const small = { id: 'at-the-bakery', version: 1, title: 'At the bakery', level: null, parts: 1, sentences: 2, voices: [] as string[], languages: [] as string[] }
type Case = { name: string, about: string, make: () => Uint8Array, answer: Json }
const good = (name: string, about: string, make: () => Uint8Array, difference: Json = {}): Case =>
  ({ name, about, make, answer: { answer: 'ok', package: { ...small, ...difference } } })
const refused = (name: string, reason: string, about: string, make: () => Uint8Array, place: Json = {}): Case =>
  ({ name, about, make, answer: { answer: 'refused', reason, ...place } })
/** A field of package.json is wrong. */
const field = (name: string, where: string, about: string, change: (p: Json) => void, start?: () => Json) =>
  refused(name, 'wrong-field', about, () => changed(change, start?.()), { file: 'package.json', where })

const packages: Case[] = [
  good('good-smallest', 'Only the required fields, compressed', () => zip([entry(smallest())])),
  good('good-not-compressed', 'The same, but not compressed', () => zip([entry(smallest())], false)),
  good('good-everything', 'Every field, two languages, two voices', () => zip(everythingFiles()),
    { version: 7, level: 'intermediate', parts: 2, sentences: 4, voices: ['emma', 'tom'], languages: ['de', 'zh-Hans'] }),
  good('good-one-folder', 'All files are inside one folder', () => zip([{ name: 'bakery/' }, entry(withVoice('m4a'), 'bakery/'), ...sounds('m4a', 'bakery/')]),
    { voices: ['emma'] }),
  good('good-finder', 'Packed as Finder on a Mac does: one folder, sizes after the data, .DS_Store and __MACOSX', () => zip([
    { name: 'bakery/' }, entry(withVoice('m4a'), 'bakery/'), { name: '__MACOSX/' }, { name: '__MACOSX/bakery/' },
    { name: '__MACOSX/bakery/._package.json', data: Buffer.from([0, 5, 0x16, 7, 0, 2, 0, 0]) },
    { name: 'bakery/.DS_Store', data: Buffer.from([0, 0, 0, 1]) }, { name: 'bakery/voices/' }, ...sounds('m4a', 'bakery/'),
  ].map(e => ({ ...e, streamed: !e.name.endsWith('/') }))), { voices: ['emma'] }),
  good('good-unknown-fields', 'Fields and files that nobody knows yet are ignored', () => {
    const p = smallest(); p.mood = 'happy'; p.parts[0].picture = { file: 'a.png' }; p.parts[0].sentences[0].speed = 2
    return zip([entry(p), { name: 'pictures/a.png', data: 'x' }, { name: 'voices/nobody.m4a', data: 'x' }, { name: 'translations/readme.txt', data: 'x' }])
  }),
  good('good-mp3', 'A voice in MP3', () => zip([entry(withVoice('mp3')), ...sounds('mp3')]), { voices: ['emma'] }),
  good('good-wav', 'A voice in WAV', () => zip([entry(withVoice('wav')), ...sounds('wav')]), { voices: ['emma'] }),
  good('good-times-unknown-id', 'Times of a Sentence that the package doesn\'t have are ignored', () => timed({ s1: [0, 50], s2: [60, 110], s9: 'x' }), { voices: ['emma'] }),
  good('good-bom', 'package.json begins with a BOM', () => zip([{ name: 'package.json', data: '\uFEFF' + json(smallest()) }])),
  good('good-unknown-level', 'An unknown level counts as no level', () => changed(p => { p.level = 'expert' })),
  good('good-unknown-gender', 'An unknown gender of a voice counts as none', () => { const p = withVoice('m4a'); p.voices[0].gender = 'robot'; return zip([entry(p), ...sounds('m4a')]) }, { voices: ['emma'] }),
  good('good-longest', 'Everything as long as allowed: titles of 40 characters, 300 words in a part, 10 parts, an id of 60 characters', () => changed(p => {
    p.id = 'a'.repeat(60); p.title = 'T'.repeat(40); p.purpose = 'p'.repeat(100); p.description = 'd'.repeat(300)
    p.parts = Array.from({ length: 10 }, (_, i) => ({ id: `part-${i}`, title: 'P'.repeat(40), sentences: [{ id: `s-${i}`, text: `Hello ${i}.` }] }))
    p.parts[0].sentences = sentences(30, ten)
  }), { id: 'a'.repeat(60), title: 'T'.repeat(40), parts: 10, sentences: 39 }),
  good('good-dashes-are-not-words', 'A mark standing alone isn\'t a word, so this part has 300 words', () => changed(p => {
    p.parts[0].sentences = sentences(30, i => ten(i).replace(' of', ' - of'))
  }), { sentences: 30 }),

  refused('bad-not-a-zip', 'not-a-package', 'A text file with the name of a package', () => Buffer.from('Hello, I am a text.\n')),
  refused('bad-no-package-json', 'not-a-package', 'A zip without package.json', () => zip([{ name: 'photo.jpg', data: 'x' }])),
  refused('bad-two-folders', 'not-a-package', 'Two folders with a package.json each', () => zip([entry(smallest(), 'one/'), entry(smallest(), 'two/')])),
  refused('bad-folder-in-folder', 'not-a-package', 'package.json is two folders deep', () => zip([entry(smallest(), 'one/two/')])),
  refused('bad-type', 'not-a-package', 'The type is another one', () => changed(p => { p.type = 'sayready-library' }), { file: 'package.json', where: 'type' }),
  refused('bad-newer-format', 'newer-format', 'Format 2. The rest is different too, but the format is read first', () => zip([{ name: 'package.json', data: json({ type: 'sayready-package', format: 2, name: 'New' }) }]), { file: 'package.json', where: 'format' }),
  refused('bad-cut-off', 'damaged', 'The end of the file is missing', () => { const z = zip([entry(smallest())]); return z.subarray(0, z.length - 60) }),
  refused('bad-checksum', 'damaged', "The zip's checksum doesn't fit package.json", () => zip([{ ...entry(smallest()), crc: 1 }]), { file: 'package.json' }),
  refused('bad-size', 'damaged', 'A sound unpacks to 201 MB, but the zip says 1,000 bytes', () => zip([entry(withVoice('wav')), sounds('wav')[1]!, { name: 'voices/emma.wav', data: Buffer.alloc(201_000_000), size: 1000 }]), { file: 'voices/emma.wav' }),
  refused('bad-password', 'damaged', 'package.json needs a password', () => zip([{ ...entry(smallest()), locked: true }]), { file: 'package.json' }),
  refused('bad-compression', 'damaged', 'Compressed with bzip2, which not every phone can read', () => zip([{ ...entry(smallest()), method: 12 }]), { file: 'package.json' }),
  refused('bad-too-large-unpacked', 'too-large', 'A small file that unpacks to 220 MB', () => zip([entry(withVoice('wav')), ...['emma', 'tom'].map(id => ({ name: `voices/${id}.wav`, data: Buffer.alloc(110_000_000) }))])),
  refused('bad-too-many-files', 'too-large', '10,001 files', () => zip([entry(smallest()), ...Array.from({ length: 10_000 }, (_, i) => ({ name: `x/${i}` }))])),
  refused('bad-name-parent', 'dangerous-name', 'A name with ..', () => zip([entry(smallest()), { name: 'voices/../../evil.txt', data: 'x' }]), { file: 'voices/../../evil.txt' }),
  refused('bad-name-absolute', 'dangerous-name', 'An absolute name', () => zip([entry(smallest()), { name: '/etc/evil.txt', data: 'x' }]), { file: '/etc/evil.txt' }),
  refused('bad-name-drive', 'dangerous-name', 'An absolute name of Windows', () => zip([entry(smallest()), { name: 'C:/evil.txt', data: 'x' }]), { file: 'C:/evil.txt' }),
  refused('bad-name-backslash', 'dangerous-name', 'A name with \\', () => zip([entry(smallest()), { name: '..\\evil.txt', data: 'x' }]), { file: '..\\evil.txt' }),
  refused('bad-link', 'dangerous-name', 'A link to another file', () => zip([entry(smallest()), { name: 'link', data: '/etc/passwd', link: true }]), { file: 'link' }),
  refused('bad-name-twice', 'dangerous-name', 'Two files with the same name', () => zip([entry(smallest()), entry(smallest())]), { file: 'package.json' }),
  refused('bad-folder-twice', 'dangerous-name', 'The same folder is in the zip twice', () => zip([entry(smallest()), { name: 'x/' }, { name: 'x/' }]), { file: 'x/' }),
  refused('bad-json', 'wrong-json', "package.json isn't JSON", () => zip([{ name: 'package.json', data: '{ "type": "sayready-package", ' }]), { file: 'package.json' }),
  refused('bad-not-utf-8', 'wrong-json', "package.json isn't UTF-8", () => zip([{ name: 'package.json', data: Buffer.from(json({ ...smallest(), title: 'Café' }), 'latin1') }]), { file: 'package.json' }),

  field('bad-no-type', 'type', 'Without type', p => { delete p.type }),
  field('bad-no-format', 'format', 'Without format', p => { delete p.format }),
  field('bad-format-zero', 'format', 'Format 0', p => { p.format = 0 }),
  field('bad-no-id', 'id', 'Without id', p => { delete p.id }),
  field('bad-id-letters', 'id', 'Another letter in the id', p => { p.id = 'At_the_bakery' }),
  field('bad-id-too-long', 'id', 'An id of 61 characters', p => { p.id = 'a'.repeat(61) }),
  field('bad-no-version', 'version', 'Without version', p => { delete p.version }),
  field('bad-version-zero', 'version', 'Version 0', p => { p.version = 0 }),
  field('bad-version-not-whole', 'version', 'Version 1.5', p => { p.version = 1.5 }),
  field('bad-version-text', 'version', 'The version is a text', p => { p.version = '1' }),
  field('bad-no-title', 'title', 'Without title', p => { delete p.title }),
  field('bad-title-blank', 'title', 'The title has only a space', p => { p.title = ' ' }),
  field('bad-title-too-long', 'title', 'A title of 41 characters', p => { p.title = 'T'.repeat(41) }),
  field('bad-title-two-lines', 'title', 'A title of two lines', p => { p.title = 'At the\nbakery' }),
  field('bad-no-parts', 'parts', 'Without parts', p => { delete p.parts }),
  field('bad-parts-empty', 'parts', 'No part in parts', p => { p.parts = [] }),
  field('bad-too-many-parts', 'parts', '11 parts', p => { p.parts = Array.from({ length: 11 }, (_, i) => ({ id: `part-${i}`, title: 'Part', sentences: [{ id: `s${i}`, text: `Hello ${i}.` }] })) }),
  field('bad-no-part-id', 'parts[0].id', 'A part without id', p => { delete p.parts[0].id }),
  field('bad-part-id-letters', 'parts[0].id', 'Another letter in the id of a part', p => { p.parts[0].id = 'Buy bread' }),
  field('bad-part-title-two-lines', 'parts[0].title', 'The title of a part has two lines', p => { p.parts[0].title = 'Buy\nbread' }),
  field('bad-part-id-twice', 'parts[1].id', 'Two parts with the same id', p => { p.parts.push({ id: 'buy-bread', title: 'Pay', sentences: [{ id: 's3', text: 'Can I pay by card?' }] }) }),
  field('bad-no-part-title', 'parts[0].title', 'A part without title', p => { delete p.parts[0].title }),
  field('bad-part-title-too-long', 'parts[0].title', 'The title of a part has 41 characters', p => { p.parts[0].title = 'P'.repeat(41) }),
  field('bad-no-sentences', 'parts[0].sentences', 'A part without Sentences', p => { p.parts[0].sentences = [] }),
  field('bad-too-many-words', 'parts[0].sentences', '301 words in one part', p => { p.parts[0].sentences = [...sentences(30, ten), { id: 's31', text: 'Yes!' }] }),
  field('bad-no-sentence-id', 'parts[0].sentences[1].id', 'A Sentence without id', p => { delete p.parts[0].sentences[1].id }),
  field('bad-sentence-id-letters', 'parts[0].sentences[1].id', 'Another letter in the id of a Sentence', p => { p.parts[0].sentences[1].id = '../s2' }),
  field('bad-sentence-two-lines', 'parts[0].sentences[1].text', 'A Sentence of two lines', p => { p.parts[0].sentences[1].text = "I'll take\ntwo rolls." }),
  field('bad-sentence-id-twice', 'parts[1].sentences[0].id', 'The same Sentence id in two parts', p => { p.parts.push({ id: 'pay', title: 'Pay', sentences: [{ id: 's1', text: 'Can I pay by card?' }] }) }),
  field('bad-no-sentence-text', 'parts[0].sentences[1].text', 'A Sentence without words', p => { p.parts[0].sentences[1].text = '...' }),
  field('bad-sentence-twice', 'parts[0].sentences[1].text', 'The same words twice. Other capitals and marks make no difference', p => { p.parts[0].sentences[1].text = 'Good morning: is this BREAD still warm!' }),
  field('bad-category', 'category', "The category isn't an id", p => { p.category = 'Daily life' }),
  field('bad-purpose-too-long', 'purpose', 'A purpose of 101 characters', p => { p.purpose = 'p'.repeat(101) }),
  field('bad-purpose-two-lines', 'purpose', 'A purpose of two lines', p => { p.purpose = 'Buy bread\nand cake' }),
  field('bad-description-too-long', 'description', 'A description of 301 characters', p => { p.description = 'd'.repeat(301) }),
  field('bad-author', 'author', "The author isn't a text", p => { p.author = { name: 'Emma' } }),
  field('bad-author-two-lines', 'author', 'The author has two lines', p => { p.author = 'Emma\nTom' }),
  field('bad-license-two-lines', 'license', 'The license has two lines', p => { p.license = 'CC BY-SA\n4.0' }),
  field('bad-license', 'license', "The license isn't a text", p => { p.license = 4 }),
  field('bad-too-many-voices', 'voices', '31 voices', p => { p.voices = Array.from({ length: 31 }, (_, i) => ({ id: `v${i}`, name: 'Emma', sound: 'm4a' })) }),
  field('bad-no-voice-id', 'voices[0].id', 'A voice without id', p => { delete p.voices[0].id }, () => withVoice('m4a')),
  field('bad-voice-id-letters', 'voices[0].id', 'Another letter in the id of a voice', p => { p.voices[0].id = 'Emma' }, () => withVoice('m4a')),
  field('bad-voice-name-two-lines', 'voices[0].name', 'The name of a voice has two lines', p => { p.voices[0].name = 'Emma\nM.' }, () => withVoice('m4a')),
  field('bad-no-voice-sound', 'voices[0].sound', 'A voice without sound', p => { delete p.voices[0].sound }, () => withVoice('m4a')),
  field('bad-voice-id-twice', 'voices[1].id', 'Two voices with the same id', p => { p.voices.push({ ...p.voices[0], name: 'Tom' }) }, () => withVoice('m4a')),
  field('bad-voice-name-too-long', 'voices[0].name', 'The name of a voice has 31 characters', p => { p.voices[0].name = 'E'.repeat(31) }, () => withVoice('m4a')),
  field('bad-no-voice-name', 'voices[0].name', 'A voice without name', p => { delete p.voices[0].name }, () => withVoice('m4a')),
  field('bad-voice-accent', 'voices[0].accent', "The accent isn't a language tag", p => { p.voices[0].accent = 'American English' }, () => withVoice('m4a')),
  field('bad-voice-sound', 'voices[0].sound', 'A sound that isn\'t m4a, mp3 or wav', p => { p.voices[0].sound = 'ogg' }, () => withVoice('m4a')),
  refused('bad-missing-sound', 'missing-file', 'A voice without its sound', () => zip([entry(withVoice('m4a')), sounds('m4a')[1]!]), { file: 'voices/emma.m4a' }),
  refused('bad-missing-times', 'missing-file', 'A voice without the times of its Sentences', () => zip([entry(withVoice('m4a')), sounds('m4a')[0]!]), { file: 'voices/emma.json' }),
  refused('bad-times-json', 'wrong-json', "The times aren't JSON", () => timed('1 --> 2'), { file: 'voices/emma.json' }),
  ...([
    ['sentence', 'One Sentence has no times', { s1: [0, 50] }], ['one-number', 'Only the start of a Sentence', { s1: [0, 50], s2: [60] }],
    ['end-before-start', 'A Sentence that ends when it starts', { s1: [0, 50], s2: [60, 60] }], ['negative', 'A Sentence that starts before the sound', { s1: [0, 50], s2: [-1, 60] }],
    ['not-whole', 'Times that are not whole milliseconds', { s1: [0, 50], s2: [60.5, 110] }],
  ] as [string, string, Json][]).map(([name, about, times]) => refused(`bad-times-${name}`, 'wrong-field', about, () => timed(times), { file: 'voices/emma.json', where: 's2' })),
  refused('bad-translation-json', 'wrong-json', "A translation isn't JSON", () => zip([entry(smallest()), { name: 'translations/zh-Hans.json', data: '在面包店' }]), { file: 'translations/zh-Hans.json' }),
  refused('bad-translation-field', 'wrong-field', 'The meaning of a Sentence is a number', () => zip([entry(smallest()), { name: 'translations/zh-Hans.json', data: json({ sentences: { s2: 2 } }) }]), { file: 'translations/zh-Hans.json', where: 'sentences.s2' }),
]

// ---- Libraries ----

const address = 'https://example.com/library/index.json'
const listed = (id: string, more: Json = {}): Json => ({ id, version: 1, format: 1, url: `${id}-1.sayready`, size: 700, title: id, ...more })
const sum = (letter: string) => letter.repeat(64)
const emma = (more: Json = {}): Json => ({ id: 'model-emma', name: 'Emma', accent: 'en-US', gender: 'female', preview: { url: 'voice-model-emma.m4a', size: 25000, sha256: sum('e') }, ...more })
const tom = (more: Json = {}): Json => ({ id: 'model-tom', name: 'Tom', ...more })
const inVoice = (id: string, more: Json = {}): Json => ({ id, url: `a-1-${id}.sayready`, size: 900000, sha256: sum('a'), ...more })
const library = (entries: Json[], more: Json = {}): Json => ({ type: 'sayready-library', format: 1, name: 'My class', packages: entries, ...more })
type Shown = { id: string, url: string, voices?: Json[], needsUpdate?: true }
const shown = (id: string, url = `https://example.com/library/${id}-1.sayready`): Shown => ({ id, url })
type LibraryCase = { name: string, about: string, make: () => string, address?: string, official?: true, answer: Json }
const goodLibrary = (name: string, about: string, value: Json, difference: Json, more: Partial<LibraryCase> = {}): LibraryCase =>
  ({ name, about, make: () => json(value), answer: { answer: 'ok', library: { name: 'My class', categories: [], voices: [], packages: [shown('a')], leftOut: [], ...difference } }, ...more })
/** The second entry is wrong, and the others are shown. */
const broken = (name: string, about: string, wrong: Json, where: string, more: Partial<LibraryCase> = {}) =>
  goodLibrary(name, about, library([listed('a', { sha256: 'a'.repeat(64) }), { ...listed('b', { sha256: 'b'.repeat(64) }), ...wrong }, listed('c', { sha256: 'c'.repeat(64) })]),
    { packages: [shown('a'), shown('c')], leftOut: [{ entry: 1, where }] }, more)
const refusedLibrary = (name: string, reason: string, about: string, make: () => string, where?: string): LibraryCase =>
  ({ name, about, make, answer: { answer: 'refused', reason, ...(where ? { where } : {}) } })

const libraries: LibraryCase[] = [
  goodLibrary('good-smallest', 'Only the required fields', library([listed('a')]), {}),
  goodLibrary('good-empty', 'A library without packages', library([]), { packages: [] }),
  goodLibrary('good-everything', 'Every field', library([listed('a', {
    sha256: 'a'.repeat(64), level: 'beginner', category: 'daily-life', purpose: 'Buy bread', description: 'Bakery, bread', author: 'Emma', license: 'CC BY-SA 4.0',
    parts: ['Buy bread'], sentences: 2, firstSentences: ['Good morning, is this bread still warm?', "I'll take two rolls, please."],
    voices: [inVoice('model-emma')], translations: { 'zh-Hans': { title: '在面包店', purpose: '买面包', description: '面包店 面包' } },
  })], { categories: [{ id: 'daily-life', name: 'Daily life', translations: { 'zh-Hans': '日常生活' } }], voices: [emma()] }), {
    categories: ['daily-life'], voices: [{ id: 'model-emma', preview: 'https://example.com/library/voice-model-emma.m4a' }],
    packages: [{ ...shown('a'), voices: [{ id: 'model-emma', url: 'https://example.com/library/a-1-model-emma.sayready' }] }],
  }),
  goodLibrary('good-voices-of-each-scene', 'Two voices in the library, and each Scene lists only those it has', library(
    [listed('a', { voices: [inVoice('model-tom'), inVoice('model-emma', { url: 'https://example.com/files/emma.sayready' })] }), listed('b', { voices: [inVoice('model-emma')] }), listed('c')], { voices: [emma(), tom()] }), {
    voices: [{ id: 'model-emma', preview: 'https://example.com/library/voice-model-emma.m4a' }, { id: 'model-tom' }],
    packages: [
      { ...shown('a'), voices: [{ id: 'model-tom', url: 'https://example.com/library/a-1-model-tom.sayready' }, { id: 'model-emma', url: 'https://example.com/files/emma.sayready' }] },
      { ...shown('b'), voices: [{ id: 'model-emma', url: 'https://example.com/library/a-1-model-emma.sayready' }] }, shown('c'),
    ],
  }),
  ...([
    ['id', "The id of a voice isn't an id", { id: 'Tom' }],
    ['no-name', 'A voice without name', { name: undefined }], ['name-too-long', 'The name of a voice has 31 characters', { name: 'T'.repeat(31) }],
    ['accent', "The accent isn't a language tag", { accent: 'British English' }], ['preview-host', 'A preview on another host', { preview: { url: 'https://evil.example/tom.m4a', size: 25000 } }],
    ['preview-no-size', 'A preview without size', { preview: { url: 'tom.m4a' } }], ['preview-too-large', 'A preview of more than 1 MB', { preview: { url: 'tom.m4a', size: 1_000_001 } }],
  ] as [string, string, Json][]).map(([name, about, wrong]) => goodLibrary(`voice-${name}`, `${about}. The voice is left out, also in the Scenes`,
    library([listed('a', { voices: [inVoice('model-emma'), inVoice('model-tom')] })], { voices: [emma(), tom(wrong)] }), {
      voices: [{ id: 'model-emma', preview: 'https://example.com/library/voice-model-emma.m4a' }],
      packages: [{ ...shown('a'), voices: [{ id: 'model-emma', url: 'https://example.com/library/a-1-model-emma.sayready' }] }],
    })),
  goodLibrary('voice-id-twice', 'Two voices with the same id. The first one counts', library([listed('a')], { voices: [emma(), tom({ id: 'model-emma' })] }),
    { voices: [{ id: 'model-emma', preview: 'https://example.com/library/voice-model-emma.m4a' }] }),
  goodLibrary('good-unknown-fields', 'Fields that nobody knows yet are ignored', library([listed('a', { stars: 5 })], { color: 'red' }), {}),
  goodLibrary('good-relative-folders', 'Relative addresses, also in folders', library([listed('a'), listed('b', { url: 'travel/europe/b-1.sayready' })]),
    { packages: [shown('a'), shown('b', 'https://example.com/library/travel/europe/b-1.sayready')] }),
  goodLibrary('good-relative-after-question-mark', 'The address of the index has ? and #, which don\'t belong to its folder', library([listed('a')]), {}, { address: `${address}?class=1/2#top` }),
  goodLibrary('good-github', 'The address of a GitHub release. The server redirects, but only the address that was asked counts', library([listed('a')]),
    { packages: [shown('a', 'https://github.com/emma/scenes/releases/latest/download/a-1.sayready')] }, { address: 'https://github.com/emma/scenes/releases/latest/download/index.json' }),
  goodLibrary('good-full-address', 'A full address on the same host', library([listed('a', { url: 'https://example.com/files/a.zip' })]), { packages: [shown('a', 'https://example.com/files/a.zip')] }),
  goodLibrary('good-newer-package', 'A package with a newer format is shown, but needs a newer app', library([listed('a'), listed('b', { format: 2 })]),
    { packages: [shown('a'), { ...shown('b'), needsUpdate: true }] }),
  goodLibrary('good-broken-category', 'A broken category is left out', library([listed('a')], { categories: [{ id: 'work', name: 'Work' }, { id: 'My life', name: 'My life' }] }), { categories: ['work'] }),
  goodLibrary('good-no-checksum', 'Only the official library needs checksums', library([listed('a')]), {}),
  broken('official-no-checksum', 'In the official library, an entry without a checksum is left out', { sha256: undefined }, 'sha256', { official: true }),

  broken('entry-no-id', 'An entry without id', { id: undefined }, 'id'),
  broken('entry-id-twice', 'The same id again. The first one counts', { id: 'a' }, 'id'),
  broken('entry-no-version', 'An entry without version', { version: undefined }, 'version'),
  broken('entry-no-format', 'An entry without format', { format: undefined }, 'format'),
  broken('entry-no-title', 'An entry without title', { title: undefined }, 'title'),
  broken('entry-title-too-long', 'A title of 41 characters', { title: 'T'.repeat(41) }, 'title'),
  broken('entry-no-size', 'An entry without size', { size: undefined }, 'size'),
  broken('entry-checksum', "The checksum isn't 64 characters of lower-case hex", { sha256: 'B'.repeat(64) }, 'sha256'),
  broken('entry-too-many-first-sentences', 'Four first Sentences', { firstSentences: ['One.', 'Two.', 'Three.', 'Four.'] }, 'firstSentences'),
  broken('entry-category', "The category isn't an id", { category: 'Daily life' }, 'category'),
  broken('entry-purpose-too-long', 'A purpose of 101 characters', { purpose: 'p'.repeat(101) }, 'purpose'),
  broken('entry-description-too-long', 'A description of 301 characters', { description: 'd'.repeat(301) }, 'description'),
  broken('entry-author', "The author isn't a text", { author: 1 }, 'author'),
  broken('entry-license', "The license isn't a text", { license: 4 }, 'license'),
  broken('entry-too-many-parts', '11 parts', { parts: Array.from({ length: 11 }, (_, i) => `Part ${i}`) }, 'parts'),
  broken('entry-part-two-lines', 'The title of a part has two lines', { parts: ['Buy\nbread'] }, 'parts[0]'),
  broken('entry-sentences', 'The number of Sentences is a text', { sentences: '18' }, 'sentences'),
  broken('entry-too-many-voices', '31 voices', { voices: Array.from({ length: 31 }, (_, i) => inVoice(`v${i}`)) }, 'voices'),
  broken('entry-voice-no-id', 'A voice without id', { voices: [inVoice('x', { id: undefined })] }, 'voices[0].id'),
  broken('entry-voice-twice', 'The same voice twice', { voices: [inVoice('x'), inVoice('x')] }, 'voices[1].id'),
  broken('entry-voice-no-url', 'A voice without address', { voices: [inVoice('x', { url: undefined })] }, 'voices[0].url'),
  broken('entry-voice-url', 'A voice with .. in its path', { voices: [inVoice('x', { url: '../x.sayready' })] }, 'voices[0].url'),
  broken('entry-voice-no-size', 'A voice without size', { voices: [inVoice('x', { size: undefined })] }, 'voices[0].size'),
  broken('entry-voice-checksum', 'The checksum of a voice is too short', { voices: [inVoice('x', { sha256: 'abc' })] }, 'voices[0].sha256'),
  broken('official-voice-no-checksum', 'In the official library, a voice needs a checksum too', { voices: [inVoice('x', { sha256: undefined })] }, 'voices[0].sha256', { official: true }),
  broken('entry-translation', 'A translated title is a number', { translations: { 'zh-Hans': { title: 1 } } }, 'translations.zh-Hans.title'),
  broken('entry-no-url', 'An entry without address', { url: undefined }, 'url'),
  broken('entry-url-parent', 'A path with ..', { url: '../b-1.sayready' }, 'url'),
  broken('entry-url-parent-hidden', 'A path with .. written as %2e%2e', { url: 'x/%2e%2e/%2E%2E/b-1.sayready' }, 'url'),
  broken('entry-url-absolute-path', 'A path that begins with /', { url: '/b-1.sayready' }, 'url'),
  broken('entry-url-two-slashes', 'Another host without https:', { url: '//evil.example/b-1.sayready' }, 'url'),
  broken('entry-url-backslash', 'A path with \\', { url: 'x\\b-1.sayready' }, 'url'),
  broken('entry-url-other-host', 'A full address on another host', { url: 'https://evil.example/b-1.sayready' }, 'url'),
  broken('entry-url-host-as-user', 'Another host that looks like the right one', { url: 'https://example.com@evil.example/b-1.sayready' }, 'url'),
  broken('entry-url-http', 'A full address without HTTPS', { url: 'http://example.com/library/b-1.sayready' }, 'url'),

  refusedLibrary('bad-json', 'wrong-json', 'Not JSON', () => '<!doctype html><title>Not found</title>\n'),
  { ...refusedLibrary('bad-address-http', 'wrong-address', 'The index itself was asked for without HTTPS', () => json(library([listed('a')]))), address: 'http://example.com/library/index.json' },
  refusedLibrary('bad-type', 'not-a-library', 'The type is another one', () => json({ ...library([]), type: 'sayready-package' }), 'type'),
  refusedLibrary('bad-no-type', 'wrong-field', 'Without type', () => json({ ...library([]), type: undefined }), 'type'),
  refusedLibrary('bad-no-format', 'wrong-field', 'Without format', () => json({ ...library([]), format: undefined }), 'format'),
  refusedLibrary('bad-newer-format', 'newer-format', 'Format 2', () => json({ type: 'sayready-library', format: 2 }), 'format'),
  refusedLibrary('bad-no-name', 'wrong-field', 'Without name', () => json({ ...library([]), name: undefined }), 'name'),
  refusedLibrary('bad-no-packages', 'wrong-field', 'Without packages', () => json({ ...library([]), packages: undefined }), 'packages'),
  refusedLibrary('bad-too-large', 'too-large', 'More than 5 MB', () => json(library([])) + ' '.repeat(5_000_000)),
]

for (const [folder, end, cases] of [['packages', 'sayready', packages], ['libraries', 'json', libraries]] as const) {
  mkdirSync(join(here, folder), { recursive: true })
  for (const c of cases) {
    const path = join(here, folder, `${c.name}.${end}`)
    if (!existsSync(path)) writeFileSync(path, c.make())
  }
}
writeFileSync(join(here, 'expected.json'), json({
  format: 1,
  packages: packages.map(c => ({ example: `packages/${c.name}.sayready`, about: c.about, ...c.answer })),
  libraries: libraries.map(c => ({ example: `libraries/${c.name}.json`, about: c.about, address: c.address ?? address, ...(c.official ? { official: true } : {}), ...c.answer })),
}))
