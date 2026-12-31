import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readLibrary, type Library, type LibraryFile } from './read-library.ts'
import { readPackage } from './read-package.ts'
import { problemOfSound } from './sound.ts'

/** A release as files next to each other. */
export type Release = { files: Map<string, Buffer> }
/** One published file and what is in it. */
export type Published = { name: string, content: Map<string, Buffer> }
/** What the last release had, for comparing. */
export type LastRelease = Release & { packages: Map<string, { version: number, scene: Published, voices: Map<string, Published> }>, removed: string[] }

export const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
/** File names in a release are next to its index, so any address will do for reading it. */
export const ANY = 'https://release.invalid/'

/** Reads a release from [folder]. Throws if anything in it doesn't fit, because the next one is built from it. */
export function readRelease(folder: string): LastRelease {
  const files = new Map<string, Buffer>()
  const load = (name: string) => {
    if (!existsSync(join(folder, name))) throw new Error(`The release is not complete: ${name} is missing`)
    const file = readFileSync(join(folder, name))
    files.set(name, file)
    return file
  }
  const read = readLibrary(load('index.json'), { address: `${ANY}index.json`, official: true })
  if (read.answer === 'refused') throw new Error(`The release is damaged: index.json: ${read.problems[0]!.message}`)
  for (const { entry, where, message } of read.leftOut) throw new Error(`The release is damaged: index.json: packages[${entry}].${where}: ${message}`)
  const nameOf = (file: LibraryFile) => file.address.slice(ANY.length)
  for (const { file, problemOf } of filesOf(read.library)) {
    const problem = problemOf(load(nameOf(file)))
    if (problem) throw new Error(`The release is damaged: ${nameOf(file)}: ${problem}`)
  }
  const published = (file: LibraryFile): Published => {
    const inside = readPackage(files.get(nameOf(file))!)
    return { name: nameOf(file), content: inside.answer === 'ok' ? inside.files : new Map() }
  }
  const packages: LastRelease['packages'] = new Map(read.library.packages.map(entry =>
    [entry.id, { version: entry.version, scene: published(entry), voices: new Map(entry.voices.map(voice => [voice.id, published(voice)])) }]))
  const { ids } = JSON.parse(load('removed.json').toString()) as { ids: string[] }
  return { files, packages, removed: ids }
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
