import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { Fields, GENDERS, isId, LEVELS, parseJson, wordsIn } from './fields.ts'
import { Refused, type Problem } from './problems.ts'
import { readCategory, type Category } from './read-library.ts'
import { readPackageFiles, type ScenePackage, type Voice } from './read-package.ts'
import type { LastRelease, Published } from './release.ts'
import { problemOfSound } from './sound.ts'

export type CheckedPackage = {
  scene: ScenePackage
  withoutVoice: Variant
  /** The same Scene with one voice, by the voice's id. */
  withVoice: Map<string, Variant>
}
type Variant = {
  /** Ready to be packed, so the same on every computer. */
  files: Map<string, Buffer>
  /** The name of the file in the last release that has the same content. */
  unchanged?: string
}
/** A voice in voices.json. Users don't see the model, but its name for the voice and the license are needed to make sounds. */
export type KnownVoice = { id: string, name: string, accent: string, gender: string, preview: Buffer }
export type CheckedLibrary = { name: string, categories: Category[], removed: string[], voices: KnownVoice[], packages: CheckedPackage[], errors: string[], warnings: string[] }

/** GitHub's limit for a release. */
const MOST_FILES = 1000
const MANY_FILES = 800
const IGNORED = ['.DS_Store', 'Thumbs.db', 'desktop.ini']
const REQUIRED = ['purpose', 'description', 'author', 'license'] as const

/** Checks a library's folder with the rules of the format and of the official library, and against the [last] release. */
export function checkLibrary(folder: string, last: LastRelease | null): CheckedLibrary {
  const errors: string[] = []
  const warnings: string[] = []
  const error = (file: string, problem: Omit<Problem, 'reason'>) => {
    errors.push(`${join(folder, file, problem.file ?? '').replaceAll('\\', '/')}: ${problem.where ? `${problem.where}: ` : ''}${problem.message}`)
  }
  const readFields = (file: string): Fields => {
    try {
      if (!existsSync(join(folder, file))) throw new Refused({ reason: 'missing-file', message: 'the file is missing' })
      return new Fields(parseJson(readFileSync(join(folder, file))), '', problem => error(file, problem))
    } catch (problem) {
      if (!(problem instanceof Refused)) throw problem
      error(file, problem.problem)
      return new Fields({}, '', () => {}) // everything is missing then, which is already said
    }
  }

  const about = readFields('library.json')
  const name = about.text('name', { required: true }) ?? ''
  const categories = about.list('categories', { required: true }, (value, path) => readCategory(new Fields(value, path, problem => error('library.json', problem))))
  categories.forEach(({ id }, i) => {
    if (id && categories.findIndex(other => other.id === id) < i) error('library.json', { where: `categories[${i}].id`, message: `"${id}" is already used` })
  })
  const removed = readFields('removed.json').list('ids', { required: true }, (value, where) => {
    if (!isId(value)) error('removed.json', { where, message: 'it must be an id' })
    return String(value)
  })

  const known = readVoices(folder, readFields('voices.json'), error)
  const packages: CheckedPackage[] = []
  const scenes = join(folder, 'scenes')
  const ids = existsSync(scenes) ? readdirSync(scenes).filter(id => !IGNORED.includes(id)).sort() : []
  const idOfTitle = new Map<string, string>()
  for (const id of ids) {
    const at = `scenes/${id}`
    if (removed.includes(id) || last?.removed.includes(id)) error(at, { message: `the id "${id}" was removed, so it can never be used again` })
    const files = filesIn(join(scenes, id), problem => error(at, problem))
    const read = readPackageFiles(files)
    if (read.answer === 'refused') read.problems.forEach(problem => error(at, { ...problem, file: problem.file ?? 'package.json' }))
    const { package: found, files: used } = read.answer === 'ok' ? read : read.read ?? { package: null, files }
    officialProblems(id, files, found, categories).forEach(problem => error(at, problem))
    found?.voices.forEach((voice, i) => {
      const same = known.find(other => other.id === voice.id)
      const where = `voices[${i}]`
      if (voice.id && !same) error(at, { file: 'package.json', where: `${where}.id`, message: `"${voice.id}" is not in voices.json` })
      for (const field of ['name', 'accent', 'gender'] as const) if (same && voice[field] !== same[field]) error(at, { file: 'package.json', where: `${where}.${field}`, message: `it must be "${same[field]}", as in voices.json` })
    })
    for (const file of files.keys()) if (!used.has(file)) error(at, { file, message: 'the format has no such file, so look at its name and folder' })
    if (read.answer === 'refused') continue
    const scene = read.package

    const title = scene.title.toLowerCase()
    if (idOfTitle.has(title)) error(at, { file: 'package.json', where: 'title', message: `"${idOfTitle.get(title)}" has the same title` })
    idOfTitle.set(title, id)
    for (const [language, words] of Object.entries(scene.translations)) {
      const missing = scene.parts.flatMap(part => part.sentences).filter(sentence => !words.sentences[sentence.id])
      if (missing.length > 0 && Object.keys(words.sentences).length > 0) warnings.push(`${at}/translations/${language}.json: ${missing.length} Sentences have no meaning yet: ${missing.map(s => s.id).join(', ')}`)
    }

    const before = last?.packages.get(id)
    const variant = (voice: Voice | null, published: Published | undefined): Variant => {
      const ready = readyToPack(onlyVoice(read.files, voice))
      return { files: ready, ...(published && haveSameContent(ready, readyToPack(published.content)) ? { unchanged: published.name } : {}) }
    }
    const withoutVoice = variant(null, before?.scene)
    const withVoice = new Map(scene.voices.map(voice => [voice.id, variant(voice, before?.voices.get(voice.id))]))
    // a new voice changes nothing for those who have the Scene, so it needs no higher version
    const changed = !before ? [] : [
      ...(withoutVoice.unchanged ? [] : ['the text']),
      ...[...before.voices.keys()].filter(voice => !withVoice.get(voice)?.unchanged).map(voice => `voice "${voice}"`),
    ]
    if (before && scene.version <= before.version && (changed.length > 0 || scene.version < before.version)) error(at, {
      file: 'package.json', where: 'version', message: `${changed.join(' and ') || 'the package'} changed after version ${before.version} was published, so it needs version ${before.version + 1} or higher`,
    })
    packages.push({ scene, withoutVoice, withVoice })
  }

  for (const id of last?.packages.keys() ?? []) if (!ids.includes(id) && !removed.includes(id)) error('removed.json', { message: `"${id}" was published and its folder is gone, so its id must be here` })
  for (const id of last?.removed ?? []) if (!removed.includes(id)) error('removed.json', { message: `"${id}" was here in the last release and must stay` })
  const voices = known.filter(({ id }) => packages.some(checked => checked.withVoice.has(id)))
  const count = 2 + voices.length + packages.reduce((sum, checked) => sum + 1 + checked.withVoice.size, 0) // 2 for index.json and removed.json
  const about1000 = `${ids.length} Scenes with their voices need ${count} files, and a GitHub release has at most 1,000 files`
  if (count > MOST_FILES) errors.push(`${basename(folder)}: ${about1000}`)
  else if (count >= MANY_FILES) warnings.push(about1000)
  return { name, categories, removed, voices, packages, errors, warnings }
}

/** Reads voices.json and the previews next to it. */
function readVoices(folder: string, fields: Fields, error: (file: string, problem: Omit<Problem, 'reason'>) => void): KnownVoice[] {
  const wrong = (where: string, message: string) => error('voices.json', { where, message })
  const seen: { id: string, shown: string }[] = []
  const voices = fields.list('voices', { required: true }, (value, path): KnownVoice => {
    const voice = fields.inside(value, path)
    const id = voice.id('id') ?? ''
    const name = voice.text('name', { required: true, most: 30 }) ?? ''
    const accent = voice.language('accent') ?? ''
    const gender = voice.oneOf('gender', GENDERS) ?? ''
    const model = voice.text('model', { required: true })
    const own = voice.text('voice', { required: true })
    if (!accent) wrong(`${path}.accent`, 'it must be a language tag, such as en-US')
    if (!gender) wrong(`${path}.gender`, `it must be ${GENDERS.join(' or ')}`)
    for (const field of ['license', 'source']) voice.text(field, { required: true })
    // so that two kinds of one voice, such as cori-high and cori-medium, can't be confused
    const wanted = `${model}-${own}`.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    if (id && model && own && id !== wanted) wrong(`${path}.id`, `it must be made from model and voice: "${wanted}"`)
    const shown = `${name}, ${accent}`
    if (seen.some(other => other.id === id)) wrong(`${path}.id`, `"${id}" is already used`)
    if (seen.some(other => other.shown === shown)) wrong(`${path}.name`, `users can't tell it from another voice with the name "${shown}"`)
    seen.push({ id, shown })
    const file = `voices/${id}.m4a`
    if (id && !existsSync(join(folder, file))) error(file, { message: 'the preview of this voice is missing' })
    const preview = id && existsSync(join(folder, file)) ? readFileSync(join(folder, file)) : Buffer.alloc(0)
    const problem = preview.length > 0 ? problemOfSound(preview) : null
    if (problem) error(file, { message: problem })
    return { id, name, accent, gender, preview }
  })
  const previews = existsSync(join(folder, 'voices')) ? readdirSync(join(folder, 'voices')) : []
  for (const file of previews) if (!IGNORED.includes(file) && !voices.some(voice => `${voice.id}.m4a` === file)) error(`voices/${file}`, { message: 'no voice in voices.json has this preview' })
  return voices
}

/** The files of a package with only [voice], or without any. */
function onlyVoice(files: Map<string, Buffer>, voice: Voice | null): Map<string, Buffer> {
  const { voices, ...rest } = parseJson(files.get('package.json')!) as { voices?: { id: string }[] }
  const scene = voice ? { ...rest, voices: voices!.filter(other => other.id === voice.id) } : rest
  return new Map([...files]
    .filter(([name]) => !name.startsWith('voices/') || (voice && name.startsWith(`voices/${voice.id}/`)))
    .map(([name, data]) => [name, name === 'package.json' ? Buffer.from(JSON.stringify(scene)) : data]))
}

/** The rules that only the official library has. Also looks at a package with other mistakes, as far as it can be read. */
function officialProblems(folder: string, files: Map<string, Buffer>, scene: ScenePackage | null, categories: Category[]): Omit<Problem, 'reason'>[] {
  const problems: Omit<Problem, 'reason'>[] = []
  const wrong = (where: string, message: string, file = 'package.json') => problems.push({ file, where, message })
  let fields: Fields
  try {
    fields = new Fields(parseJson(files.get('package.json') ?? Buffer.from('')), '', () => {})
  } catch {
    return [] // already said
  }
  const isGiven = (name: string) => { const value = fields.raw(name); return value !== undefined && !(typeof value === 'string' && value.trim() === '') }
  if (!fields.oneOf('level', LEVELS)) wrong('level', `it must be ${LEVELS.join(', ')}`)
  for (const name of REQUIRED) if (!isGiven(name)) wrong(name, 'the official library needs it')
  const category = fields.raw('category')
  if (!isGiven('category')) wrong('category', 'the official library needs it')
  else if (isId(category) && !categories.some(known => known.id === category)) wrong('category', `"${category}" is not in library.json`)
  if (isId(fields.raw('id')) && fields.raw('id') !== folder) wrong('id', `it must be the name of its folder, "${folder}"`)
  if (!scene) return problems

  const latin = (text: string | undefined, where: string) => { if (text && /[^\P{L}\p{Script=Latin}]/u.test(text)) wrong(where, 'it must be in English, in Latin letters') }
  latin(scene.title, 'title')
  latin(scene.purpose, 'purpose')
  latin(scene.description, 'description')
  scene.parts.forEach((part, i) => {
    latin(part.title, `parts[${i}].title`)
    const count = part.sentences.length
    if (count > 0 && count < 3 || count > 12) wrong(`parts[${i}].sentences`, `it has ${count} Sentences, but must have 3 to 12`)
    part.sentences.forEach(({ text }, j) => {
      const where = `parts[${i}].sentences[${j}].text`
      const words = wordsIn(text).length
      if (words > 25) wrong(where, `it has ${words} words, but at most 25 are allowed`)
      if (text && !/[.?!]$/.test(text)) wrong(where, 'it must end in . ? or !')
      latin(text, where)
    })
  })
  const partIds = scene.parts.map(part => part.id)
  const sentenceIds = scene.parts.flatMap(part => part.sentences.map(sentence => sentence.id))
  for (const [language, { parts, sentences }] of Object.entries(scene.translations)) {
    const file = `translations/${language}.json`
    for (const id of Object.keys(parts)) if (!partIds.includes(id)) wrong(`parts.${id}`, 'the package has no part with this id', file)
    for (const id of Object.keys(sentences)) if (!sentenceIds.includes(id)) wrong(`sentences.${id}`, 'the package has no Sentence with this id', file)
  }
  scene.voices.forEach((voice, i) => {
    if (voice.sound && voice.sound !== 'm4a') return wrong(`voices[${i}].sound`, 'the official library only uses m4a')
    for (const id of sentenceIds) {
      const file = `voices/${voice.id}/${id}.m4a`
      const sound = files.get(file)
      const message = sound && problemOfSound(sound)
      if (message) problems.push({ file, message })
    }
  })
  return problems
}

/** All files in [folder] by their path in it. */
function filesIn(folder: string, error: (problem: { file?: string, message: string }) => void): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  const look = (path: string) => {
    for (const item of readdirSync(join(folder, path), { withFileTypes: true })) {
      const file = path + item.name
      if (IGNORED.includes(item.name)) continue
      if (item.isDirectory()) look(`${file}/`)
      else if (item.isFile()) files.set(file, readFileSync(join(folder, file)))
      else error({ file, message: 'links are not allowed' })
    }
  }
  try {
    look('')
  } catch (problem) {
    if ((problem as NodeJS.ErrnoException).code !== 'ENOTDIR') throw problem
    error({ message: 'only folders with Scenes belong here' })
  }
  return files
}

/** In a fixed order, and JSON always written in the same way, so that line ends and spaces make no difference. */
function readyToPack(files: Map<string, Buffer>): Map<string, Buffer> {
  const names = [...files.keys()].sort((a, b) => Number(b === 'package.json') - Number(a === 'package.json') || (a < b ? -1 : 1))
  return new Map(names.map(name => {
    const data = files.get(name)!
    return [name, name.endsWith('.json') ? Buffer.from(JSON.stringify(parseJson(data), null, 2) + '\n') : data]
  }))
}

const haveSameContent = (a: Map<string, Buffer>, b: Map<string, Buffer>) =>
  a.size === b.size && [...a].every(([name, data]) => b.get(name)?.equals(data))
