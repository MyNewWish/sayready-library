import { Fields, FORMAT, GENDERS, parseJson } from './fields.ts'
import { given, MOST_VOICES, readTranslatedTexts } from './read-package.ts'
import { orRefused, Refused, type Problem } from './problems.ts'

export const MOST_INDEX_BYTES = 5_000_000
const MOST_PREVIEW_BYTES = 1_000_000

export type Category = { id: string, name: string, translations: Record<string, string> }
/** A file of a library, with its full address. */
export type LibraryFile = { address: string, size: number, sha256?: string }
/** A voice that Scenes of the library have. Its preview says the same words as every other. */
export type LibraryVoice = { id: string, name: string, accent?: string, gender?: string, preview?: LibraryFile }
/** The Scene without a voice, and in [voices] the same Scene with one voice each. */
export type LibraryEntry = LibraryFile & {
  id: string, version: number, title: string, voices: (LibraryFile & { id: string })[]
  /** The package has a newer format than this program knows. */
  needsUpdate: boolean
}
export type Library = { name: string, categories: Category[], voices: LibraryVoice[], packages: LibraryEntry[] }
export type LibraryAnswer =
  | { answer: 'ok', library: Library, leftOut: LeftOut[] }
  | { answer: 'refused', problems: Problem[] }
/** [entry] is the place in packages, from 0, and [where] the field in it. */
export type LeftOut = { entry: number, where: string, message: string }

/** Reads the index of a library that was asked for at [address]. The official library must have checksums. */
export function readLibrary(index: Uint8Array, { address, official = false }: { address: string, official?: boolean }): LibraryAnswer {
  return orRefused(() => {
    if (index.length > MOST_INDEX_BYTES) throw new Refused({ reason: 'too-large', message: 'the index is larger than 5 MB' })
    if (!isHttps(address)) throw new Refused({ reason: 'wrong-address', message: 'the address of the index must begin with https://' })
    const stop = (problem: Problem): never => { throw new Refused(problem) }
    const fields = new Fields(parseJson(index), '', stop)
    fields.checkTypeAndFormat('sayready-library', 'not-a-library', stop)
    const name = fields.text('name', { required: true })!
    const categories = fields.list('categories', {}, value => patient(() => readCategory(new Fields(value, '', stop))))
      .flatMap(category => category instanceof Refused ? [] : [category])
    const voices: LibraryVoice[] = []
    for (const read of fields.list('voices', {}, value => patient(() => readVoice(new Fields(value, '', stop), address, official)))) {
      if (!(read instanceof Refused) && !voices.some(voice => voice.id === read.id)) voices.push(read)
    }
    const leftOut: LeftOut[] = []
    const ids = new Set<string>()
    const packages = fields.list('packages', { required: true }, value => value).flatMap((value, entry) => {
      const read = patient(() => {
        const found = readEntry(new Fields(value, '', stop), address, official)
        if (ids.has(found.id)) stop({ reason: 'wrong-field', where: 'id', message: `"${found.id}" is already in this library` })
        return found
      })
      if (read instanceof Refused) {
        leftOut.push({ entry, where: read.problem.where!, message: read.problem.message })
        return []
      }
      ids.add(read.id)
      return [{ ...read, voices: read.voices.filter(({ id }) => voices.some(voice => voice.id === id)) }]
    })
    return { answer: 'ok', library: { name, categories, voices, packages }, leftOut }
  })
}

function patient<T>(read: () => T): T | Refused {
  try {
    return read()
  } catch (error) {
    if (error instanceof Refused) return error
    throw error
  }
}

export const isHttps = (address: string) => URL.parse(address)?.protocol === 'https:'

export const readCategory = (fields: Fields): Category =>
  ({ id: fields.id('id') ?? '', name: fields.text('name', { required: true }) ?? '', translations: fields.textByKey('translations') })

/** [fields] stop at the first wrong one, so nothing is missing at the end. */
function readEntry(fields: Fields, index: string, official: boolean): LibraryEntry {
  const id = fields.id('id')!
  const version = fields.wholeNumber('version')!
  const format = fields.wholeNumber('format')!
  const title = fields.text('title', { required: true, most: 40 })!
  const file = readFile(fields, index, official)
  fields.id('category', false)
  fields.text('purpose', { most: 100 })
  fields.text('description', { most: 300, lines: true })
  fields.text('author')
  fields.text('license')
  fields.texts('parts', { least: 1, most: 10 }, 40)
  fields.wholeNumber('sentences', false)
  fields.texts('firstSentences', { most: 3 })
  const voices = fields.list('voices', { most: MOST_VOICES }, (value, path) => {
    const voice = fields.inside(value, path)
    return { id: voice.id('id')!, ...readFile(voice, index, official) }
  })
  voices.forEach((voice, i) => {
    if (voices.findIndex(other => other.id === voice.id) < i) fields.inside({}, `${fields.where('voices')}[${i}]`).wrong('id', `"${voice.id}" is already in this package`)
  })
  fields.byLanguage('translations', readTranslatedTexts)
  return { id, version, title, ...file, voices, needsUpdate: format > FORMAT }
}

function readVoice(fields: Fields, index: string, official: boolean): LibraryVoice {
  const id = fields.id('id')!
  const name = fields.text('name', { required: true, most: 30 })!
  const accent = fields.language('accent')
  const gender = fields.oneOf('gender', GENDERS)
  const value = fields.raw('preview')
  if (value === undefined) return { id, name, ...given({ accent, gender }) }
  const inside = fields.inside(value, 'preview')
  const preview = readFile(inside, index, official)
  if (preview.size > MOST_PREVIEW_BYTES) inside.wrong('size', 'a preview has at most 1 MB')
  return { id, name, ...given({ accent, gender }), preview }
}

/** The fields url, size and sha256. */
function readFile(fields: Fields, index: string, official: boolean): LibraryFile {
  const address = addressOf(fields.text('url', { required: true })!, index)
  if (!address) fields.wrong('url', 'it must be a path in the folder of the index, or an HTTPS address on the same host')
  const size = fields.wholeNumber('size')!
  const sha256 = fields.text('sha256', { required: official })
  if (sha256 !== undefined && !/^[0-9a-f]{64}$/.test(sha256)) fields.wrong('sha256', 'it must be 64 characters, 0–9 and a–f')
  return { address: address!, size, ...given({ sha256 }) }
}

/** The full address of [url] in the library whose index was asked for at [index], or null if it isn't allowed. */
function addressOf(url: string, index: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    const full = URL.parse(url)
    return full?.protocol === 'https:' && full.host === new URL(index).host ? url : null
  }
  if (url.startsWith('/') || /[\\?#]/.test(url)) return null
  if (url.split('/').some(part => part.replace(/%2e/gi, '.') === '..')) return null
  const asked = index.replace(/[?#].*$/s, '')
  return asked.slice(0, asked.lastIndexOf('/') + 1) + url
}
