import { isHttps, readLibrary } from './read-library.ts'
import { problemOfFile } from './release.ts'

type Load = (address: string, how: { redirect: 'manual' }) => Promise<Response>
const MOST_REDIRECTS = 10

/** The file at [address], or what went wrong. Follows redirects itself, because each of them must use HTTPS. */
async function get(address: string, load: Load): Promise<Buffer | string> {
  for (let i = 0; i <= MOST_REDIRECTS; i++) {
    if (!isHttps(address)) return `${address} doesn't use HTTPS`
    try {
      const answer = await load(address, { redirect: 'manual' })
      const next = answer.status >= 300 && answer.status < 400 ? answer.headers.get('location') : null
      if (!next) return answer.ok ? Buffer.from(await answer.arrayBuffer()) : `the server answers ${answer.status}`
      address = new URL(next, address).href
    } catch (error) {
      return `it can't be loaded (${(error as Error).message})`
    }
  }
  return 'it has too many redirects'
}

/** What is wrong with the official library that is online at [address], as an app would load it. */
export async function verify(address: string, load: Load = fetch): Promise<string[]> {
  const index = await get(address, load)
  if (typeof index === 'string') return [`${address}: ${index}`]
  const read = readLibrary(index, { address, official: true })
  if (read.answer === 'refused') return [`${address}: ${read.problems[0]!.message}`]
  const problems = read.leftOut.map(({ entry, where, message }) => `${address}: packages[${entry}].${where}: ${message}`)
  for (const entry of read.library.packages) {
    const file = await get(entry.address, load)
    const problem = typeof file === 'string' ? file : problemOfFile(file, entry)
    if (problem) problems.push(`${entry.address}: ${problem}`)
  }
  return problems
}

const TRIES = 20

/** GitHub may need a moment until the address of the latest release leads to the new one, which has this [index]. */
export async function waitForRelease(address: string, index: Buffer, load: Load = fetch, pause = 6_000): Promise<void> {
  for (let i = 0; i < TRIES; i++) {
    const online = await get(address, load)
    if (typeof online !== 'string' && online.equals(index)) return
    await new Promise(done => setTimeout(done, pause))
  }
  throw new Error(`The release is published, but ${address} still gives another index`)
}
