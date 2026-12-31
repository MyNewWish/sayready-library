import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { Fields, isId, LEVELS, parseJson, wordsIn } from './fields.ts'
import { Refused, type Problem } from './problems.ts'
import { readCategory, type Category } from './read-library.ts'
import { readPackageFiles, type ScenePackage } from './read-package.ts'
import type { LastRelease } from './release.ts'
import { problemOfSound } from './sound.ts'

export type CheckedPackage = {
  scene: ScenePackage
  /** Ready to be packed, so the same on every computer. */
  files: Map<string, Buffer>
  /** The name of the file in the last release that has the same content. */
  unchanged?: string
}
export type CheckedLibrary = { name: string, categories: Category[], removed: string[], packages: CheckedPackage[], errors: string[], warnings: string[] }

/** A GitHub release has at most 1,000 files. Two of them are index.json and removed.json. */
const MOST_PACKAGES = 998
const MANY_PACKAGES = 800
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

    const ready = readyToPack(read.files)
    const before = last?.packages.get(id)
    const isSame = before !== undefined && haveSameContent(ready, readyToPack(before.content))
    if (before && !isSame && scene.version <= before.version) error(at, {
      file: 'package.json', where: 'version', message: `the package changed after version ${before.version} was published, so it needs version ${before.version + 1} or higher`,
    })
    packages.push({ scene, files: ready, ...(isSame ? { unchanged: before.name } : {}) })
  }

  for (const id of last?.packages.keys() ?? []) if (!ids.includes(id) && !removed.includes(id)) error('removed.json', { message: `"${id}" was published and its folder is gone, so its id must be here` })
  for (const id of last?.removed ?? []) if (!removed.includes(id)) error('removed.json', { message: `"${id}" was here in the last release and must stay` })
  if (ids.length > MOST_PACKAGES) errors.push(`${basename(folder)}: ${ids.length} Scenes don't fit, because a GitHub release has at most 1,000 files`)
  else if (ids.length >= MANY_PACKAGES) warnings.push(`there are ${ids.length} Scenes, and at most ${MOST_PACKAGES} fit, because a GitHub release has at most 1,000 files`)
  return { name, categories, removed, packages, errors, warnings }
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
  if (!fields.level()) wrong('level', `it must be ${LEVELS.join(', ')}`)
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
