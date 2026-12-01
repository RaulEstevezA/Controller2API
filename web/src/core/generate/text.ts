/**
 * Writing the lines of a generated file: nested lists are flattened and `false`, `null` and `undefined` are left
 * out, so a writer can say `condition && 'line'`. Every file ends with one newline.
 */

export type Line = string | false | null | undefined | Line[]

/** The lines, flattened, without the ones left out. */
export function lines(...items: Line[]): string[] {
  const result: string[] = []
  const add = (item: Line) => {
    if (Array.isArray(item)) item.forEach(add)
    else if (typeof item === 'string') result.push(item)
  }
  items.forEach(add)
  return result
}

/** A file's text: its lines joined, with one final newline. */
export const fileText = (items: Line[]) => `${lines(...items).join('\n')}\n`

/** A JSON value written as a string literal of C-like languages (Java, C#, TypeScript): `"{\"a\":1}"`. */
export const quoted = (text: string) => JSON.stringify(text)

/** The sample of a value of each kind, to call an endpoint in the generated tests. */
export function sampleOf(kind: string | null): string | number | boolean | unknown[] | Record<string, unknown> {
  switch (kind) {
    case 'integer':
      return 1
    case 'number':
    case 'decimal':
      return 1.5
    case 'boolean':
      return true
    case 'date':
      return '2026-01-31'
    case 'datetime':
      return '2026-01-31T10:00:00Z'
    case 'uuid':
      return '00000000-0000-0000-0000-000000000001'
    case 'array':
      return []
    case 'object':
      return {}
    default:
      return 'sample'
  }
}
