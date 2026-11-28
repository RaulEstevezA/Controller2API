/**
 * Tests of the tokenizer and of the reading of type expressions shared by the code readers.
 */
import { describe, expect, it } from 'vitest'
import { C_LIKE, Cursor, LexError, tokenize } from './lexer.ts'
import { readType } from './typeSyntax.ts'

describe('tokenize', () => {
  it('splits code into tokens and keeps the documentation comment of the next one', () => {
    const tokens = tokenize('/** Finds one. */\nOptional<User> findById(Long id); // trailing', C_LIKE)
    expect(tokens.map((token) => token.value)).toEqual(['Optional', '<', 'User', '>', 'findById', '(', 'Long', 'id', ')', ';'])
    expect(tokens[0].doc).toBe('Finds one.')
    expect(tokens[4]).toMatchObject({ line: 2, column: 16 })
  })

  it('reads strings without their quotes and refuses one left open', () => {
    expect(tokenize('"a\\"b"', C_LIKE)[0]).toMatchObject({ kind: 'string', value: 'a"b' })
    expect(() => tokenize('"open', C_LIKE)).toThrow(LexError)
  })
})

describe('readType', () => {
  const read = (text: string) => readType(new Cursor(tokenize(text, C_LIKE)), { generics: '<>', arraySuffix: true })

  it('reads generic arguments, nested and qualified', () => {
    expect(read('java.util.Map<String, List<Order>>')).toEqual({
      name: 'java.util.Map',
      args: [
        { name: 'String', args: [] },
        { name: 'List', args: [{ name: 'Order', args: [] }] },
      ],
    })
  })

  it('reads arrays as a type of their own', () => {
    expect(read('byte[]')).toEqual({ name: '[]', args: [{ name: 'byte', args: [] }] })
  })
  it('reads a regular expression where a value starts, so its slashes and quotes are not a comment or a string', () => {
    const config = { ...C_LIKE, regexLiterals: true }
    const tokens = tokenize("const file = url.replace(/^\\/\\//, '') // the rest\nconst half = total / 2 / 1", config)
    expect(tokens.filter((token) => token.kind === 'regex').map((token) => token.value)).toEqual(['/^\\/\\//'])
    // A division is not a regular expression
    expect(tokens.filter((token) => token.value === '/').length).toBe(2)
    expect(tokens.some((token) => token.kind === 'string' && token.value === '')).toBe(true)
  })
})
