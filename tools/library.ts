import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { placeOf } from './places.ts'
import { NotRight, prepare, publish } from './publish.ts'
import { verify, waitForRelease } from './verify.ts'

const HELP = `Usage:
  node tools/library.ts check [folder] [--last <place>]    Says what is wrong. With --last it also compares with the last release there
  node tools/library.ts build [folder] --to <folder>        Checks and packs everything to look at, and shows the sizes. Publishes nothing
  node tools/library.ts publish [folder] --to <place> [--about <one line>]  Checks, packs and publishes everything
  node tools/library.ts verify <address of index.json>     Loads a published library and compares sizes and checksums

The folder is "library" if you don't give one. A place is a folder for releases, or github:<owner>/<repository>.`

async function main(): Promise<number> {
  const { values, positionals: [command, given] } = parseArgs({ allowPositionals: true, options: { last: { type: 'string' }, to: { type: 'string' }, about: { type: 'string' } } })
  const folder = given ?? 'library'
  const say = (line: string) => console.log(line)
  if (command === 'check') {
    const { library, release } = await prepare(folder, values.last ? placeOf(values.last) : null, say)
    say(`Everything is right: ${library.packages.length} Scenes${values.last ? `. The next release would have ${release.files.size} files` : ''}`)
    return 0
  }
  if (command === 'build' && values.to) {
    if (values.last) await prepare(folder, placeOf(values.last), () => {})
    const { library, release: { files } } = await prepare(folder, null, say)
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
    const release = await publish(folder, place, say, values.about)
    if (!place.address) return 0
    if (release) await waitForRelease(place.address, release.index)
    return verifyAt(place.address, release ? place.addressOf!(release.name, '') : undefined)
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

async function verifyAt(address: string, only?: string): Promise<number> {
  const problems = await verify(address, fetch, only)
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
