import type { CheckedLibrary, CheckedPackage } from './check.ts'
import { FORMAT } from './fields.ts'
import { MOST_INDEX_BYTES, readLibrary } from './read-library.ts'
import { given } from './read-package.ts'
import { ANY, problemOfFile, sha256, type LastRelease, type Release } from './release.ts'
import { writeZip } from './zip.ts'

/** Makes a whole release from a checked library: the index and all packages. Unchanged packages are the files of the [last] one. */
export function buildRelease(library: CheckedLibrary, last: LastRelease | null): Release {
  const files = new Map<string, Buffer>()
  const entries = library.packages.map(checked => {
    const { id, version } = checked.scene
    const name = `${id}-${version}.sayready`
    const file = checked.unchanged ? last!.files.get(checked.unchanged)! : writeZip(checked.files)
    const entry = entryOf(checked, { url: name, size: file.length, sha256: sha256(file) })
    const problem = problemOfFile(file, entry)
    if (problem) throw new Error(`${name}: ${problem}`)
    files.set(name, file)
    return entry
  })
  const index = Buffer.from(JSON.stringify({
    type: 'sayready-library', format: FORMAT, name: library.name,
    categories: library.categories, packages: entries,
  }, null, 1) + '\n')
  if (index.length > MOST_INDEX_BYTES) throw new Error('index.json is larger than 5 MB')
  const read = readLibrary(index, { address: `${ANY}index.json`, official: true })
  if (read.answer === 'refused' || read.leftOut.length > 0) throw new Error('index.json breaks the rules of the format')
  files.set('index.json', index)
  files.set('removed.json', Buffer.from(JSON.stringify({ ids: library.removed }, null, 1) + '\n'))
  return { files }
}

function entryOf({ scene }: CheckedPackage, file: { url: string, size: number, sha256: string }) {
  const { id, version, level, category, title, purpose, description, author, license, parts, voices, translations } = scene
  const sentences = parts.flatMap(part => part.sentences.map(sentence => sentence.text))
  const languages = Object.entries(translations).map(([language, words]) =>
    [language, given({ title: words.title, purpose: words.purpose, description: words.description })] as const)
  return {
    id, version, format: FORMAT, ...file,
    level, category, title, purpose, description, author, license,
    parts: parts.map(part => part.title), sentences: sentences.length, firstSentences: sentences.slice(0, 3),
    ...(voices.length > 0 ? { voices: voices.map(({ name, accent }) => ({ name, ...given({ accent }) })) } : {}),
    ...(languages.length > 0 ? { translations: Object.fromEntries(languages) } : {}),
  }
}
