/**
 * What a type holds, the same in every language, as CRUD2Controller writes it in its contract (`kind`): to describe
 * a field in OpenAPI and to check it in the HTTP layer. Also the kind of a domain error by the name of its type.
 */
import type { DomainErrorKind } from '../analysis/operations.ts'
import { words } from '../analysis/words.ts'
import type { FieldDecl, TypeRef } from '../code/declarations.ts'
import type { FieldKind } from '../importers/contract/controllerContract.ts'

export type { FieldKind }

const KIND_NAMES: [FieldKind, string[]][] = [
  ['string', ['string', 'str', 'String', 'char', 'Character', 'CharSequence', 'text']],
  [
    'integer',
    [
      'int',
      'Integer',
      'long',
      'Long',
      'short',
      'Short',
      'byte',
      'Byte',
      'BigInteger',
      'Int32',
      'Int64',
      'Int16',
      'uint',
      'ulong',
      'bigint',
    ],
  ],
  ['number', ['float', 'Float', 'double', 'Double', 'number', 'Single']],
  ['decimal', ['BigDecimal', 'decimal', 'Decimal']],
  ['boolean', ['bool', 'boolean', 'Boolean']],
  ['date', ['LocalDate', 'date', 'DateOnly']],
  [
    'datetime',
    [
      'LocalDateTime',
      'Instant',
      'OffsetDateTime',
      'ZonedDateTime',
      'Date',
      'datetime',
      'DateTime',
      'DateTimeOffset',
      'DateTimeImmutable',
      'DateTimeInterface',
      'Carbon',
      'CarbonImmutable',
    ],
  ],
  ['uuid', ['UUID', 'Guid', 'uuid', 'Uuid', 'UuidInterface']],
  [
    'array',
    [
      '[]',
      'List',
      'list',
      'ArrayList',
      'Set',
      'set',
      'HashSet',
      'Collection',
      'Iterable',
      'IEnumerable',
      'ICollection',
      'IList',
      'IReadOnlyList',
      'Array',
      'ReadonlyArray',
      'Sequence',
      'tuple',
      'array',
    ],
  ],
]

const KIND_OF_NAME = new Map(KIND_NAMES.flatMap(([kind, names]) => names.map((name) => [name, kind] as const)))

/**
 * Wrappers that only say a value may be missing: the kind is the one of what they hold. `Patch` is DB2CRUD's field
 * of an update, which may be left out (decision 33).
 */
const WRAPPERS = new Set(['Optional', 'Nullable', 'Maybe', 'Patch'])

const simple = (name: string) => name.split(/[.\\]/).pop()!

/** Whether a type only wraps a value that may be missing (`Optional<String>`, `Patch<String>`). */
export const isWrapper = (type: TypeRef | null) => type !== null && WRAPPERS.has(simple(type.name))

/** The kind of a type as written, or `null` when it is not known (`object` for a type of the input). */
export function fieldKind(type: TypeRef | null, classes: ReadonlySet<string>): FieldKind | null {
  if (!type) return null
  const name = simple(type.name)
  if (WRAPPERS.has(name) && type.args.length === 1) return fieldKind(type.args[0], classes)
  // PHP writes `Patch` without what it holds (only its docblock says it): any value
  if (name === 'Patch' && type.args.length === 0) return null
  // `Annotated[str, Field(max_length=80)]` is a str with rules
  if (name === 'Annotated' && type.args.length >= 1) return fieldKind(type.args[0], classes)
  if (name === '|') {
    const real = type.args.filter((arg) => !['None', 'null', 'undefined'].includes(arg.name))
    return real.length === 1 ? fieldKind(real[0], classes) : null
  }
  const kind = KIND_OF_NAME.get(name)
  if (kind) return kind
  if (classes.has(name)) return 'object'
  return null
}

/** Whether a field may be left out or be null, as its declaration says. */
export function optionalField(field: FieldDecl): boolean {
  if (field.optional) return true
  if (field.type?.nullable) return true
  const name = field.type ? simple(field.type.name) : ''
  if (name === '|' && field.type!.args.some((arg) => ['None', 'null', 'undefined'].includes(arg.name))) return true
  return WRAPPERS.has(name) || /(\?$|\|\s*(None|null|undefined)\b|^Optional\[)/.test(field.typeText)
}

/** Words in the name of an error type that say its kind (`ProductNotFoundException`, `DuplicateEmailError`). */
const ERROR_WORDS: [DomainErrorKind, RegExp][] = [
  ['notFound', /not ?found|missing|no such/],
  ['conflict', /conflict|duplicate|already exists|exists/],
  ['validation', /validation|invalid|illegal argument/],
]

/** The kind of a declared error type, by its name; `null` when the name does not say it. */
export function errorKindOf(name: string): DomainErrorKind | null {
  const said = words(simple(name)).join(' ')
  return ERROR_WORDS.find(([, pattern]) => pattern.test(said))?.[0] ?? null
}
