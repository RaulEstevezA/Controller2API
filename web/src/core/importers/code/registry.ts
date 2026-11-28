/**
 * Registry of the languages Controller2API reads (Registry pattern): each one pairs its code reader with
 * its vocabulary. To add a language, write its reader and vocabulary and add one entry to `LANGUAGES`.
 */
import type { CodeFile } from '../../code/declarations.ts'
import type { CodeReader, ReadError } from '../../code/reader.ts'
import { buildSurface, type Vocabulary } from '../../surface/build.ts'
import type { ControllerSurface, LanguageId } from '../../surface/types.ts'
import { CSHARP_VOCABULARY } from '../../surface/vocabularies/csharp.ts'
import { JAVA_VOCABULARY } from '../../surface/vocabularies/java.ts'
import { PHP_VOCABULARY } from '../../surface/vocabularies/php.ts'
import { PYTHON_VOCABULARY } from '../../surface/vocabularies/python.ts'
import { TYPESCRIPT_VOCABULARY } from '../../surface/vocabularies/typescript.ts'
import { csharpReader } from './csharp.ts'
import { javaReader } from './java.ts'
import { phpReader } from './php.ts'
import { pythonReader } from './python.ts'
import { typescriptReader } from './typescript.ts'

/** A language: how its code is read and what its frameworks say about components. */
export interface Language {
  id: LanguageId
  reader: CodeReader
  vocabulary: Vocabulary
}

/** Every language, in the order they are offered. */
export const LANGUAGES: readonly Language[] = [
  { id: 'python', reader: pythonReader, vocabulary: PYTHON_VOCABULARY },
  { id: 'typescript', reader: typescriptReader, vocabulary: TYPESCRIPT_VOCABULARY },
  { id: 'java', reader: javaReader, vocabulary: JAVA_VOCABULARY },
  { id: 'csharp', reader: csharpReader, vocabulary: CSHARP_VOCABULARY },
  { id: 'php', reader: phpReader, vocabulary: PHP_VOCABULARY },
]

/** Below this, no reader is sure enough of a text to choose its language for the user. */
const DETECTION_THRESHOLD = 0.5

/**
 * The language a text is most likely written in.
 *
 * @returns The language, or `null` when no reader recognizes the text well enough.
 */
export function detectLanguage(text: string): Language | null {
  let best: { language: Language; score: number } | null = null
  for (const language of LANGUAGES) {
    const score = language.reader.detect(text)
    if (score >= DETECTION_THRESHOLD && (!best || score > best.score)) best = { language, score }
  }
  return best?.language ?? null
}

/** A source text to read, with the name of its file when there is one. */
export interface SourceText {
  name?: string
  text: string
}

/** The surface read from some texts, or why one of them could not be read. */
export type SurfaceResult =
  { ok: true; surface: ControllerSurface } | { ok: false; error: ReadError | { code: 'unknownLanguage' }; source?: string }

/**
 * Reads the controller surface of some source texts written in one language.
 *
 * @param sources The texts, all in the same language. Texts without declarations are allowed among
 *   others (an empty `__init__.py`); the whole fails only if no text declares any type.
 * @param languageId The language, when the user chose it; otherwise it is detected from the texts.
 */
export function readSurface(sources: SourceText[], languageId?: LanguageId): SurfaceResult {
  const language = languageId
    ? LANGUAGES.find((item) => item.id === languageId)!
    : detectLanguage(sources.map((source) => source.text).join('\n'))
  if (!language) return { ok: false, error: { code: 'unknownLanguage' } }
  const files: (CodeFile & { name?: string })[] = []
  let lastEmpty: { error: ReadError; source?: string } | null = null
  for (const source of sources) {
    const result = language.reader.read(source.text)
    if (result.ok) files.push(source.name ? { ...result.file, name: source.name } : result.file)
    else if (result.error.code === 'empty' || result.error.code === 'noTypes') lastEmpty = { error: result.error, source: source.name }
    else return { ok: false, error: result.error, source: source.name }
  }
  if (files.length === 0) return { ok: false, error: lastEmpty?.error ?? { code: 'empty' }, source: lastEmpty?.source }
  return { ok: true, surface: buildSurface(files, language.vocabulary) }
}
