// What an author and MyNewWish see: the commands, run on folders on this computer.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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

test('Recorded voices of the official library are M4A with AAC, mono and about 64 kbit/s', () => {
  const sounds = { 'examples/sounds/noise.m4a': null, 'examples/sounds/noise.mp3': 'not M4A', 'tests/sounds/stereo.m4a': 'mono', 'tests/sounds/large.m4a': 'kbit/s' }
  addScene('in-the-taxi', { voices: [{ id: 'emma', name: 'Emma', sound: 'm4a' }] })
  for (const [sound, message] of Object.entries(sounds)) {
    for (const id of ['s1', 's2', 's3', 's4']) write(`scenes/in-the-taxi/voices/emma/${id}.m4a`, readFileSync(join(root, sound)))
    if (message) assertRefused(check(), new RegExp(`scenes/in-the-taxi/voices/emma/s1\\.m4a: .*${message}`))
    else assertOk(check())
  }
  addScene('in-the-taxi', { voices: [{ id: 'emma', name: 'Emma', sound: 'wav' }] })
  for (const id of ['s1', 's2', 's3', 's4']) {
    rmSync(join(library, `scenes/in-the-taxi/voices/emma/${id}.m4a`))
    write(`scenes/in-the-taxi/voices/emma/${id}.wav`, readFileSync(join(root, 'examples/sounds/noise.wav')))
  }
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
  assert.match(made.output, /at-the-station\s+version 1\s+1 KB\s+no voices/)
  assertOk(publishNow())
  assert.deepEqual(Object.fromEntries(readdirSync(build).sort().map(name => [name, readFileSync(join(build, name))])), release(1))
  // a change before publishing needs no higher version, and nothing old stays
  rmSync(join(library, 'scenes/in-the-taxi'), { recursive: true })
  addScene('at-the-station', { version: 2 })
  assertOk(make())
  assert.deepEqual(readdirSync(build).sort(), ['at-the-station-2.sayready', 'index.json', 'removed.json'])
})

test('publishing again without a change makes no release, also after new line ends and spaces', () => {
  assertOk(publishNow())
  write('scenes/in-the-taxi/package.json', JSON.stringify(scene('in-the-taxi'), null, 4).replaceAll('\n', '\r\n'))
  const again = publishNow()
  assertOk(again)
  assert.match(again.output, /Nothing changed/)
  assert.deepEqual(readdirSync(releases), ['release-1'])
})

test('unchanged packages are taken byte by byte from the last release', () => {
  assertOk(publishNow())
  // the same package, but with a comment in the zip, as another version of this program could have packed it
  const name = 'at-the-station-1.sayready'
  const other = Buffer.concat([release(1)[name]!.subarray(0, -2), Buffer.from([3, 0]), Buffer.from('old')])
  writeFileSync(join(releases, 'release-1', name), other)
  const index = JSON.parse(release(1)['index.json']!.toString())
  Object.assign(index.packages[0], { size: other.length, sha256: createHash('sha256').update(other).digest('hex') })
  writeFileSync(join(releases, 'release-1', 'index.json'), JSON.stringify(index))
  addScene('in-the-taxi', { version: 2, title: 'In a taxi' })
  assertOk(publishNow())
  assert.deepEqual(Object.keys(release(2)), ['at-the-station-1.sayready', 'in-the-taxi-2.sayready', 'index.json', 'removed.json'])
  assert.deepEqual(release(2)[name], other)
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

test('a damaged last release stops everything', () => {
  assertOk(publishNow())
  writeFileSync(join(releases, 'release-1', 'in-the-taxi-1.sayready'), 'damaged')
  addScene('at-the-station', { version: 2 })
  assertRefused(publishNow(), 'in-the-taxi-1.sayready')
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

test('it warns from 800 packages, and refuses more than fit in a release', () => {
  const add = (from: number, to: number) => { for (let i = from; i < to; i++) addScene(`scene-${i}`) }
  add(2, 799)
  assert.doesNotMatch(check().output, /1,000 files/)
  add(799, 800)
  const warned = check()
  assertOk(warned)
  assert.match(warned.output, /800 Scenes.*1,000 files/s)
  add(800, 999)
  assertRefused(check(), '1,000 files')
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

/** GitHub with one release, which keeps only what `gh` would. */
function fakeGitHub(loseAnswerOf?: string) {
  const releases = new Map([['library-1', { isDraft: false, assets: [] as { name: string, size: number }[] }]])
  const place = gitHubPlace('owner/repository', async args => {
    const [group, action, tag = ''] = args
    if (group === 'api') return args.includes('--jq') ? 'library-1' : '{}'
    const release = releases.get(tag)
    if (action === 'list') return JSON.stringify([...releases].map(([tagName, { isDraft }]) => ({ tagName, isDraft })))
    if (action === 'create') releases.set(tag, { isDraft: args.includes('--draft'), assets: [] })
    if (action === 'upload') release!.assets.push(...args.slice(5).map(path => ({ name: path.split(/[\\/]/).at(-1)!, size: readFileSync(path).length })))
    if (action === 'view') return JSON.stringify(release)
    if (action === 'edit') release!.isDraft = !args.includes('--draft=false')
    if (action === 'delete') releases.delete(tag)
    if (action === loseAnswerOf) throw new Error('connection lost')
    return ''
  })
  // the last release comes from a folder, because there is no real download
  return { releases, place: { ...place, latest: async () => null, draft: () => place.draft(2) } }
}

test('on GitHub, a release is a draft until all files are there', async () => {
  const { releases, place } = fakeGitHub()
  await publish(library, place, () => {})
  assert.deepEqual([...releases.keys()], ['library-1', 'library-2'])
  assert.equal(releases.get('library-2')!.isDraft, false)
  assert.deepEqual(releases.get('library-2')!.assets.map(a => a.name).sort(), ['at-the-station-1.sayready', 'in-the-taxi-1.sayready', 'index.json', 'removed.json'])
})

test('on GitHub, a failed upload leaves no draft', async () => {
  const { releases, place } = fakeGitHub('upload')
  await assert.rejects(publish(library, place, () => {}), /connection lost/)
  assert.deepEqual([...releases.keys()], ['library-1'])
})

test('on GitHub, a release that is online is never deleted, also if the answer to publishing got lost', async () => {
  const { releases, place } = fakeGitHub('edit')
  await assert.rejects(publish(library, place, () => {}), /connection lost/)
  assert.equal(releases.get('library-2')?.isDraft, false)
})
