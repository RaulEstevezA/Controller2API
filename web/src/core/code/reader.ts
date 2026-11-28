/**
 * Contract of a code reader: one per language, each in its own module (`core/importers/code/`), so a new
 * language is a new reader and nothing else changes.
 */
import type { CodeFile } from './declarations.ts'

/** Why a text could not be read. */
export type ReadErrorCode = 'empty' | 'unterminatedString' | 'unterminatedComment' | 'noTypes'

/** A failed reading, with the place of the problem when there is one. */
export interface ReadError {
  code: ReadErrorCode
  /** 1-based line and column of the problem */
  line?: number
  column?: number
}

/** The result of reading a text: the declarations found, or why there are none. */
export type ReadResult = { ok: true; file: CodeFile } | { ok: false; error: ReadError }

/** Reads the declarations of one language. Never runs the code it reads. */
export interface CodeReader {
  /** Stable identifier: `java`, `typescript`… */
  id: string
  /** Name shown to the user */
  label: string
  /** File extensions the reader opens, with the dot */
  extensions: readonly string[]
  /**
   * How sure the reader is that a text is written in its language, from 0 (not at all) to 1.
   * Used to choose a reader when the user pastes code without saying the language.
   */
  detect(text: string): number
  /** Reads the declarations of a text. */
  read(text: string): ReadResult
}

/**
 * The 1-based line and column of a character of a text, to place an error.
 *
 * @param text The whole text read.
 * @param index Index of the character.
 */
export function positionAt(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, index)
  const line = before.split('\n').length
  return { line, column: index - before.lastIndexOf('\n') }
}
