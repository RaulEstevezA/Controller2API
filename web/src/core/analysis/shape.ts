/**
 * The shape of what an operation returns, the same way in the five languages: one value, maybe one, many,
 * a page of them, or nothing. Promises and tasks are awaited first: `Task<List<Product>>` is many products.
 */
import type { TypeRef } from '../code/declarations.ts'

/** What a caller gets back. */
export type ResultShape = 'one' | 'optional' | 'many' | 'page' | 'none'

/** A shape and the type of each value in it (`Product` in `Page<Product>`), when the code says it. */
export interface Result {
  shape: ResultShape
  item: TypeRef | null
}

const simple = (name: string) => name.split(/[.\\]/).pop()!

/** Wrappers a caller awaits; their last argument is the value (`Coroutine[Any, Any, T]`). */
const AWAITED = new Set(['Promise', 'Task', 'ValueTask', 'Awaitable', 'Coroutine', 'CompletableFuture', 'Future', 'Mono'])

/** Wrappers of a value that may be missing. */
const OPTIONAL = new Set(['Optional', 'Maybe', 'Option'])

/** Collections, in every language. */
const MANY = new Set([
  '[]',
  'List',
  'ArrayList',
  'Collection',
  'Set',
  'Iterable',
  'Stream',
  'Flux',
  'IEnumerable',
  'IAsyncEnumerable',
  'IList',
  'IReadOnlyList',
  'ICollection',
  'IReadOnlyCollection',
  'ISet',
  'Array',
  'ReadonlyArray',
  'list',
  'set',
  'frozenset',
  'Sequence',
  'Iterator',
  'Generator',
  'AsyncIterator',
  'QuerySet',
  'array',
  'iterable',
])

/** Pages of a list, as each ecosystem names them. */
const PAGES = new Set([
  'Page',
  'Slice',
  'CursorPage',
  'Paginator',
  'LengthAwarePaginator',
  'CursorPaginator',
  'PagedResult',
  'PagedList',
  'PaginatedList',
  'IPagedList',
  'Paginated',
])

/** Types that mean no value. */
const NOTHING = new Set(['void', 'None', 'never', 'null', 'undefined', 'Unit', 'NoReturn'])

const isNothing = (type: TypeRef) => NOTHING.has(type.name)

/**
 * The shape of a return type.
 *
 * @param type The type as read; `null` when the code does not say (Python without hints, JavaScript).
 * @returns `one` with no item when the type is not known: nothing is guessed from a missing type.
 */
export function resultShape(type: TypeRef | null, awaited = false): Result {
  if (!type) return { shape: 'one', item: null }
  const name = simple(type.name)
  // A bare `Task` is C#'s awaited nothing; inside a promise it can only be a type of the CRUD (`Promise<Task>`)
  if (AWAITED.has(name) && !(awaited && type.args.length === 0))
    return type.args.length === 0 ? { shape: 'none', item: null } : resultShape(type.args.at(-1)!, true)
  if (isNothing(type)) return { shape: 'none', item: null }
  if (type.name === '|') {
    const values = type.args.filter((option) => !isNothing(option))
    if (values.length === 1 && values.length < type.args.length) return optional(resultShape(values[0], awaited))
    return { shape: 'one', item: type }
  }
  if (OPTIONAL.has(name)) return optional(resultShape(type.args[0] ?? null, awaited))
  if (PAGES.has(name)) return { shape: 'page', item: type.args[0] ?? null }
  // `dict` and `Map` are one value; `array<int, Product>` in PHP docblocks gives the item last
  if (MANY.has(name)) return { shape: 'many', item: type.args.at(-1) ?? null }
  if (type.nullable) return { shape: 'optional', item: { ...type, nullable: false } }
  return { shape: 'one', item: type }
}

/** A single value that may be missing; a missing list is still a list. */
function optional(result: Result): Result {
  return result.shape === 'one' ? { shape: 'optional', item: result.item } : result
}
