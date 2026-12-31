import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { NOWHERE } from './release.ts'

/** Where releases are: on GitHub, or in a folder on this computer. */
export type Place = {
  /**
   * The name of the latest release, a folder with its index.json and removed.json, and the address where this index will
   * always be. Null only if there surely is no release.
   */
  latest(): Promise<{ name: string, folder: string, address: string } | null>
  /** The name for the release after [last]. */
  nameAfter(last: string | undefined): string
  /** Makes a release with this name, which nobody can see yet. [title] and [notes] are for people. */
  draft(name: string, title: string, notes: string): Promise<string>
  upload(draft: string, files: string[]): Promise<void>
  /** The sizes of the files that have arrived. */
  uploaded(draft: string): Promise<Map<string, number>>
  /** Makes the draft the latest release. */
  publish(draft: string): Promise<void>
  /** Deletes the draft. Never deletes a release that can be seen. */
  discard(draft: string): Promise<void>
  /** Where everybody can load the index of the latest release, if it's online. */
  address?: string
  /** Where a file of the release [name] will always be. With it, a release only has new files; without it, it's complete. */
  addressOf?(name: string, file: string): string
  mostFiles?: number
}

/** `github:<owner>/<repository>`, or a folder. */
export const placeOf = (name: string): Place => name.startsWith('github:') ? gitHubPlace(name.slice('github:'.length)) : folderPlace(name)

export function folderPlace(folder: string): Place {
  return {
    async latest() {
      const numbers = existsSync(folder) ? readdirSync(folder).flatMap(name => /^release-(\d+)$/.exec(name)?.[1] ?? []).map(Number) : []
      const number = Math.max(0, ...numbers)
      return number === 0 ? null : { name: `release-${number}`, folder: join(folder, `release-${number}`), address: `${NOWHERE}index.json` }
    },
    nameAfter: last => `release-${Number(last?.replace('release-', '') ?? 0) + 1}`,
    async draft(name) {
      const draft = join(folder, name.replace('release', 'draft'))
      rmSync(draft, { recursive: true, force: true }) // from a run that was stopped
      mkdirSync(draft, { recursive: true })
      return draft
    },
    async upload(draft, files) { for (const file of files) copyFileSync(file, join(draft, basename(file))) },
    async uploaded(draft) { return new Map(readdirSync(draft).map(name => [name, statSync(join(draft, name)).size])) },
    async publish(draft) { renameSync(draft, join(folder, basename(draft).replace('draft', 'release'))) },
    async discard(draft) { rmSync(draft, { recursive: true, force: true }) },
  }
}

const isOurs = (tag: string) => /^release-\d{10}$/.test(tag)

type Run = (args: string[]) => Promise<string>
const gh: Run = async args => (await promisify(execFile)('gh', args, { maxBuffer: 50_000_000 })).stdout

/** The releases of a GitHub repository, through GitHub's own program `gh`. */
export function gitHubPlace(repository: string, run: Run = gh, now = () => new Date()): Place {
  const inRepository = ['--repo', repository]
  const addressOf = (name: string, file: string) => `https://github.com/${repository}/releases/download/${name}/${file}`
  return {
    async latest() {
      await run(['api', `repos/${repository}`]) // so that "not found" below can only mean the release
      let tag: string
      try {
        tag = (await run(['api', `repos/${repository}/releases/latest`, '--jq', '.tag_name'])).trim()
      } catch (error) {
        if (/HTTP 404/.test(String((error as { stderr?: string }).stderr))) return null
        throw error
      }
      if (!isOurs(tag)) throw new Error(`The latest release of ${repository} is "${tag}", but only this program may make releases there`)
      const folder = mkdtempSync(join(tmpdir(), 'library-last-'))
      await run(['release', 'download', tag, ...inRepository, '--dir', folder, '--pattern', 'index.json', '--pattern', 'removed.json'])
      return { name: tag, folder, address: addressOf(tag, 'index.json') }
    },
    // the time in UTC as yymmddhhmm, so that names sort by age
    nameAfter: () => `release-${now().toISOString().replace(/\D/g, '').slice(2, 12)}`,
    async draft(tag, title, notes) {
      const existing = JSON.parse(await run(['release', 'list', ...inRepository, '--limit', '100', '--json', 'tagName,isDraft'])) as { tagName: string, isDraft: boolean }[]
      for (const { tagName, isDraft } of existing) if (isDraft && isOurs(tagName)) await run(['release', 'delete', tagName, ...inRepository, '--yes']) // from a run that was stopped
      const commit = process.env['GITHUB_SHA']
      await run(['release', 'create', tag, ...inRepository, '--draft', '--title', title, '--notes', notes, ...(commit ? ['--target', commit] : [])])
      return tag
    },
    async upload(draft, files) {
      for (let i = 0; i < files.length; i += 50) await run(['release', 'upload', draft, ...inRepository, ...files.slice(i, i + 50)])
    },
    async uploaded(draft) {
      const { assets } = JSON.parse(await run(['release', 'view', draft, ...inRepository, '--json', 'assets'])) as { assets: { name: string, size: number }[] }
      return new Map(assets.map(({ name, size }) => [name, size]))
    },
    async publish(draft) { await run(['release', 'edit', draft, ...inRepository, '--draft=false', '--latest']) },
    async discard(draft) {
      // publishing can work although its answer got lost
      const { isDraft } = JSON.parse(await run(['release', 'view', draft, ...inRepository, '--json', 'isDraft'])) as { isDraft: boolean }
      if (!isDraft) throw new Error(`${draft} is already published, so it stays`)
      await run(['release', 'delete', draft, ...inRepository, '--yes'])
    },
    address: `https://github.com/${repository}/releases/latest/download/index.json`,
    addressOf,
    mostFiles: 1000,
  }
}
