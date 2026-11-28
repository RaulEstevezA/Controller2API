/**
 * What a code reader finds in a source file, in the same shape for every language: the types it declares,
 * with their fields and the signatures of their methods.
 *
 * Readers only find declarations; nothing here says what a type is for. Deciding which types are services
 * or repositories, and what each method does, is the job of the later stages (`core/surface/`).
 */

/** A type as written in code, reduced to its name and generic arguments: `Optional<List<Order>>`. */
export interface TypeRef {
  /** The name as written, qualified or not (`List`, `java.util.List`); `[]` for an array */
  name: string
  /** Generic arguments, or the item type of an array */
  args: TypeRef[]
  /** Marked nullable by the syntax itself (`String?`, `?string`) */
  nullable?: boolean
}

/** An annotation, decorator or attribute: `@Service`, `@Size(max = 120)`, `[Required]`. */
export interface Annotation {
  /** Name without the leading marker (`Service`, `jakarta.validation.constraints.NotNull`) */
  name: string
  /** The text between the parentheses, as written, when there are any */
  args?: string
}

/** Where a declaration is in its file, to show it and to explain the proposals built on it. */
export interface SourceSpan {
  /** 1-based line of the first token of the declaration */
  line: number
  /** 1-based column of that token */
  column: number
}

/** A field, property or record component of a type. */
export interface FieldDecl {
  name: string
  type: TypeRef | null
  /** The type exactly as written, for display */
  typeText: string
  annotations: Annotation[]
  /** Belongs to the type, not to its values (`static`) */
  static: boolean
  /** Can be read and set from any other code (`public`); unset when the reader does not tell */
  public?: boolean
  /** May have no value at all (`note?: string`), apart from being nullable */
  optional?: boolean
  /** Cannot be set once the object is built (a C# property with only `get`, a `readonly` field) */
  readonly?: boolean
  source: SourceSpan
}

/** A parameter of a method or constructor. */
export interface ParameterDecl {
  name: string
  type: TypeRef | null
  typeText: string
  annotations: Annotation[]
  /** Takes any number of values (`String... tags`) */
  variadic: boolean
  /** The default value as written (`50` in `limit: int = 50`), when the language has them and it has one */
  default?: string
  /** May be left out without a default (`limit?: number`) */
  optional?: boolean
}

/** The signature of a method or constructor. Bodies are never read. */
export interface MethodDecl {
  name: string
  /** A constructor has no return type */
  constructor: boolean
  parameters: ParameterDecl[]
  /** `null` for a constructor; `void` is kept as written */
  returns: TypeRef | null
  returnsText: string
  /** Exceptions the signature declares (`throws NotFoundException`) */
  throws: TypeRef[]
  /** Generic parameters of the method itself (`<T>`) */
  typeParameters: string[]
  annotations: Annotation[]
  static: boolean
  /** Not visible outside its type (`private`) */
  private: boolean
  /** Returns a promise or a future that is awaited (`async`) */
  async: boolean
  source: SourceSpan
}

/** The kinds of type a reader distinguishes. */
export type TypeKind = 'class' | 'interface' | 'record' | 'enum'

/** A class, interface, record or enum. */
export interface TypeDecl {
  name: string
  kind: TypeKind
  abstract: boolean
  /** Cannot be extended (`final`): a mocking library cannot stand in for it */
  final?: boolean
  /** Generic parameters of the type (`<T, ID>`) */
  typeParameters: string[]
  /** Supertypes, extended or implemented, with their generic arguments */
  supertypes: TypeRef[]
  annotations: Annotation[]
  fields: FieldDecl[]
  methods: MethodDecl[]
  /** Constants of an enum, in order */
  enumValues: string[]
  /** Name of the type it is declared in, for nested types */
  outer?: string
  /** Documentation comment right before the declaration */
  doc?: string
  source: SourceSpan
}

/** Everything read from one file. */
export interface CodeFile {
  /** Package, namespace or module the file declares (`app.services`); '' when it declares none */
  module: string
  /** Imported names, as written (`java.util.Optional`, `org.springframework.data.jpa.repository.*`) */
  imports: string[]
  /** Functions declared outside any type (`export function toUser(…)`, a module-level `def`): where Mapper writes its conversions */
  functions?: MethodDecl[]
  /** The module each imported name comes from, where the language imports names from modules (`{ Page }` from `'../paging.js'`) */
  importedNames?: Record<string, string>
  types: TypeDecl[]
}
