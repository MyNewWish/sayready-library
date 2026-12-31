// What an author and MyNewWish see: the commands, run on folders on this computer.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { folderPlace, gitHubPlace, type Place } from '../tools/places.ts'
import { publish } from '../tools/publish.ts'
import { readLibrary } from '../tools/read-library.ts'
import { readPackage } from '../tools/read-package.ts'
import { verify, waitForRelease } from '../tools/verify.ts'

const root = join(import.meta.dirname, '..')
const temporary: string[] = []
let work = ''
let library = ''
let releases = ''

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'library-test-'))
  temporary.push(work)
  library = join(work, 'library')
  releases = join(work, 'releases')
  write('library.json', { name: 'Test', categories: [{ id: 'travel', name: 'Travel', translations: { 'zh-Hans': '旅行' } }] })
  write('removed.json', { ids: ['old-scene'] })
  write('voices.json', { voices: [] })
  addScene('at-the-station')
  addScene('in-the-taxi')
})
after(() => temporary.forEach(folder => rmSync(folder, { recursive: true, force: true })))

function write(path: string, value: unknown) {
  mkdirSync(dirname(join(library, path)), { recursive: true })
  writeFileSync(join(library, path), typeof value === 'string' || value instanceof Uint8Array ? value : JSON.stringify(value))
}
const scene = (id: string, more = {}) => ({
  type: 'sayready-package', format: 1, id, version: 1, level: 'beginner', category: 'travel', title: `Title of ${id}`,
  purpose: 'Find your way', description: 'Way, road', author: 'MyNewWish', license: 'CC BY-SA 4.0',
  parts: [{ id: 'ask', title: 'Ask', sentences: [
    { id: 's1', text: 'Excuse me, where is the exit?' }, { id: 's2', text: 'Is it far from here?' }, { id: 's3', text: 'Thank you!' }, { id: 's4', text: 'Goodbye.' },
  ] }], ...more,
})
const addScene = (id: string, more = {}) => write(`scenes/${id}/package.json`, scene(id, more))
const noise = readFileSync(join(root, 'examples/sounds/noise.m4a'))
const voice = (id: string, name: string, more = {}) =>
  ({ id: `model-${id}`, name, accent: 'en-US', gender: 'female', model: 'model', voice: id, license: 'Apache-2.0', source: 'https://example.com', ...more })
/** Puts voices into voices.json, each with its preview. */
function addVoices(...voices: ReturnType<typeof voice>[]) {
  write('voices.json', { voices })
  for (const { id } of voices) write(`voices/${id}.m4a`, noise)
}
const times = { s1: [0, 100], s2: [110, 200], s3: [210, 300], s4: [310, 400] }
/** Gives the Scene in-the-taxi these voices. */
function speakTaxi(voices: ReturnType<typeof voice>[], more = {}, sound = noise) {
  rmSync(join(library, 'scenes/in-the-taxi/voices'), { recursive: true, force: true })
  addScene('in-the-taxi', { voices: voices.map(({ id, name, accent, gender }) => ({ id, name, accent, gender, sound: 'm4a' })), ...more })
  for (const { id } of voices) {
    write(`scenes/in-the-taxi/voices/${id}.m4a`, sound)
    write(`scenes/in-the-taxi/voices/${id}.json`, times)
  }
}
const [heart, emma] = [voice('heart', 'Heart'), voice('emma', 'Emma', { accent: 'en-GB' })]
function run(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, 'tools/library.ts'), ...args], { encoding: 'utf8' })
  return { ok: status === 0, output: stdout + stderr }
}
const check = () => run('check', library, '--last', releases)
const publishNow = () => run('publish', library, '--to', releases)
function assertRefused(result: { ok: boolean, output: string }, ...messages: (string | RegExp)[]) {
  assert.equal(result.ok, false, result.output)
  for (const message of messages) assert.match(result.output, typeof message === 'string' ? new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : message)
}
function assertOk(result: { ok: boolean, output: string }) { assert.equal(result.ok, true, result.output) }
const release = (number: number) => Object.fromEntries(readdirSync(join(releases, `release-${number}`)).sort()
  .map(name => [name, readFileSync(join(releases, `release-${number}`, name))]))

test('a right library passes the check', () => {
  const result = check()
  assertOk(result)
  assert.match(result.output, /2 Scenes/)
})

test('the library in this repository passes the check', () => assertOk(run('check')))

test('the Scenes that are built into the app pass the check, and none of them has the id of a Scene in the library', () => {
  assertOk(run('check', 'builtin'))
  const scenes = (folder: string) => readdirSync(join(root, folder, 'scenes'))
  assert.deepEqual(scenes('builtin').filter(id => scenes('library').includes(id)), [])
})

test('all mistakes are named at once, each with its file and field', () => {
  addScene('at-the-station', { title: 'T'.repeat(41), level: 'easy', purpose: undefined })
  write('scenes/in-the-taxi/package.json', '{ oops')
  assertRefused(check(), 'scenes/at-the-station/package.json: title: it has 41 characters', 'scenes/at-the-station/package.json: level:',
    'scenes/at-the-station/package.json: purpose:', 'scenes/in-the-taxi/package.json: it is not JSON')
})

const officialRules: [string, object, string][] = [
  ['no level', { level: undefined }, 'level:'],
  ['no category', { category: undefined }, 'category:'],
  ['an unknown category', { category: 'cooking' }, 'category: "cooking" is not in library.json'],
  ['no purpose', { purpose: undefined }, 'purpose:'],
  ['no description', { description: undefined }, 'description:'],
  ['no author', { author: undefined }, 'author:'],
  ['no license', { license: ' ' }, 'license:'],
  ['another id than its folder', { id: 'other' }, 'id: it must be the name of its folder, "at-the-station"'],
  ['2 Sentences in a part', { parts: [{ id: 'a', title: 'A', sentences: scene('x').parts[0]!.sentences.slice(0, 2) }] }, 'parts[0].sentences: it has 2 Sentences, but must have 3 to 12'],
  ['13 Sentences in a part', { parts: [{ id: 'a', title: 'A', sentences: Array.from({ length: 13 }, (_, i) => ({ id: `s${i}`, text: `Number ${i}.` })) }] }, 'parts[0].sentences: it has 13'],
  ['a Sentence of 26 words', { parts: [{ id: 'a', title: 'A', sentences: [...scene('x').parts[0]!.sentences, { id: 'long', text: 'word '.repeat(25) + 'end.' }] }] }, 'parts[0].sentences[4].text: it has 26 words'],
  ['a Sentence without a mark at the end', { parts: [{ id: 'a', title: 'A', sentences: [...scene('x').parts[0]!.sentences, { id: 'open', text: 'And then' }] }] }, 'parts[0].sentences[4].text: it must end in'],
  ['a Sentence that is not English', { parts: [{ id: 'a', title: 'A', sentences: [...scene('x').parts[0]!.sentences, { id: 'zh', text: '你好.' }] }] }, 'parts[0].sentences[4].text: it must be in English'],
]
for (const [what, change, message] of officialRules) test(`the official library refuses ${what}`, () => {
  addScene('at-the-station', change)
  assertRefused(check(), `scenes/at-the-station/package.json: ${message}`)
})

test('two Scenes with the same title are refused', () => {
  addScene('in-the-taxi', { title: 'TITLE OF at-the-station' })
  assertRefused(check(), 'scenes/in-the-taxi/package.json: title: "at-the-station" has the same title')
})

test('a file with a wrong name is found, and a meaning for a Sentence that is not there', () => {
  write('scenes/in-the-taxi/translation/zh-Hans.json', {})
  write('scenes/in-the-taxi/translations/zh-Hans.json', { sentences: { s9: '你好' }, parts: { pay: '付钱' } })
  assertRefused(check(), 'scenes/in-the-taxi/translation/zh-Hans.json: ', 'zh-Hans.json: sentences.s9:', 'zh-Hans.json: parts.pay:')
})

test('Recorded voices of the official library are M4A with AAC, mono and about 32 kbit/s', () => {
  const sounds = { 'examples/sounds/noise.m4a': null, 'examples/sounds/noise.mp3': 'not M4A', 'tests/sounds/stereo.m4a': 'mono', 'tests/sounds/large.m4a': 'kbit/s' }
  addVoices(emma)
  speakTaxi([emma])
  for (const [sound, message] of Object.entries(sounds)) {
    write('scenes/in-the-taxi/voices/model-emma.m4a', readFileSync(join(root, sound)))
    if (message) assertRefused(check(), new RegExp(`scenes/in-the-taxi/voices/model-emma\\.m4a: .*${message}`))
    else assertOk(check())
  }
  addScene('in-the-taxi', { voices: [{ id: 'model-emma', name: 'Emma', accent: 'en-GB', gender: 'female', sound: 'wav' }] })
  rmSync(join(library, 'scenes/in-the-taxi/voices/model-emma.m4a'))
  write('scenes/in-the-taxi/voices/model-emma.wav', readFileSync(join(root, 'examples/sounds/noise.wav')))
  assertRefused(check(), 'voices[0].sound: ')
})

test('a mistake of one kind does not hide the others', () => {
  const [first, ...others] = scene('x').parts[0]!.sentences
  addScene('at-the-station', { title: 'T'.repeat(41), description: 'Дорога', parts: [{ id: 'a', title: 'A', sentences: [{ ...first, text: 'And then' }, ...others] }] })
  write('scenes/at-the-station/notes.txt', 'x')
  assertRefused(check(), 'package.json: title: it has 41', 'package.json: description: it must be', 'parts[0].sentences[0].text: it must end in', 'at-the-station/notes.txt: ')
})

test('the check refuses a Scene that is too large to be packed', () => {
  write('scenes/in-the-taxi/translations/de.json', { later: 'x'.repeat(51_000_000) })
  assertRefused(check(), 'in-the-taxi-1.sayready: ', '50 MB')
})

test('an id that was removed never comes back', () => {
  addScene('old-scene')
  assertRefused(check(), 'scenes/old-scene', 'was removed')
})

test('the first release has the index and all packages, and each fits its size and checksum', () => {
  assertOk(publishNow())
  const files = release(1)
  assert.deepEqual(Object.keys(files), ['at-the-station-1.sayready', 'in-the-taxi-1.sayready', 'index.json', 'removed.json'])
  const read = readLibrary(files['index.json']!, { address: 'https://example.com/index.json', official: true })
  assert.ok(read.answer === 'ok' && read.leftOut.length === 0)
  for (const entry of read.library.packages) {
    const file = files[entry.address.replace('https://example.com/', '')]!
    assert.equal(entry.size, file.length)
    assert.equal(entry.sha256, createHash('sha256').update(file).digest('hex'))
    const inside = readPackage(file)
    assert.ok(inside.answer === 'ok' && inside.package.id === entry.id)
  }
  const index = JSON.parse(files['index.json']!.toString())
  assert.deepEqual(index.categories, [{ id: 'travel', name: 'Travel', translations: { 'zh-Hans': '旅行' } }])
  const { size: _, sha256: __, ...first } = index.packages[0]
  assert.deepEqual(first, {
    id: 'at-the-station', version: 1, format: 1, url: 'at-the-station-1.sayready', level: 'beginner', category: 'travel', title: 'Title of at-the-station',
    purpose: 'Find your way', description: 'Way, road', author: 'MyNewWish', license: 'CC BY-SA 4.0', parts: ['Ask'], sentences: 4,
    firstSentences: ['Excuse me, where is the exit?', 'Is it far from here?', 'Thank you!'],
  })
})

test('build makes the same files as a release, and says how large each package is', () => {
  const build = join(work, 'build')
  const make = () => run('build', library, '--to', build)
  const made = make()
  assertOk(made)
  assert.match(made.output, /at-the-station\s+version 1\s+1 KB/)
  assertOk(publishNow())
  assert.deepEqual(Object.fromEntries(readdirSync(build).sort().map(name => [name, readFileSync(join(build, name))])), release(1))
  // a change before publishing needs no higher version, and nothing old stays
  rmSync(join(library, 'scenes/in-the-taxi'), { recursive: true })
  addScene('at-the-station', { version: 2 })
  assertOk(make())
  assert.deepEqual(readdirSync(build).sort(), ['at-the-station-2.sayready', 'index.json', 'removed.json'])
})

test('each voice of a Scene gets a package of its own, and one has no voice', () => {
  addVoices(heart, emma, voice('unused', 'Nobody'))
  speakTaxi([heart, emma])
  assertOk(publishNow())
  const files = release(1)
  assert.deepEqual(Object.keys(files), ['at-the-station-1.sayready', 'in-the-taxi-1-model-emma.sayready', 'in-the-taxi-1-model-heart.sayready', 'in-the-taxi-1.sayready',
    'index.json', 'removed.json', 'voice-model-emma.m4a', 'voice-model-heart.m4a'])
  const voicesIn = (name: string) => { const read = readPackage(files[name]!); assert.ok(read.answer === 'ok'); return [read.package.voices.map(v => v.name), read.files.size] }
  assert.deepEqual(voicesIn('in-the-taxi-1.sayready'), [[], 1])
  assert.deepEqual(voicesIn('in-the-taxi-1-model-emma.sayready'), [['Emma'], 3])
  const index = JSON.parse(files['index.json']!.toString())
  const about = (name: string) => ({ url: name, size: files[name]!.length, sha256: createHash('sha256').update(files[name]!).digest('hex') })
  // the model and license are not for users
  assert.deepEqual(index.voices, [
    { id: 'model-heart', name: 'Heart', accent: 'en-US', gender: 'female', preview: about('voice-model-heart.m4a') },
    { id: 'model-emma', name: 'Emma', accent: 'en-GB', gender: 'female', preview: about('voice-model-emma.m4a') },
  ])
  assert.equal(index.packages[0].voices, undefined)
  assert.deepEqual(index.packages[1].voices, [
    { id: 'model-heart', ...about('in-the-taxi-1-model-heart.sayready') }, { id: 'model-emma', ...about('in-the-taxi-1-model-emma.sayready') },
  ])
})

test('a new voice needs no higher version, and leaves the other packages as they are', () => {
  addVoices(heart, emma)
  speakTaxi([heart])
  assertOk(publishNow())
  speakTaxi([emma, heart])
  assertOk(publishNow())
  for (const name of ['in-the-taxi-1.sayready', 'in-the-taxi-1-model-heart.sayready']) assert.deepEqual(release(2)[name], release(1)[name])
  assert.ok(release(2)['in-the-taxi-1-model-emma.sayready'])
})

test('a changed or removed voice needs a higher version', () => {
  addVoices(heart, emma)
  speakTaxi([heart, emma])
  assertOk(publishNow())
  speakTaxi([heart])
  assertRefused(check(), 'scenes/in-the-taxi/package.json: version: voice "model-emma" changed', 'version 2')
  speakTaxi([heart, emma])
  write('scenes/in-the-taxi/voices/model-heart.m4a', Buffer.concat([noise, Buffer.from([0, 0, 0, 8, 0x66, 0x72, 0x65, 0x65])]))
  assertRefused(check(), 'voice "model-heart" changed')
  speakTaxi([heart, emma])
  write('scenes/in-the-taxi/voices/model-heart.json', { ...times, s4: [320, 400] })
  assertRefused(check(), 'voice "model-heart" changed')
  speakTaxi([heart], { version: 2 })
  assertOk(check())
})

const voiceRules: [string, () => void, string][] = [
  ['a voice that is not in voices.json', () => { addVoices(heart); speakTaxi([emma]) }, 'in-the-taxi/package.json: voices[0].id: "model-emma" is not in voices.json'],
  ['another name than in voices.json', () => { addVoices(heart); speakTaxi([{ ...heart, name: 'Hart' }]) }, 'in-the-taxi/package.json: voices[0].name: it must be "Heart"'],
  ['a Sentence that ends after the sound', () => { addVoices(heart); speakTaxi([heart]); write('scenes/in-the-taxi/voices/model-heart.json', { ...times, s4: [310, 9000] }) }, 'in-the-taxi/voices/model-heart.json: s4: it ends after 9000 ms'],
  ['a voice without preview', () => write('voices.json', { voices: [heart] }), 'voices/model-heart.m4a: the preview of this voice is missing'],
  ['a preview without voice', () => write('voices/old.m4a', noise), 'voices/old.m4a: no voice'],
  ['an id that does not say the model and kind', () => addVoices(voice('en_GB-cori-high', 'Cori', { id: 'cori' })), 'voices.json: voices[0].id: it must be made from model and voice: "model-en-gb-cori-high"'],
  ['two voices that users cannot tell apart', () => addVoices(voice('cori-high', 'Cori'), voice('cori-medium', 'Cori')), 'voices.json: voices[1].name: '],
  ['a voice without license', () => addVoices(voice('heart', 'Heart', { license: undefined })), 'voices.json: voices[0].license: it is missing'],
  ['a voice without gender', () => addVoices(voice('heart', 'Heart', { gender: undefined })), 'voices.json: voices[0].gender: '],
]
for (const [what, change, message] of voiceRules) test(`the official library refuses ${what}`, () => {
  change()
  assertRefused(check(), message)
})

test('publishing again without a change makes no release, also after new line ends and spaces', () => {
  assertOk(publishNow())
  write('scenes/in-the-taxi/package.json', JSON.stringify(scene('in-the-taxi'), null, 4).replaceAll('\n', '\r\n'))
  const again = publishNow()
  assertOk(again)
  assert.match(again.output, /Nothing changed/)
  assert.deepEqual(readdirSync(releases), ['release-1'])
})

test('the same content always gives the same file, so that a checksum tells whether something changed', () => {
  assertOk(publishNow())
  // Never change this value: then every published package would count as changed
  assert.equal(createHash('sha256').update(release(1)['at-the-station-1.sayready']!).digest('hex'), '80e72af18d91dc0d21282ba170cec5f6f51ab4a90de8a387c2617041ab8afb3a')
  addScene('in-the-taxi', { version: 2 })
  assertOk(publishNow())
  assert.deepEqual(release(2)['at-the-station-1.sayready'], release(1)['at-the-station-1.sayready'])
})

test('a changed package needs a higher version', () => {
  assertOk(publishNow())
  addScene('in-the-taxi', { title: 'In a taxi' })
  assertRefused(check(), 'scenes/in-the-taxi/package.json: version: ', 'version 2')
  assertRefused(publishNow(), 'version 2')
  write('scenes/at-the-station/translations/zh-Hans.json', { title: '在车站' })
  assertRefused(check(), 'scenes/at-the-station/package.json: version: ')
  addScene('in-the-taxi', { version: 2, title: 'In a taxi' })
  addScene('at-the-station', { version: 2 })
  assertOk(check())
})

test('a version never goes down', () => {
  addScene('in-the-taxi', { version: 5 })
  assertOk(publishNow())
  addScene('in-the-taxi', { version: 4, title: 'In a taxi' })
  assertRefused(check(), 'scenes/in-the-taxi/package.json: version: ')
})

test('a removed package has to be in removed.json, and stays there', () => {
  assertOk(publishNow())
  rmSync(join(library, 'scenes/in-the-taxi'), { recursive: true })
  assertRefused(check(), 'removed.json: ', '"in-the-taxi"')
  write('removed.json', { ids: ['old-scene', 'in-the-taxi'] })
  assertOk(publishNow())
  assert.ok(!('in-the-taxi-1.sayready' in release(2)))
  write('removed.json', { ids: ['old-scene'] })
  addScene('in-the-taxi', { version: 2 })
  assertRefused(check(), 'removed.json: ', '"in-the-taxi"')
})

test('a last release that is not right stops everything', () => {
  assertOk(publishNow())
  addScene('at-the-station', { version: 2 })
  writeFileSync(join(releases, 'release-1', 'index.json'), '{ "type": "sayready-library", "format": 1, "name": "Test", "packages": [{}] }')
  assertRefused(publishNow(), 'index.json')
  rmSync(join(releases, 'release-1', 'index.json'))
  assertRefused(publishNow(), 'index.json is missing')
  assert.deepEqual(readdirSync(releases), ['release-1'])
})

test('if a step fails, the last release stays the latest and no draft is left', async () => {
  assertOk(publishNow())
  addScene('at-the-station', { version: 2 })
  const failing: ((place: Place) => Partial<Place>)[] = [
    place => ({ upload: async (draft, files) => { await place.upload(draft, files.slice(0, 1)); throw new Error('connection lost') } }),
    place => ({ upload: (draft, files) => place.upload(draft, files.slice(1)) }), // one is missing without an error
    () => ({ publish: async () => { throw new Error('connection lost') } }),
  ]
  for (const change of failing) {
    const place = folderPlace(releases)
    await assert.rejects(publish(library, { ...place, ...change(place) }, () => {}))
    assert.deepEqual(readdirSync(releases), ['release-1'])
  }
  assertOk(publishNow())
  assert.deepEqual(readdirSync(releases), ['release-1', 'release-2'])
})

test('verify finds a release whose files do not fit', async () => {
  assertOk(publishNow())
  const address = 'https://example.com/latest/index.json'
  const online = async (url: string) => {
    const path = join(releases, 'release-1', url.replace('https://example.com/latest/', ''))
    return existsSync(path) ? new Response(readFileSync(path)) : new Response(null, { status: 404 })
  }
  assert.deepEqual(await verify(address, online), [])
  cpSync(join(releases, 'release-1', 'at-the-station-1.sayready'), join(releases, 'release-1', 'in-the-taxi-1.sayready'))
  assert.match((await verify(address, online)).join(), /in-the-taxi-1\.sayready: /)
  renameSync(join(releases, 'release-1', 'in-the-taxi-1.sayready'), join(releases, 'gone'))
  assert.match((await verify(address, online)).join(), /in-the-taxi-1\.sayready: .*404/)
})

test('after publishing it waits until the address gives the new index', async () => {
  let asked = 0
  const online = async () => new Response(++asked < 3 ? 'old' : 'new')
  await waitForRelease('https://example.com/index.json', Buffer.from('new'), online, 0)
  assert.equal(asked, 3)
  asked = 0
  await waitForRelease('https://example.com/index.json', Buffer.from('new'), async () => { if (++asked < 3) throw new Error('no connection'); return new Response('new') }, 0)
  await assert.rejects(waitForRelease('https://example.com/index.json', Buffer.from('other'), online, 0), /still gives another index/)
})

test('on GitHub, only a clear "not found" means that there is no release yet', async () => {
  const answering = (stderr: string) => gitHubPlace('owner/repository', async ([, address]) => {
    if (address === 'repos/owner/repository') return '{}'
    throw Object.assign(new Error('gh failed'), { stderr })
  })
  assert.equal(await answering('gh: Not Found (HTTP 404)').latest(), null)
  await assert.rejects(answering('gh: Bad Gateway (HTTP 502)').latest())
  await assert.rejects(gitHubPlace('owner/gone', async () => { throw Object.assign(new Error('gh failed'), { stderr: 'HTTP 404' }) }).latest())
})

test('verify wants HTTPS for the address and every redirect', async () => {
  const redirects: Record<string, string> = { 'https://example.com/a/index.json': 'http://example.com/b/index.json', 'http://example.com/b/index.json': 'https://example.com/c/index.json' }
  const online = async (url: string) => redirects[url] ? new Response(null, { status: 302, headers: { location: redirects[url] } })
    : new Response(JSON.stringify({ type: 'sayready-library', format: 1, name: 'Test', packages: [] }))
  assert.deepEqual(await verify('https://example.com/c/index.json', online), [])
  for (const address of Object.keys(redirects)) assert.match((await verify(address, online)).join(), /HTTPS/)
})

/** GitHub, as far as `gh` shows it. */
function fakeGitHub(loseAnswerOf?: string) {
  let minutes = 0
  const releases = new Map<string, { isDraft: boolean, title: string, notes: string, files: Map<string, Buffer> }>()
  const published = () => [...releases].filter(([, { isDraft }]) => !isDraft)
  const place = gitHubPlace('owner/repository', async args => {
    const [group, action, tag = ''] = args
    if (group === 'api') {
      if (!args.includes('--jq')) return '{}'
      if (published().length === 0) throw Object.assign(new Error('gh failed'), { stderr: 'gh: Not Found (HTTP 404)' })
      return published().at(-1)![0]
    }
    const release = releases.get(tag)
    if (action === 'list') return JSON.stringify([...releases].map(([tagName, { isDraft }]) => ({ tagName, isDraft })))
    if (action === 'create') releases.set(tag, { isDraft: args.includes('--draft'), title: args[args.indexOf('--title') + 1]!, notes: args[args.indexOf('--notes') + 1]!, files: new Map() })
    if (action === 'upload') for (const path of args.slice(5)) release!.files.set(basename(path), readFileSync(path))
    if (action === 'view') return JSON.stringify({ isDraft: release!.isDraft, assets: [...release!.files].map(([name, file]) => ({ name, size: file.length })) })
    if (action === 'edit') release!.isDraft = !args.includes('--draft=false')
    if (action === 'delete') releases.delete(tag)
    if (action === 'download') {
      const folder = args[args.indexOf('--dir') + 1]!
      for (const [name, file] of release!.files) if (args.includes(name)) writeFileSync(join(folder, name), file)
    }
    if (action === loseAnswerOf) throw new Error('connection lost')
    return ''
  }, () => new Date(Date.UTC(2027, 0, 1, 0, ++minutes)))
  /** What a browser gets, also from older releases. */
  const load = async (url: string, { method = 'GET' } = {}) => {
    const [, tag, name] = /^https:\/\/github\.com\/owner\/repository\/releases\/(?:download\/([^/]+)|latest\/download)\/(.+)$/.exec(url)!
    const file = releases.get(tag ?? published().at(-1)![0])?.files.get(name!)
    asked.push(`${method} ${tag ?? 'latest'}/${name}`)
    return !file ? new Response(null, { status: 404 }) : new Response(method === 'HEAD' ? null : new Uint8Array(file), { headers: { 'content-length': String(file.length) } })
  }
  const asked: string[] = []
  return { releases, place, load, asked, names: (tag: string) => [...releases.get(tag)!.files.keys()].sort() }
}
const latest = 'https://github.com/owner/repository/releases/latest/download/index.json'

test('on GitHub, a release is a draft until all files are there', async () => {
  const { releases, place, names } = fakeGitHub()
  await publish(library, place, () => {})
  assert.equal(releases.get('release-2701010001')!.isDraft, false)
  assert.deepEqual(names('release-2701010001'), ['at-the-station-1.sayready', 'in-the-taxi-1.sayready', 'index.json', 'removed.json'])
})

test('on GitHub, a new release has only new files, and its index leads to the others in older releases', async () => {
  addVoices(heart, emma)
  speakTaxi([heart])
  const { place, load, names, asked } = fakeGitHub()
  await publish(library, place, () => {})
  speakTaxi([heart, emma])
  await publish(library, place, () => {})
  assert.deepEqual(names('release-2701010002'), ['in-the-taxi-1-model-emma.sayready', 'index.json', 'removed.json', 'voice-model-emma.m4a'])
  addScene('at-the-station', { version: 2 })
  await publish(library, place, () => {})
  assert.deepEqual(names('release-2701010003'), ['at-the-station-2.sayready', 'index.json', 'removed.json'])

  const index = JSON.parse(await (await load(latest)).text())
  const at = 'https://github.com/owner/repository/releases/download'
  assert.equal(index.packages[0].url, `${at}/release-2701010003/at-the-station-2.sayready`)
  assert.equal(index.packages[1].url, `${at}/release-2701010001/in-the-taxi-1.sayready`)
  assert.deepEqual(index.packages[1].voices.map((v: { url: string }) => v.url), [`${at}/release-2701010001/in-the-taxi-1-model-heart.sayready`, `${at}/release-2701010002/in-the-taxi-1-model-emma.sayready`])
  assert.deepEqual(index.voices.map((v: { preview: { url: string } }) => v.preview.url), [`${at}/release-2701010001/voice-model-heart.m4a`, `${at}/release-2701010002/voice-model-emma.m4a`])
  assert.deepEqual(await verify(latest, load), [])

  // an older list still works
  assert.deepEqual(await verify(`${at}/release-2701010001/index.json`, load), [])
  // without a change there is no release
  assert.equal(await publish(library, place, () => {}), null)
  // after publishing, old files only need to be there
  asked.length = 0
  assert.deepEqual(await verify(latest, load, `${at}/release-2701010003/`), [])
  assert.deepEqual(asked.filter(request => request.startsWith('GET')), ['GET latest/index.json', 'GET release-2701010003/at-the-station-2.sayready'])
  assert.equal(asked.filter(request => request.startsWith('HEAD')).length, 5)
})

test('a release on GitHub is named after its time in UTC, and says what changed', async () => {
  addVoices(heart, emma)
  speakTaxi([heart])
  const { place, releases } = fakeGitHub()
  const next = async () => { await publish(library, place, () => {}); return [...releases.values()].at(-1)! }
  assert.equal((await next()).title, 'release-2701010001')
  speakTaxi([heart, emma])
  assert.match((await next()).notes, /^### New voices\n\n- Title of in-the-taxi\n\nThe library now has 2 Scenes and 2 voices/)
  addScene('at-the-station', { version: 2 })
  addScene('at-the-bank')
  assert.match((await next()).notes, /^### New\n\n- Title of at-the-bank\n\n### Corrected\n\n- Title of at-the-station\n\nThe library now has 3/)
  assert.deepEqual([...releases.keys()], ['release-2701010001', 'release-2701010002', 'release-2701010003'])
})

test('a release can have a title that says why it was made', async () => {
  const { place, releases } = fakeGitHub()
  await assert.rejects(publish(library, place, () => {}, 'two\nlines'), /--about: it must be one line/)
  await assert.rejects(publish(library, place, () => {}, 'x'.repeat(101)), /at most 100 characters/)
  assert.equal(releases.size, 0)
  await publish(library, place, () => {}, ' First Scenes for "travelers" & $friends ')
  assert.deepEqual([...releases].map(([tag, { title }]) => [tag, title]), [['release-2701010001', 'First Scenes for "travelers" & $friends']])
})

test('on GitHub, a draft that was left by a run that stopped is deleted', async () => {
  const { place, releases } = fakeGitHub()
  releases.set('release-2612312359', { isDraft: true, title: '', notes: '', files: new Map() })
  await publish(library, place, () => {})
  assert.deepEqual([...releases.keys()], ['release-2701010001'])
})

test('an older release that was deleted is noticed', async () => {
  const { place, releases, load } = fakeGitHub()
  await publish(library, place, () => {})
  addScene('at-the-station', { version: 2 })
  await publish(library, place, () => {})
  releases.delete('release-2701010001')
  assert.match((await verify(latest, load, 'https://github.com/owner/repository/releases/download/release-2701010002/')).join(), /release-2701010001\/in-the-taxi-1\.sayready: the server answers 404/)
})

test('one release on GitHub has at most 1,000 files, but the library can have more', async () => {
  const { place, releases, names } = fakeGitHub()
  for (let i = 2; i < 998; i++) addScene(`scene-${i}`)
  await publish(library, place, () => {})
  assert.equal(names('release-2701010001').length, 1000)
  for (let i = 998; i < 1010; i++) addScene(`scene-${i}`)
  await publish(library, place, () => {})
  assert.equal(names('release-2701010002').length, 14)
  for (const scene of readdirSync(join(library, 'scenes'))) addScene(scene, { version: 2 })
  await assert.rejects(publish(library, place, () => {}), /1,012 files.*1,000/)
  assert.equal(releases.size, 2)
})

test('on GitHub, a failed upload leaves no draft', async () => {
  const { releases, place } = fakeGitHub('upload')
  await assert.rejects(publish(library, place, () => {}), /connection lost/)
  assert.deepEqual([...releases.keys()], [])
})

test('on GitHub, a release that is online is never deleted, also if the answer to publishing got lost', async () => {
  const { releases, place } = fakeGitHub('edit')
  await assert.rejects(publish(library, place, () => {}), /connection lost/)
  assert.equal(releases.get('release-2701010001')?.isDraft, false)
})
