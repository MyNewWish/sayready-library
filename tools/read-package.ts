import { Fields, GENDERS, isLanguage, LEVELS, parseJson, sameWords, wordsIn } from './fields.ts'
import { orRefused, Refused, type Problem } from './problems.ts'
import { readZip } from './zip.ts'

export type Sentence = { id: string, text: string }
export type Part = { id: string, title: string, sentences: Sentence[] }
export type Voice = { id: string, name: string, accent?: string, gender?: string, sound: string }
export type Translation = { title?: string, purpose?: string, description?: string, parts: Record<string, string>, sentences: Record<string, string> }
export type ScenePackage = {
  id: string, version: number, title: string, parts: Part[], voices: Voice[], translations: Record<string, Translation>
  level?: string, category?: string, purpose?: string, description?: string, author?: string, license?: string
}
export type PackageAnswer =
  /** [files] are only those that the format describes, without the folder around them. */
  | { answer: 'ok', package: ScenePackage, files: Map<string, Buffer> }
  /** The first problem is the one reason that an app gives. [read] is for a check that looks further; wrong fields in it are empty. */
  | { answer: 'refused', problems: Problem[], read?: { package: ScenePackage, files: Map<string, Buffer> } }

const SOUNDS = ['m4a', 'mp3', 'wav']
const MOST_WORDS_IN_PART = 300

/** Reads a zipped Scene package. */
export const readPackage = (zip: Buffer): PackageAnswer => orRefused(() => readPackageFiles(withoutFolder(readZip(zip))))

/** Reads a Scene package from its [files], by their path in the package. */
export function readPackageFiles(files: Map<string, Buffer>): PackageAnswer {
  return orRefused(() => {
    const problems: Problem[] = []
    const used = new Map<string, Buffer>()
    const read = (file: string) => {
      const bytes = files.get(file)!
      used.set(file, bytes)
      return new Fields(parseJson(bytes, file), '', problem => problems.push({ ...problem, file }))
    }

    if (!files.has('package.json')) throw new Refused({ reason: 'not-a-package', message: 'it has no package.json' })
    const fields = read('package.json')
    fields.checkTypeAndFormat('sayready-package', 'not-a-package', problem => { throw new Refused({ ...problem, file: 'package.json' }) })
    const scene = readScene(fields)

    for (const file of [...files.keys()].sort()) {
      const language = /^translations\/([^/]+)\.json$/.exec(file)?.[1]
      if (!isLanguage(language)) continue
      try {
        scene.translations[language] = readTranslation(read(file))
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        problems.push(error.problem)
      }
    }

    for (const voice of scene.voices) for (const { id } of scene.parts.flatMap(part => part.sentences)) {
      if (!voice.id || !voice.sound || !id) continue // already reported
      const file = `voices/${voice.id}/${id}.${voice.sound}`
      const sound = files.get(file)
      if (sound) used.set(file, sound)
      else problems.push({ reason: 'missing-file', file, message: `voice "${voice.id}" has no sound for Sentence "${id}"` })
    }
    return problems.length > 0 ? { answer: 'refused', problems, read: { package: scene, files: used } } : { answer: 'ok', package: scene, files: used }
  })
}

/** Wrong fields are reported and get an empty value here, so that the others are looked at too. */
function readScene(fields: Fields): ScenePackage {
  const partIds = new Set<string>()
  const sentenceIds = new Set<string>()
  const said = new Set<string>()
  const voiceIds = new Set<string>()

  /** An id that isn't in [others] yet. */
  const newId = (of: Fields, others: Set<string>) => {
    const id = of.id('id') ?? ''
    if (id && others.has(id)) of.wrong('id', `"${id}" is already used`)
    others.add(id)
    return id
  }

  const id = fields.id('id') ?? ''
  const version = fields.wholeNumber('version') ?? 0
  const title = fields.text('title', { required: true, most: 40 }) ?? ''
  const parts = fields.list('parts', { required: true, least: 1, most: 10 }, (value, path): Part => {
    const part = fields.inside(value, path)
    let words = 0
    const read: Part = {
      id: newId(part, partIds),
      title: part.text('title', { required: true, most: 40 }) ?? '',
      sentences: part.list('sentences', { required: true, least: 1 }, (item, place): Sentence => {
        const sentence = fields.inside(item, place)
        const id = newId(sentence, sentenceIds)
        const text = sentence.text('text', { required: true }) ?? ''
        const same = sameWords(text)
        if (text && !same) sentence.wrong('text', 'it has no words')
        if (same && said.has(same)) sentence.wrong('text', `the same words are already in this package: "${text}"`)
        said.add(same)
        words += wordsIn(text).length
        return { id, text }
      }),
    }
    if (words > MOST_WORDS_IN_PART) part.wrong('sentences', `the part has ${words} words, but at most ${MOST_WORDS_IN_PART} are allowed`)
    return read
  })
  const level = fields.oneOf('level', LEVELS)
  const category = fields.id('category', false)
  const purpose = fields.text('purpose', { most: 100 })
  const description = fields.text('description', { most: 300, lines: true })
  const author = fields.text('author')
  const license = fields.text('license')
  const voices = fields.list('voices', { most: 10 }, (value, path): Voice => {
    const voice = fields.inside(value, path)
    const id = newId(voice, voiceIds)
    const name = voice.text('name', { required: true, most: 30 }) ?? ''
    const accent = voice.language('accent')
    const gender = voice.oneOf('gender', GENDERS)
    const sound = voice.text('sound', { required: true }) ?? ''
    if (sound && !SOUNDS.includes(sound)) voice.wrong('sound', 'it must be m4a, mp3 or wav')
    return { id, name, sound, ...given({ accent, gender }) }
  })
  return { id, version, title, parts, voices, translations: {}, ...given({ level, category, purpose, description, author, license }) }
}

const readTranslation = (fields: Fields): Translation => ({
  ...readTranslatedTexts(fields), parts: fields.textByKey('parts'), sentences: fields.textByKey('sentences'),
})

/** The translated texts that a library's index has too. */
export const readTranslatedTexts = (fields: Fields) => given({
  title: fields.text('title'), purpose: fields.text('purpose'), description: fields.text('description', { lines: true }),
})

/** Without the fields that are undefined. */
export function given<T extends Record<string, unknown>>(fields: T) {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> }
}

/** Some programs pack everything in one folder around the files. */
function withoutFolder(files: Map<string, Buffer>): Map<string, Buffer> {
  if (files.has('package.json')) return files
  const folders = [...files.keys()].filter(name => /^[^/]+\/package\.json$/.test(name) && !name.startsWith('__MACOSX/'))
  if (folders.length !== 1) return new Map()
  const folder = folders[0]!.slice(0, -'package.json'.length)
  return new Map([...files].filter(([name]) => name.startsWith(folder)).map(([name, data]) => [name.slice(folder.length), data]))
}
