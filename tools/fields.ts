import { Refused, type Problem, type Reason } from './problems.ts'

export const FORMAT = 1
export const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9-]{1,60}$/.test(value)
export const isLanguage = (value: unknown): value is string => typeof value === 'string' && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(value)
const isOneLine = (text: string) => !/[\p{Cc}\u2028\u2029]/u.test(text)

/** A word is what stands between spaces and has a letter or digit. */
export const wordsIn = (text: string) => text.split(/\s+/).filter(word => /[\p{L}\p{Nd}]/u.test(word))
/** The same for two Sentences that differ only in capitals and marks. */
export const sameWords = (text: string) => wordsIn(text).map(word => word.toLowerCase().replace(/[^\p{L}\p{Nd}]/gu, '')).join(' ')

export function parseJson(bytes: Uint8Array, file?: string): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) // leaves out a BOM
  } catch (error) {
    throw new Refused({ reason: 'wrong-json', message: `it is not JSON in UTF-8 (${(error as Error).message})`, ...(file ? { file } : {}) })
  }
}

type Rules = { required?: boolean, most?: number, lines?: boolean }

/** Reads the fields of one JSON object. A wrong field goes to [report], so that an author sees all mistakes at once. */
export class Fields {
  private readonly json: Record<string, unknown>
  private readonly path: string
  private readonly report: (problem: Problem) => void

  constructor(json: unknown, path: string, report: (problem: Problem) => void) {
    this.path = path
    this.report = report
    this.json = isObject(json) ? json : {}
    if (!isObject(json)) report({ reason: 'wrong-field', where: path, message: 'it must be an object { … }' })
  }

  raw(name: string): unknown { return Object.hasOwn(this.json, name) ? this.json[name] : undefined }
  where(name: string) { return this.path ? `${this.path}.${name}` : name }
  wrong(name: string, message: string, reason: Reason = 'wrong-field') { this.report({ reason, where: this.where(name), message }) }

  text(name: string, { required = false, most = Infinity, lines = false }: Rules = {}): string | undefined {
    const value = this.raw(name)
    if (value === undefined && !required) return undefined
    if (value === undefined) this.wrong(name, 'it is missing')
    else if (typeof value !== 'string') this.wrong(name, 'it must be a text')
    else if (required && value.trim() === '') this.wrong(name, 'it is empty')
    else if (value.length > most) this.wrong(name, `it has ${value.length} characters, but at most ${most} are allowed`)
    else if (!lines && !isOneLine(value)) this.wrong(name, 'it must be one line')
    else return value
    return undefined
  }

  id(name: string, required = true): string | undefined {
    const value = this.raw(name)
    if (isId(value)) return value
    if (value !== undefined || required) this.wrong(name, value === undefined ? 'it is missing' : 'it must have only a–z, 0–9 and -, and at most 60 characters')
    return undefined
  }

  wholeNumber(name: string, required = true): number | undefined {
    const value = this.raw(name)
    if (Number.isSafeInteger(value) && (value as number) >= 1) return value as number
    if (value !== undefined || required) this.wrong(name, value === undefined ? 'it is missing' : 'it must be a whole number from 1')
    return undefined
  }

  /** One of [known], or undefined for another value, because there may be more of them later. */
  oneOf(name: string, known: readonly string[]): string | undefined {
    const value = this.raw(name)
    return known.find(one => one === value)
  }

  language(name: string): string | undefined {
    const value = this.raw(name)
    if (value === undefined || isLanguage(value)) return value
    this.wrong(name, 'it must be a language tag, such as en-US')
    return undefined
  }

  /** The fields of an object inside this one, found at [path]. */
  inside(value: unknown, path: string): Fields { return new Fields(value, path, this.report) }

  /** What [read] makes of each value in a list. [read] gets the values' own path. */
  list<T>(name: string, { least = 0, most = Infinity, required = false }, read: (value: unknown, path: string) => T): T[] {
    const value = this.raw(name)
    if (value === undefined && !required) return []
    if (!Array.isArray(value)) this.wrong(name, value === undefined ? 'it is missing' : 'it must be a list [ … ]')
    else if (value.length < least) this.wrong(name, `it needs at least ${least}`)
    else if (value.length > most) this.wrong(name, `it has ${value.length}, but at most ${most} are allowed`)
    else return value.map((item, i) => read(item, `${this.where(name)}[${i}]`))
    return []
  }

  texts(name: string, rules: { least?: number, most?: number }, mostCharacters = Infinity): string[] {
    return this.list(name, rules, (value, where) => {
      if (typeof value === 'string' && value.trim() !== '' && isOneLine(value) && value.length <= mostCharacters) return value
      this.report({ reason: 'wrong-field', where, message: `it must be one line of text${mostCharacters < Infinity ? ` with at most ${mostCharacters} characters` : ''}` })
      return ''
    })
  }

  /** A text for each key, such as { "s1": "…" }. */
  textByKey(name: string): Record<string, string> {
    const value = this.raw(name)
    if (value === undefined) return {}
    const fields = new Fields(value, this.where(name), this.report)
    return Object.fromEntries(Object.keys(fields.json).flatMap(key => {
      const text = fields.text(key, { lines: true })
      return text === undefined ? [] : [[key, text]]
    }))
  }

  /** What [read] makes of the object for each language. */
  byLanguage<T>(name: string, read: (fields: Fields) => T): Record<string, T> {
    const value = this.raw(name)
    if (value === undefined) return {}
    const fields = new Fields(value, this.where(name), this.report)
    return Object.fromEntries(Object.entries(fields.json).filter(([language]) => isLanguage(language))
      .map(([language, words]) => [language, read(new Fields(words, fields.where(language), this.report))]))
  }

  /** Stops here if this isn't a [type] of a format that is known. */
  checkTypeAndFormat(type: string, otherType: Reason, stop: (problem: Problem) => never) {
    const found = this.raw('type')
    if (found === undefined) stop({ reason: 'wrong-field', where: 'type', message: 'it is missing' })
    if (found !== type) stop({ reason: otherType, where: 'type', message: `it must be "${type}"` })
    const format = this.raw('format')
    if (!Number.isSafeInteger(format) || (format as number) < 1) stop({ reason: 'wrong-field', where: 'format', message: `it must be ${FORMAT}` })
    if ((format as number) > FORMAT) stop({ reason: 'newer-format', where: 'format', message: `it is ${format}, but only ${FORMAT} is known here` })
  }
}

export const GENDERS = ['female', 'male'] as const
export const LEVELS = ['beginner', 'intermediate', 'advanced'] as const

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
