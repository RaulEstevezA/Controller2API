/**
 * Reader of TypeScript source: the imports, and every class, interface, object type alias and enum with its
 * decorators, supertypes, fields and method signatures. Method bodies are skipped, never read.
 *
 * Besides methods, it reads as operations what TypeScript code often writes instead: properties whose value
 * is an arrow function (`findAll = async () => …`) and properties typed as functions in an interface
 * (`findAll: () => Promise<User[]>`). Constructor parameter properties (`private readonly repo: Repo`) are
 * fields too, as they are how NestJS and Angular inject dependencies.
 *
 * One of the code readers (`CodeReader`); it only finds declarations; what they are for is decided later.
 */
import { readAtAnnotation } from '../../code/annotations.ts'
import type { Annotation, CodeFile, FieldDecl, MethodDecl, ParameterDecl, TypeDecl, TypeRef } from '../../code/declarations.ts'
import { C_LIKE, Cursor, LexError, tokenize, type LexerConfig, type Token } from '../../code/lexer.ts'
import { positionAt, type CodeReader, type ReadResult } from '../../code/reader.ts'
import { readType, type TypeSyntax } from '../../code/typeSyntax.ts'

const LEXER: LexerConfig = {
  ...C_LIKE,
  strings: [{ open: '`', close: '`', escapes: true, multiline: true }, ...C_LIKE.strings],
  identifierChars: '$',
  regexLiterals: true,
}

/** Modifiers of a declaration or member; `async` is kept apart because it changes the operation. */
const MODIFIERS = new Set([
  'export',
  'default',
  'declare',
  'abstract',
  'public',
  'private',
  'protected',
  'static',
  'readonly',
  'override',
  'accessor',
  'async',
  'const',
])

/** Parameter modifiers that also declare a field of the class. */
const PARAMETER_PROPERTY = new Set(['public', 'private', 'protected', 'readonly', 'override'])

/** Tokens after which an expression goes on in the next line (`x =\n  value`, `a &&\n  b`). */
const CONTINUES = new Set(['=', '=>', '(', '[', ',', '?', ':', '&&', '||', '??', '+', '-', '*', '/', '.', '?.', '|', '&', '<', '{'])

/** Tokens that can start a new member or declaration on their own line. */
const starts = (token: Token) => token.kind === 'ident' || token.value === '@' || token.value === '#' || token.value === '['

/**
 * Skips the rest of a member or statement: up to `;` or `,`, or the `}` or `)` that closes it, or the start of
 * the next line when the code leaves out the semicolons, as TypeScript allows.
 */
function skipToEnd(cursor: Cursor): void {
  let depth = 0
  while (!cursor.done) {
    const token = cursor.peek()!
    if (depth === 0 && cursor.index > 0 && token.lineStart && starts(token) && !CONTINUES.has(cursor.tokens[cursor.index - 1].value)) return
    if (token.kind === 'punct') {
      if (depth === 0 && (token.value === ';' || token.value === ',')) return
      if (token.value === '(' || token.value === '[' || token.value === '{') depth++
      else if (token.value === ')' || token.value === ']' || token.value === '}') {
        if (depth === 0) return
        depth--
      }
    }
    cursor.index++
  }
}

interface Prefix {
  annotations: Annotation[]
  modifiers: Set<string>
  doc?: string
  start: Token
}

class Reader {
  readonly file: CodeFile = { module: '', imports: [], types: [] }
  private readonly cursor: Cursor
  private readonly source: string
  private readonly syntax: TypeSyntax

  constructor(source: string, tokens: Token[]) {
    this.source = source
    this.cursor = new Cursor(tokens)
    this.syntax = {
      generics: '<>',
      arraySuffix: true,
      unions: true,
      intersections: true,
      // Object literal types and `readonly` arrays: the first has no name, the second is still its array
      custom: (cursor) => {
        if (cursor.is('{')) {
          cursor.skipGroup()
          return { name: 'object', args: [] }
        }
        if (cursor.is('readonly') || cursor.is('keyof') || cursor.is('typeof') || cursor.is('unique')) cursor.next()
        return null
      },
    }
  }

  run(): void {
    const { cursor } = this
    while (!cursor.done) {
      if (cursor.is('import')) this.importDeclaration()
      else if (cursor.is('{') || cursor.is('(') || cursor.is('[')) cursor.skipGroup()
      else if (!this.declaration(this.prefix())) cursor.next()
    }
  }

  /** `import { A } from './a'` keeps the module it comes from. */
  private importDeclaration(): void {
    const { cursor } = this
    cursor.next()
    const names: string[] = []
    while (!cursor.done && !cursor.is(';') && cursor.peek()?.kind !== 'string') {
      if (cursor.eat('{')) {
        // `{ A, type B, C as D }`: the names this file uses are B, A and D
        while (!cursor.done && !cursor.is('}')) {
          cursor.eat('type')
          const name = cursor.isIdent() ? cursor.next().value : null
          const alias = cursor.eat('as') && cursor.isIdent() ? cursor.next().value : null
          if (name) names.push(alias ?? name)
          if (!cursor.eat(',')) break
        }
        cursor.eat('}')
      } else if (cursor.is('type') && cursor.isIdent(1)) cursor.next()
      else if (cursor.isIdent() && cursor.value() !== 'from' && cursor.value() !== 'as') names.push(cursor.next().value)
      else cursor.next()
    }
    if (cursor.peek()?.kind === 'string') {
      const module = cursor.next().value
      this.file.imports.push(module)
      const imported = (this.file.importedNames ??= {})
      for (const name of names) imported[name] = module
    }
    cursor.eat(';')
  }

  private prefix(): Prefix {
    const { cursor } = this
    const start = cursor.peek() ?? cursor.next()
    const prefix: Prefix = { annotations: [], modifiers: new Set(), doc: start.doc, start }
    for (;;) {
      if (cursor.is('@')) {
        const annotation = readAtAnnotation(cursor, this.source)
        if (annotation) prefix.annotations.push(annotation)
        else cursor.next()
        // A modifier is a keyword only when a name or another keyword follows it (`readonly: boolean` is a field)
      } else if (
        MODIFIERS.has(cursor.value()) &&
        cursor.peek()?.kind === 'ident' &&
        (cursor.isIdent(1) || cursor.is('#', 1) || cursor.is('[', 1) || cursor.is('{', 1) || cursor.is('*', 1))
      )
        prefix.modifiers.add(cursor.next().value)
      else return prefix
    }
  }

  private newType(name: string, kind: TypeDecl['kind'], prefix: Prefix): TypeDecl {
    const type: TypeDecl = {
      name,
      kind,
      abstract: prefix.modifiers.has('abstract'),
      typeParameters: [],
      supertypes: [],
      annotations: prefix.annotations,
      fields: [],
      methods: [],
      enumValues: [],
      source: { line: prefix.start.line, column: prefix.start.column },
    }
    if (prefix.doc) type.doc = prefix.doc
    return type
  }

  private declaration(prefix: Prefix): boolean {
    const { cursor } = this
    const keyword = cursor.value()
    if ((keyword === 'class' || keyword === 'interface' || keyword === 'enum') && cursor.isIdent(1)) {
      cursor.next()
      const type = this.newType(cursor.next().value, keyword, prefix)
      type.typeParameters = this.typeParameters()
      if (keyword === 'enum') this.enumBody(type)
      else {
        this.supertypes(type)
        this.body(type, keyword === 'interface')
      }
      this.file.types.push(type)
      return true
    }
    // `function toUser(source: UserDto): User { … }`: a function of the module
    if (keyword === 'function' && (cursor.isIdent(1) || (cursor.is('*', 1) && cursor.isIdent(2)))) {
      const source = { line: prefix.start.line, column: prefix.start.column }
      cursor.next()
      cursor.eat('*')
      const name = cursor.next().value
      const method = this.signature(name, prefix, source, [], false)
      ;(this.file.functions ??= []).push({ ...method, static: true })
      if (cursor.is('{')) cursor.skipGroup()
      return true
    }
    if (keyword === 'type' && cursor.isIdent(1)) {
      cursor.next()
      this.typeAlias(this.newType(cursor.next().value, 'interface', prefix))
      return true
    }
    if ((keyword === 'namespace' || keyword === 'module') && (cursor.isIdent(1) || cursor.peek(1)?.kind === 'string')) {
      // Declarations of other modules are not the user's code
      cursor.skipUntil(['{'], false)
      cursor.skipGroup()
      return true
    }
    return false
  }

  /** `<T extends Base = Default, ID>` gives `['T', 'ID']`. */
  private typeParameters(): string[] {
    const { cursor } = this
    const names: string[] = []
    if (!cursor.is('<')) return names
    let depth = 0
    let expectName = true
    while (!cursor.done) {
      const token = cursor.next()
      if (token.value === '<') {
        depth++
        expectName = depth === 1
      } else if (token.value === '>') {
        depth--
        if (depth === 0) break
      } else if (depth === 1 && token.value === ',') expectName = true
      else if (depth === 1 && expectName && token.kind === 'ident') {
        names.push(token.value)
        expectName = false
      } else if (token.value === '{' || token.value === '(' || token.value === '[') {
        cursor.index--
        cursor.skipGroup()
      }
    }
    return names
  }

  private supertypes(type: TypeDecl): void {
    const { cursor } = this
    while (!cursor.done && !cursor.is('{')) {
      if (cursor.eat('extends') || cursor.eat('implements')) {
        do {
          const supertype = readType(cursor, { ...this.syntax, unions: false, intersections: false })
          if (supertype) type.supertypes.push(supertype)
        } while (cursor.eat(','))
      } else cursor.next()
    }
  }

  /** `type X = { … }` is a type with fields; a union of strings is an enum; anything else is skipped. */
  private typeAlias(type: TypeDecl): void {
    const { cursor } = this
    type.typeParameters = this.typeParameters()
    if (!cursor.eat('=')) return
    if (cursor.is('{')) {
      this.body(type, true)
      this.file.types.push(type)
    } else {
      const start = cursor.index
      cursor.eat('|')
      const values: string[] = []
      while (cursor.peek()?.kind === 'string') {
        values.push(cursor.next().value)
        if (!cursor.eat('|')) break
      }
      if (values.length > 0 && (cursor.is(';') || cursor.done || cursor.peek()!.lineStart)) {
        type.kind = 'enum'
        type.enumValues = values
        this.file.types.push(type)
      } else {
        cursor.index = start
        skipToEnd(cursor)
      }
    }
    cursor.eat(';')
  }

  private enumBody(type: TypeDecl): void {
    const { cursor } = this
    if (!cursor.eat('{')) return
    while (!cursor.done && !cursor.is('}')) {
      const token = cursor.next()
      if (token.kind === 'ident' || token.kind === 'string') {
        type.enumValues.push(token.value)
        if (cursor.eat('=')) cursor.skipUntil([',', '}'])
      }
      cursor.eat(',')
    }
    cursor.eat('}')
  }

  /** Members of a class, interface or object type. */
  private body(type: TypeDecl, signaturesOnly: boolean): void {
    const { cursor } = this
    if (!cursor.eat('{')) return
    while (!cursor.done && !cursor.is('}')) {
      if (cursor.eat(';') || cursor.eat(',')) continue
      const prefix = this.prefix()
      if (cursor.is('[') || cursor.is('(') || cursor.is('<')) {
        // Index and call signatures say nothing about the operations by name
        if (cursor.is('[')) cursor.skipGroup()
        skipToEnd(cursor)
        continue
      }
      if ((cursor.is('get') || cursor.is('set')) && (cursor.isIdent(1) || cursor.is('#', 1))) {
        // Accessors read or write a value; they are not operations
        cursor.skipUntil(['{', ';'])
        if (cursor.is('{')) cursor.skipGroup()
        continue
      }
      this.member(type, prefix, signaturesOnly)
    }
    cursor.eat('}')
  }

  private member(type: TypeDecl, prefix: Prefix, signaturesOnly: boolean): void {
    const { cursor } = this
    const source = { line: prefix.start.line, column: prefix.start.column }
    const isPrivate = prefix.modifiers.has('private') || cursor.is('#')
    cursor.eat('#')
    const nameToken = cursor.peek()
    if (!nameToken || (nameToken.kind !== 'ident' && nameToken.kind !== 'string')) {
      cursor.next()
      skipToEnd(cursor)
      return
    }
    const name = cursor.next().value
    // `name?: Type` is read as one `?:` token; `name?(…)` and `name!: Type` are not
    const typed = cursor.eat('?:')
    if (!typed) {
      cursor.eat('?')
      cursor.eat('!')
    }
    const typeParameters = this.typeParameters()
    if (cursor.is('(')) {
      const method = this.signature(name, prefix, source, typeParameters, isPrivate)
      if (name === 'constructor') this.parameterProperties(type, method)
      type.methods.push(method)
      if (cursor.is('{')) cursor.skipGroup()
      cursor.eat(';')
      return
    }
    let declared: TypeRef | null = null
    let typeText = ''
    if (typed || cursor.eat(':')) {
      if (this.isFunctionType()) {
        // `findAll: (page: number) => Promise<User[]>` is an operation of an interface
        type.methods.push(this.signature(name, prefix, source, this.typeParameters(), isPrivate, '=>'))
        skipToEnd(cursor)
        return
      }
      const start = cursor.index
      declared = readType(cursor, this.syntax)
      typeText = cursor.textBetween(this.source, start, cursor.index)
    }
    if (!signaturesOnly && cursor.eat('=')) {
      const async = cursor.eat('async')
      const generics = this.typeParameters()
      if (cursor.is('(') && this.isArrowFunction()) {
        // `findAll = async (): Promise<User[]> => …` is an operation of a class
        const method = this.signature(name, prefix, source, generics, isPrivate, '=>')
        method.async ||= async
        type.methods.push(method)
        skipToEnd(cursor)
        cursor.eat(';')
        return
      }
      skipToEnd(cursor)
    }
    type.fields.push({
      name,
      type: declared,
      typeText,
      annotations: prefix.annotations,
      static: prefix.modifiers.has('static'),
      public: !isPrivate && !prefix.modifiers.has('protected'),
      ...(typed ? { optional: true } : {}),
      source,
    })
    cursor.eat(';')
  }

  /** After `name:`, a parenthesized list followed by `=>` is a function type. */
  private isFunctionType(): boolean {
    const { cursor } = this
    const start = cursor.index
    this.typeParameters()
    if (!cursor.is('(')) {
      cursor.index = start
      return false
    }
    cursor.skipGroup()
    const arrow = cursor.is('=>')
    cursor.index = start
    return arrow
  }

  /** After `=`, a parenthesized list, an optional return type and `=>` is an arrow function. */
  private isArrowFunction(): boolean {
    const { cursor } = this
    const start = cursor.index
    cursor.skipGroup()
    if (cursor.eat(':')) readType(cursor, this.syntax)
    const arrow = cursor.is('=>')
    cursor.index = start
    return arrow
  }

  /**
   * A parameter list and its return type, after `:` (methods) or `=>` (function types and arrow functions).
   *
   * @param returnMarker What introduces the return type in a function type; methods and arrow functions use `:`.
   */
  private signature(
    name: string,
    prefix: Prefix,
    source: { line: number; column: number },
    typeParameters: string[],
    isPrivate: boolean,
    returnMarker: ':' | '=>' = ':',
  ): MethodDecl {
    const { cursor } = this
    const typeParametersOfFunction = typeParameters.length > 0 ? typeParameters : this.typeParameters()
    const parameters = this.parameters()
    let returns: TypeRef | null = null
    let returnsText = ''
    // Arrow functions in a class write `(…): Type =>`; function types write `(…) => Type`
    if (cursor.eat(':') || (returnMarker === '=>' && cursor.eat('=>'))) {
      const start = cursor.index
      returns = readType(cursor, this.syntax)
      returnsText = cursor.textBetween(this.source, start, cursor.index)
    }
    const async = prefix.modifiers.has('async') || returns?.name === 'Promise'
    return {
      name,
      constructor: name === 'constructor',
      // The modifiers of a parameter only matter in a constructor, where they declare fields
      parameters: name === 'constructor' ? parameters : parameters.map(({ modifiers: _modifiers, ...parameter }) => parameter),
      returns,
      returnsText,
      throws: [],
      typeParameters: typeParametersOfFunction,
      annotations: prefix.annotations,
      static: prefix.modifiers.has('static'),
      private: isPrivate || prefix.modifiers.has('protected'),
      async,
      source,
    }
  }

  private parameters(): (ParameterDecl & { modifiers: Set<string> })[] {
    const { cursor } = this
    const parameters: (ParameterDecl & { modifiers: Set<string> })[] = []
    if (!cursor.eat('(')) return parameters
    while (!cursor.done && !cursor.is(')')) {
      const { annotations, modifiers } = this.prefix()
      for (const modifier of PARAMETER_PROPERTY)
        if (cursor.is(modifier) && (cursor.isIdent(1) || cursor.is('{', 1))) modifiers.add(cursor.next().value)
      const variadic = cursor.eat('...')
      let name = ''
      if (cursor.is('{') || cursor.is('[')) {
        // A destructured parameter has no name of its own
        cursor.skipGroup()
      } else if (cursor.isIdent()) name = cursor.next().value
      if (name === 'this') {
        cursor.skipUntil([','])
        cursor.eat(',')
        continue
      }
      const typed = cursor.eat('?:')
      const optional = typed || cursor.eat('?')
      let type: TypeRef | null = null
      let typeText = ''
      if (typed || cursor.eat(':')) {
        const start = cursor.index
        type = readType(cursor, this.syntax)
        typeText = cursor.textBetween(this.source, start, cursor.index)
      }
      const parameter: ParameterDecl & { modifiers: Set<string> } = { name, type, typeText, annotations, variadic, modifiers }
      if (optional) parameter.optional = true
      if (cursor.eat('=')) {
        const start = cursor.index
        skipToEnd(cursor)
        parameter.default = cursor.textBetween(this.source, start, cursor.index)
      }
      parameters.push(parameter)
      if (!cursor.eat(',')) break
    }
    cursor.eat(')')
    return parameters
  }

  /** `constructor(private readonly repo: Repo)` also declares the field `repo`. */
  private parameterProperties(type: TypeDecl, constructor: MethodDecl): void {
    for (const parameter of constructor.parameters as (ParameterDecl & { modifiers?: Set<string> })[]) {
      if (parameter.modifiers && parameter.modifiers.size > 0) {
        const field: FieldDecl = {
          name: parameter.name,
          type: parameter.type,
          typeText: parameter.typeText,
          annotations: parameter.annotations,
          static: false,
          source: constructor.source,
        }
        type.fields.push(field)
      }
    }
    constructor.parameters = constructor.parameters.map(
      ({ modifiers: _modifiers, ...parameter }: ParameterDecl & { modifiers?: Set<string> }) => parameter,
    )
  }
}

export const typescriptReader: CodeReader = {
  id: 'typescript',
  label: 'TypeScript',
  extensions: ['.ts', '.mts', '.cts'],
  detect(text) {
    const typed =
      /\)\s*:\s*(Promise<|string\b|number\b|boolean\b|void\b)/.test(text) || /\w\??\s*:\s*(string|number|boolean)\b\s*[;,)=]/.test(text)
    if (/^\s*import\s+.*\s+from\s+['"]/m.test(text) && typed) return 0.95
    if (/\bexport\s+(default\s+)?(abstract\s+)?(class|interface|type|enum)\s+\w+/.test(text)) return typed ? 0.9 : 0.6
    if (/\binterface\s+\w+(\s+extends\s+[\w<>, ]+)?\s*\{/.test(text) && typed) return 0.85
    return 0
  },
  read(text): ReadResult {
    if (text.trim() === '') return { ok: false, error: { code: 'empty' } }
    let tokens: Token[]
    try {
      tokens = tokenize(text, LEXER)
    } catch (error) {
      if (error instanceof LexError) return { ok: false, error: { code: error.code, ...positionAt(text, error.index) } }
      throw error
    }
    const reader = new Reader(text, tokens)
    reader.run()
    if (reader.file.types.length === 0 && !reader.file.functions?.length) return { ok: false, error: { code: 'noTypes' } }
    return { ok: true, file: reader.file }
  },
}
