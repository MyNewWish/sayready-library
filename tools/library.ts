import { parseArgs } from 'node:util'
import { buildRelease } from './build.ts'
import { checkLibrary } from './check.ts'
import { placeOf } from './places.ts'
import { lastRelease, NotRight, publish } from './publish.ts'
import { verify, waitForRelease } from './verify.ts'

const HELP = `Usage:
  node tools/library.ts check [folder] [--last <place>]    Says what is wrong. With --last it also compares with the last release there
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
