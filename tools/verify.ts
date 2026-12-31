import { readLibrary } from './read-library.ts'
import { problemOfFile } from './release.ts'

type Load = (address: string) => Promise<Response>

/** What is wrong with the official library that is online at [address], as an app would load it. */
export async function verify(address: string, load: Load = fetch): Promise<string[]> {
  const get = async (url: string): Promise<Buffer | string> => {
    const answer = await load(url)
    if (answer.url && !answer.url.startsWith('https://')) return 'it leads to an address without HTTPS'
    return answer.ok ? Buffer.from(await answer.arrayBuffer()) : `the server answers ${answer.status}`
  }
  const index = await get(address)
  if (typeof index === 'string') return [`${address}: ${index}`]
  const read = readLibrary(index, { address, official: true })
  if (read.answer === 'refused') return [`${address}: ${read.problems[0]!.message}`]
  const problems = read.leftOut.map(({ entry, where, message }) => `${address}: packages[${entry}].${where}: ${message}`)
  for (const entry of read.library.packages) {
    const file = await get(entry.address)
    const problem = typeof file === 'string' ? file : problemOfFile(file, entry)
    if (problem) problems.push(`${entry.address}: ${problem}`)
  }
  return problems
}

const TRIES = 20

/** GitHub may need a moment until the address of the latest release leads to the new one, which has this [index]. */
export async function waitForRelease(address: string, index: Buffer, load: Load = fetch, pause = 6_000): Promise<void> {
  for (let i = 0; i < TRIES; i++) {
    const answer = await load(address)
    if (answer.ok && Buffer.from(await answer.arrayBuffer()).equals(index)) return
    await new Promise(done => setTimeout(done, pause))
  }
  throw new Error(`The release is published, but ${address} still gives another index`)
}
