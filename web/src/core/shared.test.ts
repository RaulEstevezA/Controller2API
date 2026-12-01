/**
 * The cases in shared/test-cases/calls/, which the desktop version's tests read too (shared/README.md):
 * each `<module>.<function>.json` holds the arguments of a core function and the result it must give.
 *
 * `UPDATE_SHARED=1 npx vitest run src/core/shared.test.ts` writes the results again from what the web
 * version does now; the desktop version then has to match them.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { designInputOf, readControllers, type ControllerInput } from '../app/controllerInput.ts'
import { projectOf } from '../app/projectOf.ts'
import { buildDesign, type DesignEdits } from './design/design.ts'
import { checkDesign } from './design/validate.ts'
import { resultShape } from './analysis/shape.ts'
import { plural, singular, words } from './analysis/words.ts'
import { EXAMPLES } from '../examples/index.ts'
import { detectLanguage, LANGUAGES, readSurface } from './importers/code/registry.ts'

// Tests run from web/
const FOLDER = resolve(process.cwd(), '../shared/test-cases/calls')
const UPDATE = process.env.UPDATE_SHARED === '1'

// oxlint-disable-next-line no-explicit-any
type AnyFunction = (...args: any[]) => unknown

/** From the input of the Controllers pane and the user's edits to the design and its problems, as both versions run it. */
function designOf(input: ControllerInput, edits: DesignEdits) {
  const designInput = designInputOf(readControllers(input))
  if (!designInput) return { design: null, problems: [] }
  const design = buildDesign(designInput, edits)
  return { design, problems: checkDesign(design) }
}

/** Every function with shared cases, by `<module>.<function>`. */
const SHARED_FUNCTIONS: Record<string, AnyFunction> = {
  'words.words': words,
  'words.singular': singular,
  'shape.resultShape': resultShape,
  'registry.detectLanguage': (text: string) => detectLanguage(text)?.id ?? null,
  'registry.readSurface': readSurface,
  'input.readControllers': readControllers,
  'design.designOf': designOf,
  'words.plural': plural,
  'generate.projectOf': projectOf,
}

/** What JSON keeps of a value: the files hold JSON, so `undefined` keys disappear as they do there. */
const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value === undefined ? null : value))

const writeJson = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 1)}\n`)

describe('shared data', () => {
  // What each language says about controllers is data: the desktop version reads this same file
  it('vocabularies', () => {
    const path = resolve(process.cwd(), '../shared/vocabularies.json')
    const vocabularies = Object.fromEntries(LANGUAGES.map((language) => [language.id, language.vocabulary]))
    if (UPDATE) return writeJson(path, vocabularies)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(asJson(vocabularies))
  })

  // The built-in examples are data too: the desktop version shows the same ones
  it('examples', () => {
    const path = resolve(process.cwd(), '../shared/examples.json')
    if (UPDATE) return writeJson(path, EXAMPLES)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(asJson(EXAMPLES))
  })
})

describe('shared calls', () => {
  for (const file of readdirSync(FOLDER).filter((name) => name.endsWith('.json'))) {
    const name = file.slice(0, -'.json'.length)
    it(name, () => {
      const fn = SHARED_FUNCTIONS[name]
      expect(fn, `no function for ${file}`).toBeDefined()
      const path = join(FOLDER, file)
      const cases: { args: unknown[]; result: unknown }[] = JSON.parse(readFileSync(path, 'utf8'))
      const results = cases.map((item) => asJson(fn(...item.args)))
      if (UPDATE)
        return writeJson(
          path,
          cases.map((item, index) => ({ args: item.args, result: results[index] })),
        )
      cases.forEach((item, index) => expect(results[index], `${name} #${index}`).toEqual(item.result))
    })
  }
})
