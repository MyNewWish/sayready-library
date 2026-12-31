import { isHttps, readLibrary } from './read-library.ts'
import { filesOf } from './release.ts'

type Load = (address: string, how: { redirect: 'manual', method: 'GET' | 'HEAD' }) => Promise<Response>
const MOST_REDIRECTS = 10

/** The file at [address], or what went wrong. */
async function get(address: string, load: Load): Promise<Buffer | string> {
  const answer = await ask(address, load, 'GET')
  return typeof answer === 'string' ? answer : Buffer.from(await answer.arrayBuffer())
}

/** Follows redirects itself, because each of them must use HTTPS. */
async function ask(address: string, load: Load, method: 'GET' | 'HEAD'): Promise<Response | string> {
  for (let i = 0; i <= MOST_REDIRECTS; i++) {
    if (!isHttps(address)) return `${address} doesn't use HTTPS`
    try {
      const answer = await load(address, { redirect: 'manual', method })
      const next = answer.status >= 300 && answer.status < 400 ? answer.headers.get('location') : null
      if (!next) return answer.ok ? answer : `the server answers ${answer.status}`
      address = new URL(next, address).href
    } catch (error) {
      return `it can't be loaded (${(error as Error).message})`
    }
  }
  return 'it has too many redirects'
}

/**
 * What is wrong with the official library that is online at [address], as an app would load it. With [only], files whose
 * address begins otherwise were checked before, so they only need to be there with the right size.
 */
export async function verify(address: string, load: Load = fetch, only = ''): Promise<string[]> {
  const index = await get(address, load)
  if (typeof index === 'string') return [`${address}: ${index}`]
  const read = readLibrary(index, { address, official: true })
  if (read.answer === 'refused') return [`${address}: ${read.problems[0]!.message}`]
  const problems = read.leftOut.map(({ entry, where, message }) => `${address}: packages[${entry}].${where}: ${message}`)
  for (const { file, problemOf } of filesOf(read.library)) {
    if (!file.address.startsWith(only)) {
      const answer = await ask(file.address, load, 'HEAD')
      const size = typeof answer === 'string' ? null : answer.headers.get('content-length')
      if (typeof answer === 'string') problems.push(`${file.address}: ${answer}`)
      else if (size !== null && Number(size) !== file.size) problems.push(`${file.address}: it has ${size} bytes, but the index says ${file.size}`)
      continue
    }
    const data = await get(file.address, load)
    const problem = typeof data === 'string' ? data : problemOf(data)
    if (problem) problems.push(`${file.address}: ${problem}`)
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
