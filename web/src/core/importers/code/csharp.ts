/**
 * Reader of C# source: the namespace, the usings, and every class, interface, record, struct and enum with
 * its attributes, base types, properties, fields and method signatures. Bodies are skipped, never read.
 *
 * One of the code readers (`CodeReader`); it only finds declarations; what they are for is decided later.
 */
import { readBracketAttributes } from '../../code/annotations.ts'
import type { Annotation, CodeFile, FieldDecl, MethodDecl, ParameterDecl, TypeDecl, TypeKind, TypeRef } from '../../code/declarations.ts'
import { C_LIKE, Cursor, LexError, tokenize, type LexerConfig, type Token } from '../../code/lexer.ts'
import { positionAt, type CodeReader, type ReadResult } from '../../code/reader.ts'
import { readType, type TypeSyntax } from '../../code/typeSyntax.ts'

const LEXER: LexerConfig = {
  ...C_LIKE,
  // Raw string literals (C# 11), verbatim and interpolated strings
  strings: [{ open: '"""', close: '"""', escapes: false, multiline: true }, ...C_LIKE.strings],
  stringPrefixes: /^(\$@|@\$|\$+|@)/,
}

const SYNTAX: TypeSyntax = { generics: '<>', arraySuffix: true, nullableSuffix: true }

const MODIFIERS = new Set([
  'public',
  'private',
  'protected',
  'internal',
  'file',
  'static',
  'readonly',
  'sealed',
  'abstract',
  'virtual',
  'override',
  'async',
  'partial',
  'new',
  'unsafe',
  'extern',
  'volatile',
  'const',
  'required',
])

/** Parameter modifiers; `params` makes it take any number of values. */
const PARAMETER_MODIFIERS = new Set(['this', 'ref', 'out', 'in', 'params', 'scoped', 'readonly'])

/** Return types a caller awaits. */
const AWAITED = /^(System\.Threading\.Tasks\.)?(Task|ValueTask|IAsyncEnumerable)$/

const TYPE_KEYWORDS: Record<string, TypeKind> = { class: 'class', struct: 'class', interface: 'interface', enum: 'enum', record: 'record' }

interface Prefix {
  annotations: Annotation[]
  modifiers: Set<string>
  doc?: string
  start: Token
}

class CSharpReader {
  readonly file: CodeFile = { module: '', imports: [], types: [] }
  readonly cursor: Cursor
  readonly source: string
  private readonly enclosing: string[] = []

  constructor(source: string, tokens: Token[]) {
    this.source = source
    this.cursor = new Cursor(tokens)
  }

  run(): void {
    const { cursor } = this
    while (!cursor.done) {
      if (cursor.is('using') && !cursor.is('(', 1)) this.using()
      else if (cursor.is('global') && cursor.is('using', 1)) cursor.next()
      else if (cursor.is('namespace')) {
        cursor.next()
        this.file.module = this.qualifiedName()
        // File-scoped (`namespace A;`) or block: either way its types are read as top-level ones
        if (!cursor.eat(';')) cursor.eat('{')
      } else if (!this.declaration(this.prefix())) cursor.next()
    }
  }

  /** `using A.B;`, `using static A.B;` and `using Alias = A.B;` keep the namespace or type used. */
  private using(): void {
    const { cursor } = this
    cursor.next()
    cursor.eat('static')
    if (cursor.isIdent() && cursor.is('=', 1)) {
      cursor.next()
      cursor.next()
    }
    const name = this.qualifiedName()
    if (name !== '') this.file.imports.push(name)
    cursor.skipUntil([';'])
    cursor.eat(';')
  }

  qualifiedName(): string {
    const { cursor } = this
    let name = cursor.isIdent() ? cursor.next().value : ''
    while (cursor.is('.') && cursor.isIdent(1)) {
      cursor.next()
      name += `.${cursor.next().value}`
    }
    return name
  }

  prefix(): Prefix {
    const { cursor } = this
    const start = cursor.peek() ?? cursor.next()
    const prefix: Prefix = { annotations: [], modifiers: new Set(), doc: start.doc, start }
    for (;;) {
      if (cursor.is('[')) prefix.annotations.push(...readBracketAttributes(cursor, this.source))
      else if (MODIFIERS.has(cursor.value()) && cursor.peek()?.kind === 'ident') prefix.modifiers.add(cursor.next().value)
      else return prefix
    }
  }

  /** `<T, ID>` gives `['T', 'ID']`; variance markers (`in`, `out`) are skipped. */
  typeParameters(): string[] {
    const { cursor } = this
    const names: string[] = []
    if (!cursor.eat('<')) return names
    while (!cursor.done && !cursor.is('>')) {
      if (cursor.is('[')) readBracketAttributes(cursor, this.source)
      cursor.eat('in')
      cursor.eat('out')
      if (cursor.isIdent()) names.push(cursor.next().value)
      cursor.skipUntil([',', '>'])
      cursor.eat(',')
    }
    cursor.eat('>')
    return names
  }

  /** Reads a type declaration at the cursor, if there is one; returns whether it did. */
  declaration(prefix: Prefix): boolean {
    const { cursor } = this
    let keyword = cursor.value()
    if (keyword === 'record' && (cursor.is('class', 1) || cursor.is('struct', 1))) cursor.next()
    else if (!(keyword in TYPE_KEYWORDS) || !cursor.isIdent(1)) return false
    if (keyword !== 'record') keyword = cursor.value()
    cursor.next()
    const type: TypeDecl = {
      name: cursor.next().value,
      kind: TYPE_KEYWORDS[keyword],
      abstract: prefix.modifiers.has('abstract'),
      typeParameters: this.typeParameters(),
      supertypes: [],
      annotations: prefix.annotations,
      fields: [],
      methods: [],
      enumValues: [],
      source: { line: prefix.start.line, column: prefix.start.column },
    }
    if (this.enclosing.length > 0) type.outer = this.enclosing.join('.')
    if (prefix.doc) type.doc = prefix.doc
    // Records list their properties in the header; classes may take a primary constructor there (C# 12)
    if (cursor.is('(')) this.primaryConstructor(type)
    if (cursor.eat(':')) {
      do {
        const supertype = readType(cursor, SYNTAX)
        if (supertype) type.supertypes.push(supertype)
        // A record passes arguments to its base: `record B(int X) : A(X)`
        if (cursor.is('(')) cursor.skipGroup()
      } while (cursor.eat(','))
    }
    // `where T : class` constraints
    while (!cursor.done && !cursor.is('{') && !cursor.is(';')) cursor.next()
    this.file.types.push(type)
    if (cursor.eat(';')) return true
    this.enclosing.push(type.name)
    if (type.kind === 'enum') this.enumBody(type)
    else this.body(type)
    this.enclosing.pop()
    return true
  }

  /**
   * The parameters in a type header: the properties of a record, or the primary constructor of a class
   * (C# 12), which is how its dependencies arrive.
   */
  primaryConstructor(type: TypeDecl): void {
    const start = this.cursor.peek()!
    const source = { line: start.line, column: start.column }
    const parameters = this.parameters()
    // The properties of a positional record are public and set by its constructor
    if (type.kind === 'record')
      for (const parameter of parameters) type.fields.push({ ...parameter, static: false, public: true, readonly: true, source })
    type.methods.push({
      name: type.name,
      constructor: true,
      parameters,
      returns: null,
      returnsText: '',
      throws: [],
      typeParameters: [],
      annotations: [],
      static: false,
      private: false,
      async: false,
      source,
    })
  }

  /** A parenthesized parameter list at the cursor. */
  private parameters(): ParameterDecl[] {
    const { cursor } = this
    const parameters: ParameterDecl[] = []
    if (!cursor.eat('(')) return parameters
    while (!cursor.done && !cursor.is(')')) {
      const annotations: Annotation[] = []
      while (cursor.is('[')) annotations.push(...readBracketAttributes(cursor, this.source))
      let variadic = false
      while (PARAMETER_MODIFIERS.has(cursor.value()) && (cursor.isIdent(1) || cursor.is('(', 1)))
        variadic = cursor.next().value === 'params' || variadic
      const typeStart = cursor.index
      const type = readType(cursor, SYNTAX)
      const typeText = cursor.textBetween(this.source, typeStart, cursor.index)
      if (!cursor.isIdent()) {
        cursor.skipUntil([','])
        cursor.eat(',')
        continue
      }
      const name = cursor.next().value
      if (cursor.eat('=')) cursor.skipUntil([','])
      parameters.push({ name, type, typeText, annotations, variadic })
      if (!cursor.eat(',')) break
    }
    cursor.eat(')')
    return parameters
  }

  /**
   * The rest of a method or constructor signature, from its name; the body is skipped.
   *
   * A member without an access modifier is private in a class and public in an interface; an explicit
   * interface implementation is reached through the interface.
   */
  private method(
    type: TypeDecl,
    prefix: Prefix,
    name: string,
    returns: TypeRef | null,
    returnsText: string,
    explicit: boolean,
  ): MethodDecl {
    const typeParameters = this.typeParameters()
    const parameters = this.parameters()
    const { modifiers } = prefix
    const access = ['public', 'internal', 'protected', 'private'].find((modifier) => modifiers.has(modifier))
    const isPrivate = !explicit && (access === 'private' || access === 'protected' || (access === undefined && type.kind !== 'interface'))
    this.skipMember()
    return {
      name,
      constructor: returns === null,
      parameters,
      returns,
      returnsText,
      throws: [],
      typeParameters,
      annotations: prefix.annotations,
      static: modifiers.has('static'),
      private: isPrivate,
      async: modifiers.has('async') || AWAITED.test(returns?.name ?? ''),
      source: { line: prefix.start.line, column: prefix.start.column },
    }
  }

  private enumBody(type: TypeDecl): void {
    const { cursor } = this
    if (!cursor.eat('{')) return
    while (!cursor.done && !cursor.is('}')) {
      if (cursor.is('[')) {
        readBracketAttributes(cursor, this.source)
        continue
      }
      if (cursor.isIdent()) {
        type.enumValues.push(cursor.next().value)
        if (cursor.eat('=')) cursor.skipUntil([',', '}'])
      } else cursor.next()
      cursor.eat(',')
    }
    cursor.eat('}')
  }

  private body(type: TypeDecl): void {
    const { cursor } = this
    if (!cursor.eat('{')) return
    while (!cursor.done && !cursor.is('}')) {
      if (cursor.eat(';')) continue
      const prefix = this.prefix()
      if (this.declaration(prefix)) continue
      this.member(type, prefix)
    }
    cursor.eat('}')
  }

  /** Skips a member the reader does not keep, up to its end (`;` or its body). */
  skipMember(): void {
    const { cursor } = this
    while (!cursor.done && !cursor.is(';') && !cursor.is('{') && !cursor.is('}')) {
      if (cursor.is('(') || cursor.is('[')) cursor.skipGroup()
      else cursor.next()
    }
    if (cursor.is('{')) cursor.skipGroup()
    cursor.eat(';')
  }

  /** A property, field, method or constructor. */
  member(type: TypeDecl, prefix: Prefix): void {
    const { cursor } = this
    const source = { line: prefix.start.line, column: prefix.start.column }
    if (cursor.is('~') || cursor.is('event') || cursor.is('delegate') || cursor.is('implicit') || cursor.is('explicit')) {
      this.skipMember()
      return
    }
    if (cursor.is(type.name) && cursor.is('(', 1)) {
      cursor.next()
      type.methods.push(this.method(type, prefix, type.name, null, '', false))
      return
    }
    const typeStart = cursor.index
    const memberType = readType(cursor, SYNTAX)
    const typeText = cursor.textBetween(this.source, typeStart, cursor.index)
    if (!memberType || !cursor.isIdent() || cursor.is('this') || cursor.is('operator')) {
      this.skipMember()
      return
    }
    let name = cursor.next().value
    // Explicit interface implementation: `Task IRepository.SaveAsync(…)`
    let explicit = false
    while (cursor.is('.') && cursor.isIdent(1)) {
      cursor.next()
      name = cursor.next().value
      explicit = true
    }
    if (cursor.is('(') || cursor.is('<')) {
      type.methods.push(this.method(type, prefix, name, memberType, typeText, explicit))
      return
    }
    this.fields(type, prefix, memberType, typeText, name, source)
  }

  /** A property (`{ get; set; }` or `=> …`) or one or more fields (`int a, b = 2;`). */
  private fields(type: TypeDecl, prefix: Prefix, memberType: TypeRef, typeText: string, first: string, source: FieldDecl['source']): void {
    const { cursor } = this
    const field = (name: string): FieldDecl => ({
      name,
      type: memberType,
      typeText,
      annotations: prefix.annotations,
      static: prefix.modifiers.has('static') || prefix.modifiers.has('const'),
      public: prefix.modifiers.has('public') || type.kind === 'interface',
      ...(prefix.modifiers.has('readonly') || prefix.modifiers.has('const') ? { readonly: true } : {}),
      source,
    })
    if (cursor.is('{') || cursor.is('=>')) {
      const property = field(first)
      if (cursor.is('{')) {
        const start = cursor.index
        cursor.skipGroup()
        // `{ get; }` and `{ get; private set; }` are set only inside the type; `set` and `init` from outside too
        const accessors = cursor.textBetween(this.source, start, cursor.index).replace(/\b(private|protected)\s+(set|init)\b/g, '')
        if (!/\b(set|init)\b/.test(accessors)) property.readonly = true
      } else property.readonly = true
      type.fields.push(property)
      // An initializer after the accessors, or the expression of an expression-bodied property
      if (cursor.eat('=') || cursor.eat('=>')) cursor.skipUntil([';'])
      cursor.eat(';')
      return
    }
    let name = first
    for (;;) {
      type.fields.push(field(name))
      if (cursor.eat('=')) cursor.skipUntil([',', ';'])
      if (!(cursor.eat(',') && cursor.isIdent())) break
      name = cursor.next().value
    }
    cursor.eat(';')
  }
}

export const csharpReader: CodeReader = {
  id: 'csharp',
  label: 'C#',
  extensions: ['.cs'],
  detect(text) {
    if (/^\s*namespace\s+[\w.]+\s*[;{]/m.test(text) && /^\s*(global\s+)?using\s+[\w.]+\s*;/m.test(text)) return 0.95
    if (/\{\s*get;\s*(set;|init;)?\s*\}/.test(text)) return 0.9
    if (/^\s*(global\s+)?using\s+System(\.[\w.]+)?\s*;/m.test(text)) return 0.9
    if (/^\s*namespace\s+[\w.]+\s*[;{]/m.test(text)) return 0.8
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
    const reader = new CSharpReader(text, tokens)
    reader.run()
    if (reader.file.types.length === 0) return { ok: false, error: { code: 'noTypes' } }
    return { ok: true, file: reader.file }
  },
}
