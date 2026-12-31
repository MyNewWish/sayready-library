import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { buildRelease } from './build.ts'
import { checkLibrary } from './check.ts'
import { placeOf } from './places.ts'
import { lastRelease, NotRight, publish } from './publish.ts'
import { verify, waitForRelease } from './verify.ts'

const HELP = `Usage:
  node tools/library.ts check [folder] [--last <place>]    Says what is wrong. With --last it also compares with the last release there
  node tools/library.ts build [folder] --to <folder>        Checks and packs everything to look at, and shows the sizes. Publishes nothing
  node tools/library.ts publish [folder] --to <place>      Checks, packs and publishes everything
  node tools/library.ts verify <address of index.json>     Loads a published library and compares sizes and checksums

The folder is "library" if you don't give one. A place is a folder for releases, or github:<owner>/<repository>.`

async function main(): Promise<number> {
  const { values, positionals: [command, given] } = parseArgs({ allowPositionals: true, options: { last: { type: 'string' }, to: { type: 'string' } } })
  if (command === 'check') {
    const last = values.last ? await lastRelease(placeOf(values.last)) : null
    const library = checkLibrary(given ?? 'library', last?.release ?? null)
    const { errors, warnings, packages } = library
    warnings.forEach(warning => console.log(`Warning: ${warning}`))
    if (errors.length > 0) throw new NotRight(errors)
    buildRelease(library, last?.release ?? null) // some limits only show when everything is packed
    console.log(`Everything is right: ${packages.length} Scenes${values.last ? last ? `, compared with release ${last.number}` : '. There is no release yet' : ''}`)
    return 0
  }
  if (command === 'build' && values.to) {
    const last = values.last ? await lastRelease(placeOf(values.last)) : null
    const library = checkLibrary(given ?? 'library', last?.release ?? null)
    if (library.errors.length > 0) throw new NotRight(library.errors)
    const { files } = buildRelease(library, last?.release ?? null)
    writeBuild(values.to, files)
    for (const { scene } of library.packages) {
      const sizeOf = (end = '') => readable(files.get(`${scene.id}-${scene.version}${end}.sayready`)!.length).padStart(8)
      console.log(`${scene.id.padEnd(40)} version ${scene.version}  ${sizeOf()}`)
      for (const voice of scene.voices) console.log(`  with ${`${voice.name}, ${voice.accent}, ${voice.gender} (${voice.id})`.padEnd(44)}  ${sizeOf(`-${voice.id}`)}`)
    }
    console.log(`\n${library.packages.length} Scenes, ${library.voices.length} voices, ${files.size} files, ${readable([...files.values()].reduce((sum, file) => sum + file.length, 0))} together, in ${values.to}`)
    return 0
  }
  if (command === 'publish' && values.to) {
    const place = placeOf(values.to)
    const release = await publish(given ?? 'library', place, line => console.log(line))
    if (!place.address) return 0
    if (release) await waitForRelease(place.address, release.files.get('index.json')!)
    return verifyAt(place.address)
  }
  if (command === 'verify' && given) {
    return verifyAt(given)
  }
  console.error(HELP)
  return 1
}

const readable = (bytes: number) => bytes < 100_000 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`

/** Replaces an earlier build in [folder], and leaves other files alone. */
function writeBuild(folder: string, files: Map<string, Buffer>) {
  mkdirSync(folder, { recursive: true })
  for (const name of readdirSync(folder)) if (name.endsWith('.sayready')) rmSync(join(folder, name))
  for (const [name, file] of files) writeFileSync(join(folder, name), file)
}

async function verifyAt(address: string): Promise<number> {
  const problems = await verify(address)
  problems.forEach(problem => console.error(problem))
  if (problems.length === 0) console.log(`Every package at ${address} fits its size and checksum`)
  return problems.length === 0 ? 0 : 1
}

try {
  process.exitCode = await main()
} catch (error) {
  if (error instanceof NotRight) console.error(`${error.errors.join('\n')}\n\n${error.errors.length} mistakes`)
  else console.error(`Error: ${(error as Error).message}`)
  process.exitCode = 1
}
