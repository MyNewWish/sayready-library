import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readLibrary, type Library, type LibraryFile } from './read-library.ts'
import { readPackage } from './read-package.ts'
import { problemOfSound } from './sound.ts'

/** Files by their name. */
export type Release = { files: Map<string, Buffer> }
/** What the last release says about itself. Its other files aren't needed, because the same content always has the same checksum. */
export type LastRelease = { library: Library, removed: string[], files: Release['files'] }

export const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
/** The address of a release that isn't online. */
export const NOWHERE = 'https://release.invalid/'

/** Reads the index and removed.json in [folder]. [address] is where this index will always be. */
export function readRelease(folder: string, address: string): LastRelease {
  const load = (name: string) => {
    if (!existsSync(join(folder, name))) throw new Error(`The last release is not complete: ${name} is missing`)
    return readFileSync(join(folder, name))
  }
  const files = new Map(['index.json', 'removed.json'].map(name => [name, load(name)]))
  const read = readLibrary(files.get('index.json')!, { address, official: true })
  if (read.answer === 'refused') throw new Error(`The last release is damaged: index.json: ${read.problems[0]!.message}`)
  for (const { entry, where, message } of read.leftOut) throw new Error(`The last release is damaged: index.json: packages[${entry}].${where}: ${message}`)
  const { ids } = JSON.parse(files.get('removed.json')!.toString()) as { ids: string[] }
  return { library: read.library, removed: ids, files }
}

/** Every file that the index names, and what doesn't fit between it and its entry. */
export function filesOf(library: Library): { file: LibraryFile, problemOf: (data: Buffer) => string | null }[] {
  const check = (file: LibraryFile, inside: (data: Buffer) => string | null) => ({ file, problemOf: (data: Buffer) =>
    data.length !== file.size ? `it has ${data.length} bytes, but the index says ${file.size}`
    : sha256(data) !== file.sha256 ? 'its checksum is not the one in the index'
    : inside(data) })
  return [
    ...library.voices.flatMap(voice => voice.preview ? [check(voice.preview, problemOfSound)] : []),
    ...library.packages.flatMap(({ id, version, voices, ...entry }) => {
      const isScene = (wanted: string[]) => (data: Buffer) => {
        const read = readPackage(data)
        if (read.answer === 'refused') return read.problems[0]!.message
        if (read.package.id !== id || read.package.version !== version) return 'its id or version is not the one in the index'
        return read.package.voices.map(voice => voice.id).join() === wanted.join() ? null : 'its voice is not the one in the index'
      }
      return [check(entry, isScene([])), ...voices.map(voice => check(voice, isScene([voice.id])))]
    }),
  ]
}
