import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRelease } from './build.ts'
import { checkLibrary } from './check.ts'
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

export async function lastRelease(place: Place): Promise<{ number: number, release: LastRelease } | null> {
  const latest = await place.latest()
  return latest && { number: latest.number, release: readRelease(latest.folder) }
}

/** Checks the library in [folder] and makes it the latest release in [place]. Null if nothing changed since the last one. */
export async function publish(folder: string, place: Place, say: (line: string) => void): Promise<Release | null> {
  const last = await lastRelease(place)
  const library = checkLibrary(folder, last?.release ?? null)
  library.warnings.forEach(warning => say(`Warning: ${warning}`))
  if (library.errors.length > 0) throw new NotRight(library.errors)
  const release = buildRelease(library, last?.release ?? null)
  if (last && isSame(release, last.release)) {
    say(`Nothing changed since release ${last.number}`)
    return null
  }

  const number = (last?.number ?? 0) + 1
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
  const packed = library.packages.filter(checked => [checked.withoutVoice, ...checked.withVoice.values()].some(variant => !variant.unchanged))
  say(`Release ${number} has ${library.packages.length} Scenes, ${packed.length} of them new or changed${packed.length > 0 ? `: ${packed.map(p => p.scene.id).join(', ')}` : ''}`)
  return release
}

const isSame = (a: Release, b: Release) =>
  a.files.size === b.files.size && [...a.files].every(([name, file]) => b.files.get(name)?.equals(file))
