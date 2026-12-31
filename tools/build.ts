import type { CheckedLibrary, CheckedPackage } from './check.ts'
import { FORMAT } from './fields.ts'
import { MOST_INDEX_BYTES, readLibrary, type LibraryFile } from './read-library.ts'
import { given } from './read-package.ts'
import { filesOf, NOWHERE, sha256, type Release } from './release.ts'
import { writeZip } from './zip.ts'

/**
 * Makes the index, a preview of each voice, and for each Scene a package without a voice and one with each voice.
 *
 * Without [addressOf], the result is the complete library, and the index names the files next to it. With it, files that were
 * published before aren't made again: the index leads to them where they are, and to the new ones at the address of their name.
 */
export function buildRelease(library: CheckedLibrary, addressOf?: (name: string) => string): Release {
  const files = new Map<string, Buffer>()
  /** Adds a file if it's needed, and gives what the index says about it. */
  const add = (name: string, make: () => Buffer, published: LibraryFile | undefined): File => {
    if (published && addressOf) return { url: published.address, size: published.size, sha256: published.sha256! }
    if (files.has(name)) throw new Error(`Two files would have the name ${name}`)
    const file = make()
    files.set(name, file)
    return { url: addressOf?.(name) ?? name, size: file.length, sha256: sha256(file) }
  }
  const packages = library.packages.map(checked => {
    const { id, version } = checked.scene
    const pack = (name: string, { files, published }: CheckedPackage['withoutVoice']) => add(name, () => writeZip(files), published)
    return entryOf(checked, pack(`${id}-${version}.sayready`, checked.withoutVoice),
      [...checked.withVoice].map(([voice, variant]) => ({ id: voice, ...pack(`${id}-${version}-${voice}.sayready`, variant) })))
  })
  const voices = library.voices.map(({ id, name, accent, gender, preview, published }) =>
    ({ id, name, accent, gender, preview: add(`voice-${id}.m4a`, () => preview, published) }))
  const index = Buffer.from(JSON.stringify({
    type: 'sayready-library', format: FORMAT, name: library.name, categories: library.categories, voices, packages,
  }, null, 1) + '\n')
  if (index.length > MOST_INDEX_BYTES) throw new Error('index.json is larger than 5 MB')

  const addressInRelease = addressOf ?? (name => NOWHERE + name)
  const read = readLibrary(index, { address: addressInRelease('index.json'), official: true })
  if (read.answer === 'refused' || read.leftOut.length > 0 || read.library.voices.length !== voices.length) throw new Error('index.json breaks the rules of the format')
  const problems = new Map(filesOf(read.library).map(({ file, problemOf }) => [file.address, problemOf]))
  for (const [name, file] of files) {
    const problem = problems.get(addressInRelease(name))!(file)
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
