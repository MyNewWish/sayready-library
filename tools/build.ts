import type { CheckedLibrary, CheckedPackage } from './check.ts'
import { FORMAT } from './fields.ts'
import { MOST_INDEX_BYTES, readLibrary } from './read-library.ts'
import { given } from './read-package.ts'
import { ANY, filesOf, sha256, type LastRelease, type Release } from './release.ts'
import { writeZip } from './zip.ts'

/**
 * Makes a whole release from a checked library: the index, a preview of each voice, and for each Scene a package without a
 * voice and one with each voice. Unchanged packages are the files of the [last] release.
 */
export function buildRelease(library: CheckedLibrary, last: LastRelease | null): Release {
  const files = new Map<string, Buffer>()
  /** Adds a file, and gives what the index says about it. */
  const add = (name: string, file: Buffer) => {
    if (files.has(name)) throw new Error(`Two files would have the name ${name}`)
    files.set(name, file)
    return { url: name, size: file.length, sha256: sha256(file) }
  }
  const packages = library.packages.map(checked => {
    const { id, version } = checked.scene
    const pack = (name: string, { files, unchanged }: CheckedPackage['withoutVoice']) => add(name, unchanged ? last!.files.get(unchanged)! : writeZip(files))
    return entryOf(checked, pack(`${id}-${version}.sayready`, checked.withoutVoice),
      [...checked.withVoice].map(([voice, variant]) => ({ id: voice, ...pack(`${id}-${version}-${voice}.sayready`, variant) })))
  })
  const voices = library.voices.map(({ id, name, accent, gender, preview }) =>
    ({ id, name, accent, gender, preview: add(`voice-${id}.m4a`, preview) }))
  const index = Buffer.from(JSON.stringify({
    type: 'sayready-library', format: FORMAT, name: library.name, categories: library.categories, voices, packages,
  }, null, 1) + '\n')
  if (index.length > MOST_INDEX_BYTES) throw new Error('index.json is larger than 5 MB')

  const read = readLibrary(index, { address: `${ANY}index.json`, official: true })
  if (read.answer === 'refused' || read.leftOut.length > 0 || read.library.voices.length !== voices.length) throw new Error('index.json breaks the rules of the format')
  for (const { file, problemOf } of filesOf(read.library)) {
    const name = file.address.slice(ANY.length)
    const problem = problemOf(files.get(name)!)
    if (problem) throw new Error(`${name}: ${problem}`)
  }
  files.set('index.json', index)
  files.set('removed.json', Buffer.from(JSON.stringify({ ids: library.removed }, null, 1) + '\n'))
  return { files }
}

type File = { url: string, size: number, sha256: string }

function entryOf({ scene }: CheckedPackage, file: File, voices: (File & { id: string })[]) {
  const { id, version, level, category, title, purpose, description, author, license, parts, translations } = scene
  const sentences = parts.flatMap(part => part.sentences.map(sentence => sentence.text))
  const languages = Object.entries(translations).map(([language, words]) =>
    [language, given({ title: words.title, purpose: words.purpose, description: words.description })] as const)
  return {
    id, version, format: FORMAT, ...file,
    level, category, title, purpose, description, author, license,
    parts: parts.map(part => part.title), sentences: sentences.length, firstSentences: sentences.slice(0, 3),
    ...(voices.length > 0 ? { voices } : {}),
    ...(languages.length > 0 ? { translations: Object.fromEntries(languages) } : {}),
  }
}
