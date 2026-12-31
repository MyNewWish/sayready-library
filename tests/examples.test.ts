// The contract with the apps: every example gets the answer of examples/expected.json.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { readLibrary } from '../tools/read-library.ts'
import { readPackage } from '../tools/read-package.ts'

const examples = join(import.meta.dirname, '..', 'examples')
const expected = JSON.parse(readFileSync(join(examples, 'expected.json'), 'utf8'))

/** The answer without the words that only people read. */
const reasonOf = (problem: { reason: string, file?: string, where?: string }) =>
  ({ reason: problem.reason, ...(problem.file ? { file: problem.file } : {}), ...(problem.where ? { where: problem.where } : {}) })

for (const { example, about, ...answer } of expected.packages) test(`${example}: ${about}`, () => {
  const read = readPackage(readFileSync(join(examples, example)))
  assert.deepEqual(read.answer === 'refused' ? { answer: read.answer, ...reasonOf(read.problems[0]!) } : {
    answer: read.answer,
    package: {
      id: read.package.id, version: read.package.version, title: read.package.title, level: read.package.level ?? null,
      parts: read.package.parts.length, sentences: read.package.parts.flatMap(p => p.sentences).length,
      voices: read.package.voices.map(v => v.id), languages: Object.keys(read.package.translations).sort(),
    },
  }, answer)
})

for (const { example, about, address, official, ...answer } of expected.libraries) test(`${example}: ${about}`, () => {
  const read = readLibrary(readFileSync(join(examples, example)), { address, official })
  assert.deepEqual(read.answer === 'refused' ? { answer: read.answer, ...reasonOf(read.problems[0]!) } : {
    answer: read.answer,
    library: {
      name: read.library.name, categories: read.library.categories.map(c => c.id),
      voices: read.library.voices.map(v => ({ id: v.id, ...(v.preview ? { preview: v.preview.address } : {}) })),
      packages: read.library.packages.map(p => ({ id: p.id, url: p.address, ...(p.voices.length > 0 ? { voices: p.voices.map(v => ({ id: v.id, url: v.address })) } : {}), ...(p.needsUpdate ? { needsUpdate: true } : {}) })),
      leftOut: read.leftOut.map(({ entry, where }) => ({ entry, where })),
    },
  }, answer)
})

test('every example has an expected answer', () => {
  const files = ['packages', 'libraries'].flatMap(folder => readdirSync(join(examples, folder)).map(name => `${folder}/${name}`))
  const answers = [...expected.packages, ...expected.libraries].map(e => e.example)
  assert.deepEqual(files.sort(), answers.sort())
})
