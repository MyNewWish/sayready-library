import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRelease } from './build.ts'
import { checkLibrary, type CheckedLibrary } from './check.ts'
import type { Place } from './places.ts'
import { readRelease, type LastRelease, type Release } from './release.ts'

/** The mistakes in a library, each with its file. */
export class NotRight extends Error {
  readonly errors: string[]
  constructor(errors: string[]) {
    super(errors.join('\n'))
    this.errors = errors
  }
}

type Prepared = { number: number, last: LastRelease | null, library: CheckedLibrary, release: Release }

/** Checks the library in [folder] and makes everything that its next release in [place] needs. Without [place], the complete library. */
export async function prepare(folder: string, place: Place | null, say: (line: string) => void): Promise<Prepared> {
  const latest = await place?.latest()
  const last = latest ? readRelease(latest.folder, latest.address) : null
  const number = (latest?.number ?? 0) + 1
  const library = checkLibrary(folder, last)
  library.warnings.forEach(warning => say(`Warning: ${warning}`))
  if (library.errors.length > 0) throw new NotRight(library.errors)
  const release = buildRelease(library, place?.addressOf && (name => place.addressOf!(number, name)))
  const count = release.files.size
  if (count > (place?.mostFiles ?? Infinity)) throw new NotRight([`${folder}: the next release would have ${count.toLocaleString('en-US')} files, but at most ${place!.mostFiles!.toLocaleString('en-US')} fit. Publish a part of the changes first`])
  return { number, last, library, release }
}

/** Checks the library in [folder] and makes it the latest release in [place]. Null if nothing changed since the last one. */
export async function publish(folder: string, place: Place, say: (line: string) => void): Promise<{ number: number, index: Buffer } | null> {
  const { number, last, library, release } = await prepare(folder, place, say)
  if (last && [...last.files].every(([name, file]) => release.files.get(name)?.equals(file))) {
    say(`Nothing changed since release ${number - 1}`)
    return null
  }

  const ready = mkdtempSync(join(tmpdir(), 'library-next-'))
  try {
    for (const [name, file] of release.files) writeFileSync(join(ready, name), file)
    const draft = await place.draft(number)
    try {
      await place.upload(draft, [...release.files.keys()].map(name => join(ready, name)))
      const arrived = await place.uploaded(draft)
      for (const [name, file] of release.files) if (arrived.get(name) !== file.length) throw new Error(`${name} didn't arrive completely`)
      await place.publish(draft)
    } catch (error) {
      await place.discard(draft).catch(problem => say(`Warning: release ${number} was not deleted: ${(problem as Error).message}`))
      throw error
    }
  } finally {
    rmSync(ready, { recursive: true, force: true })
  }
  const packed = library.packages.filter(checked => [checked.withoutVoice, ...checked.withVoice.values()].some(variant => !variant.published))
  say(`Release ${number} has ${release.files.size} files, and leads to ${library.packages.length} Scenes, ${packed.length} of them new or changed${packed.length > 0 ? `: ${packed.map(p => p.scene.id).join(', ')}` : ''}`)
  return { number, index: release.files.get('index.json')! }
}
