/**
 * Words of the names written in code, whatever their style: `findByEmail`, `find_by_email`,
 * `FindByEmailAsync` and `FIND_BY_EMAIL` all give `find by email`. Every rule that reads names compares
 * these words, so the five languages are read the same way.
 */

/**
 * Splits a name into lower-case words.
 *
 * @param name An identifier as written: camelCase, PascalCase, snake_case or SCREAMING_CASE, with or
 *   without a leading `$`, `_` or `I` of an interface (`IProductController` gives `product controller`).
 */
export function words(name: string): string[] {
  const bare = name.replace(/^[$_]+/, '').replace(/^I(?=[A-Z][a-z])/, '')
  return bare
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_\-.]+/)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase())
}

/** The words of an operation name without the `Async` suffix of C# and the `a` prefix of Django's async queries. */
export function operationWords(name: string): string[] {
  const list = words(name)
  if (list.length > 1 && list.at(-1) === 'async') list.pop()
  return list
}

/** Joins words back in camelCase, to compare a field name written in any style. */
export const camel = (list: string[]) => list.map((word, index) => (index === 0 ? word : word[0].toUpperCase() + word.slice(1))).join('')

/** A plural word in its singular form, for the endings English names use (`categories`, `addresses`, `items`). */
export function singular(word: string): string {
  if (/ies$/.test(word) && word.length > 4) return `${word.slice(0, -3)}y`
  if (/(ss|sh|ch|x|z)es$/.test(word)) return word.slice(0, -2)
  if (/s$/.test(word) && !/(ss|us|is)$/.test(word)) return word.slice(0, -1)
  return word
}

/** Words whose plural is the same word. */
const SAME_PLURAL = new Set([
  'data',
  'metadata',
  'news',
  'series',
  'species',
  'info',
  'information',
  'media',
  'equipment',
  'feedback',
  'status',
])

/** A singular lower-case word in its plural form, to name the collections of an API (`category` → `categories`). */
export function plural(word: string): string {
  if (SAME_PLURAL.has(word)) return word
  if (word === 'person') return 'people'
  if (word === 'child') return 'children'
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`
  return `${word}s`
}

/** Joins words in kebab-case, as the segments of a path are written (`order lines` → `order-lines`). */
export const kebab = (list: string[]) => list.join('-')

/** Joins words in PascalCase (`order line` → `OrderLine`). */
export const pascal = (list: string[]) => list.map((word) => word[0].toUpperCase() + word.slice(1)).join('')
