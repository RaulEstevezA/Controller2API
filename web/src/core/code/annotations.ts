/**
 * Reading of annotations, decorators and attributes: written with `@` (Java, TypeScript, Python) or between
 * brackets (C#, PHP), shared by the code readers. Arguments are kept as written: what they mean is decided later.
 */
import type { Annotation } from './declarations.ts'
import type { Cursor } from './lexer.ts'

/**
 * Reads `@Name`, `@pkg.Name` or `@Name(args)` at the cursor.
 *
 * @param cursor Positioned on `@`.
 * @param source The whole text, to keep the arguments as written.
 * @returns The annotation, or `null` (and the cursor unmoved) when `@` is not followed by a name.
 */
export function readAtAnnotation(cursor: Cursor, source: string): Annotation | null {
  if (!cursor.is('@') || !cursor.isIdent(1)) return null
  cursor.next()
  let name = cursor.next().value
  while (cursor.is('.') && cursor.isIdent(1)) {
    cursor.next()
    name += `.${cursor.next().value}`
  }
  if (!cursor.is('(')) return { name }
  const start = cursor.index
  cursor.skipGroup()
  const text = cursor.textBetween(source, start, cursor.index)
  return { name, args: text.slice(1, -1).trim() }
}

/**
 * Reads a bracketed attribute list: C# `[Required, MaxLength(40)]`, PHP `#[ORM\Column(length: 40)]`.
 *
 * @param cursor Positioned on `[` or `#[`; left after the closing `]`.
 * @param source The whole text, to keep the arguments as written.
 * @returns One annotation per comma-separated entry.
 */
export function readBracketAttributes(cursor: Cursor, source: string): Annotation[] {
  const start = cursor.index
  cursor.skipGroup()
  const end = cursor.index
  const annotations: Annotation[] = []
  // Inner tokens, without the brackets
  let index = start + 1
  while (index < end - 1) {
    const token = cursor.tokens[index]
    if (token.kind !== 'ident') {
      index++
      continue
    }
    let name = token.value
    index++
    while (index < end - 1 && ['.', '::', '\\'].includes(cursor.tokens[index].value) && cursor.tokens[index + 1]?.kind === 'ident') {
      name += `${cursor.tokens[index].value}${cursor.tokens[index + 1].value}`
      index += 2
    }
    // C# attribute targets: [property: JsonPropertyName("x")]
    if (cursor.tokens[index]?.value === ':' && ['property', 'field', 'param', 'return', 'method', 'type'].includes(name)) {
      index++
      continue
    }
    const annotation: Annotation = { name }
    if (cursor.tokens[index]?.value === '(') {
      let depth = 0
      const from = index
      for (; index < end; index++) {
        const value = cursor.tokens[index].value
        if (cursor.tokens[index].kind === 'string') continue
        if (value === '(' || value === '[' || value === '{') depth++
        else if (value === ')' || value === ']' || value === '}') {
          depth--
          if (depth === 0) break
        }
      }
      annotation.args = source.slice(cursor.tokens[from].end, cursor.tokens[index].start).trim()
      index++
    }
    annotations.push(annotation)
    // Skip to the next entry
    while (index < end - 1 && cursor.tokens[index].value !== ',') index++
    index++
  }
  return annotations
}
