import type { CheckedLibrary } from './check.ts'
import type { LastRelease } from './release.ts'

/** What changed since the last release, for people. */
export function changesOf(library: CheckedLibrary, last: LastRelease | null): string {
  const before = new Map(last?.library.packages.map(entry => [entry.id, entry]))
  const news = library.packages.filter(({ scene }) => !before.has(scene.id))
  const known = library.packages.filter(({ scene }) => before.has(scene.id))
  const corrected = known.filter(({ scene }) => scene.version !== before.get(scene.id)!.version)
  const spoken = known.filter(checked => !corrected.includes(checked) && [...checked.withVoice.values()].some(voice => !voice.published))
  const left = [...before.values()].filter(({ id }) => !library.packages.some(({ scene }) => scene.id === id))

  const groups: [string, string[]][] = [
    ['New', news.map(titleOf)], ['Corrected', corrected.map(titleOf)], ['New voices', spoken.map(titleOf)], ['Removed', left.map(({ title }) => title)],
  ]
  const changed = groups.filter(([, titles]) => titles.length > 0)
  const lists = changed.map(([name, titles]) => `### ${name}\n\n${titles.map(title => `- ${title}`).join('\n')}`)
  return [...lists, `The library now has ${library.packages.length} Scenes and ${library.voices.length} voices. This release only has the files that are new. The others are in older releases, so never delete a release.`].join('\n\n')
}

const titleOf = ({ scene }: CheckedLibrary['packages'][number]) => scene.title
