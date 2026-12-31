import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readLibrary } from './read-library.ts'
import { readPackage } from './read-package.ts'

/** A release as files next to each other. */
export type Release = { files: Map<string, Buffer> }
/** What the last release had, for comparing. */
export type LastRelease = Release & { packages: Map<string, { version: number, name: string, content: Map<string, Buffer> }>, removed: string[] }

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
  const packages: LastRelease['packages'] = new Map()
  for (const entry of read.library.packages) {
    const name = entry.address.slice(ANY.length)
    const problem = problemOfFile(load(name), entry)
    if (problem) throw new Error(`The release is damaged: ${name}: ${problem}`)
    const inside = readPackage(files.get(name)!)
    if (inside.answer === 'ok') packages.set(entry.id, { version: entry.version, name, content: inside.files })
  }
  const { ids } = JSON.parse(load('removed.json').toString()) as { ids: string[] }
  return { files, packages, removed: ids }
}

/** What doesn't fit between a package's [file] and its entry in the index, or null. */
export function problemOfFile(file: Buffer, entry: { id: string, version: number, size: number, sha256?: string }): string | null {
  if (file.length !== entry.size) return `it has ${file.length} bytes, but the index says ${entry.size}`
  if (sha256(file) !== entry.sha256) return 'its checksum is not the one in the index'
  const read = readPackage(file)
  if (read.answer === 'refused') return read.problems[0]!.message
  if (read.package.id !== entry.id || read.package.version !== entry.version) return 'its id or version is not the one in the index'
  return null
}
