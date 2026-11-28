/**
 * Reader of Java source: the package, the imports, and every class, interface, record and enum with its
 * annotations, supertypes, fields and method signatures. Method bodies are skipped, never read.
 *
 * One of the code readers (`CodeReader`); it only finds declarations; what they are for is decided later.
 */
import { readAtAnnotation } from '../../code/annotations.ts'
import type { Annotation, CodeFile, FieldDecl, MethodDecl, ParameterDecl, TypeDecl, TypeKind, TypeRef } from '../../code/declarations.ts'
import { C_LIKE, Cursor, LexError, tokenize, type LexerConfig, type Token } from '../../code/lexer.ts'
import { positionAt, type CodeReader, type ReadResult } from '../../code/reader.ts'
import { readType, type TypeSyntax } from '../../code/typeSyntax.ts'

const LEXER: LexerConfig = {
  ...C_LIKE,
  // Text blocks (Java 15)
  strings: [{ open: '"""', close: '"""', escapes: true, multiline: true }, ...C_LIKE.strings],
}

const SYNTAX: TypeSyntax = { generics: '<>', arraySuffix: true }

const MODIFIERS = new Set([
  'public',
  'private',
  'protected',
  'static',
  'final',
  'abstract',
  'sealed',
  'non-sealed',
  'strictfp',
  'transient',
  'volatile',
  'default',
  'synchronized',
  'native',
])

const TYPE_KEYWORDS: Record<string, TypeKind> = { class: 'class', interface: 'interface', record: 'record', enum: 'enum' }

/** Annotations and modifiers in front of a declaration. */
interface Prefix {
  annotations: Annotation[]
  modifiers: Set<string>
  doc?: string
  start: Token
}

/** Walks the tokens of one file and collects its declarations. */
class Reader {
  readonly file: CodeFile = { module: '', imports: [], types: [] }
  private readonly cursor: Cursor
  private readonly source: string
  /** Names of the types the cursor is inside, outermost first */
  private readonly enclosing: string[] = []

  constructor(source: string, tokens: Token[]) {
    this.source = source
    this.cursor = new Cursor(tokens)
  }

  run(): void {
    const { cursor } = this
    while (!cursor.done) {
      if (cursor.is('package')) {
        cursor.next()
        this.file.module = this.qualifiedName()
        cursor.eat(';')
      } else if (cursor.is('import')) {
        cursor.next()
        cursor.eat('static')
        const start = cursor.index
        cursor.skipUntil([';'])
        this.file.imports.push(cursor.textBetween(this.source, start, cursor.index).replace(/\s+/g, ''))
        cursor.eat(';')
      } else if (!this.declaration(this.prefix())) cursor.next()
    }
  }

  /** Reads the annotations, modifiers and documentation in front of a member or type. */
  private prefix(): Prefix {
    const { cursor } = this
    const start = cursor.peek() ?? cursor.next()
    const prefix: Prefix = { annotations: [], modifiers: new Set(), doc: start.doc, start }
    for (;;) {
      if (cursor.is('@') && !cursor.is('interface', 1)) {
        const annotation = readAtAnnotation(cursor, this.source)
        if (annotation) prefix.annotations.push(annotation)
        else cursor.next()
      } else if (MODIFIERS.has(cursor.value())) prefix.modifiers.add(cursor.next().value)
      else return prefix
    }
  }

  /** Reads a type declaration at the cursor, if there is one; returns whether it did. */
  private declaration(prefix: Prefix): boolean {
    const { cursor } = this
    if (cursor.is('@') && cursor.is('interface', 1)) {
      // An annotation type declares no data and no operations
      cursor.skipUntil(['{'], false)
      cursor.skipGroup()
      return true
    }
    const kind = TYPE_KEYWORDS[cursor.value()]
    if (!kind || !cursor.isIdent(1)) return false
    cursor.next()
    const type: TypeDecl = {
      name: cursor.next().value,
      kind,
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
    if (kind === 'record') type.fields = this.recordComponents()
    while (!cursor.done && !cursor.is('{')) {
      if (cursor.eat('extends') || cursor.eat('implements')) {
        do {
          const supertype = readType(cursor, SYNTAX)
          if (supertype) type.supertypes.push(supertype)
        } while (cursor.eat(','))
      } else cursor.next()
    }
    this.file.types.push(type)
    this.enclosing.push(type.name)
    this.body(type)
    this.enclosing.pop()
    return true
  }

  /** `<T extends Comparable<T>, ID>` gives `['T', 'ID']`. */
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
      }
    }
    return names
  }

  private qualifiedName(): string {
    const { cursor } = this
    let name = cursor.isIdent() ? cursor.next().value : ''
    while (cursor.is('.') && cursor.isIdent(1)) {
      cursor.next()
      name += `.${cursor.next().value}`
    }
    return name
  }

  /** The components of a record header, read as its fields. */
  private recordComponents(): FieldDecl[] {
    return this.parameters().map((parameter) => ({
      name: parameter.name,
      type: parameter.type,
      typeText: parameter.typeText,
      annotations: parameter.annotations,
      static: false,
      source: parameter.source,
    }))
  }

  /** A parenthesized parameter list at the cursor. */
  private parameters(): (ParameterDecl & { source: { line: number; column: number } })[] {
    const { cursor } = this
    const parameters: (ParameterDecl & { source: { line: number; column: number } })[] = []
    if (!cursor.eat('(')) return parameters
    while (!cursor.done && !cursor.is(')')) {
      const { annotations, start } = this.prefix()
      const typeStart = cursor.index
      let type = readType(cursor, SYNTAX)
      let typeText = cursor.textBetween(this.source, typeStart, cursor.index)
      const variadic = cursor.eat('...')
      if (variadic) typeText += '...'
      // `this` as a receiver parameter is not a value the caller passes
      if (!cursor.isIdent() || cursor.is('this')) {
        cursor.skipUntil([','])
        cursor.eat(',')
        continue
      }
      const name = cursor.next().value
      // C-style array after the name: `String args[]`
      while (cursor.is('[') && cursor.is(']', 1)) {
        cursor.next()
        cursor.next()
        type = type && { name: '[]', args: [type] }
        typeText += '[]'
      }
      parameters.push({ name, type, typeText, annotations, variadic, source: { line: start.line, column: start.column } })
      if (!cursor.eat(',')) break
    }
    cursor.eat(')')
    return parameters
  }

  /** The members of a type body: fields, methods, constructors and nested types. */
  private body(type: TypeDecl): void {
    const { cursor } = this
    if (!cursor.eat('{')) return
    if (type.kind === 'enum') this.enumConstants(type)
    while (!cursor.done && !cursor.is('}')) {
      if (cursor.eat(';')) continue
      if (cursor.is('{')) {
        // Initializer block
        cursor.skipGroup()
        continue
      }
      const prefix = this.prefix()
      if (cursor.is('{')) {
        // Static initializer block
        cursor.skipGroup()
        continue
      }
      if (this.declaration(prefix)) continue
      this.member(type, prefix)
    }
    cursor.eat('}')
  }

  /** The constants at the start of an enum body, up to the `;` that ends them. */
  private enumConstants(type: TypeDecl): void {
    const { cursor } = this
    while (!cursor.done && !cursor.is('}') && !cursor.is(';')) {
      while (cursor.is('@')) readAtAnnotation(cursor, this.source)
      if (!cursor.isIdent()) {
        cursor.next()
        continue
      }
      type.enumValues.push(cursor.next().value)
      // Constructor arguments and a body of its own
      if (cursor.is('(')) cursor.skipGroup()
      if (cursor.is('{')) cursor.skipGroup()
      cursor.eat(',')
    }
    cursor.eat(';')
  }

  /** A field, method or constructor. */
  private member(type: TypeDecl, prefix: Prefix): void {
    const { cursor } = this
    const typeParameters = this.typeParameters()
    const source = { line: prefix.start.line, column: prefix.start.column }
    if (cursor.is(type.name) && cursor.is('(', 1)) {
      cursor.next()
      type.methods.push(this.method(type.name, null, '', typeParameters, prefix, source, true))
      return
    }
    const typeStart = cursor.index
    const memberType = readType(cursor, SYNTAX)
    const typeText = cursor.textBetween(this.source, typeStart, cursor.index)
    if (!memberType || !cursor.isIdent()) {
      cursor.skipUntil([';', '}'])
      cursor.eat(';')
      return
    }
    const name = cursor.next().value
    if (cursor.is('(')) {
      type.methods.push(this.method(name, memberType, typeText, typeParameters, prefix, source, false))
      return
    }
    // `int a, b = 2;` declares several fields
    let fieldName = name
    for (;;) {
      let fieldType: TypeRef = memberType
      while (cursor.is('[') && cursor.is(']', 1)) {
        cursor.next()
        cursor.next()
        fieldType = { name: '[]', args: [fieldType] }
      }
      if (cursor.eat('=')) cursor.skipUntil([',', ';'])
      type.fields.push({
        name: fieldName,
        type: fieldType,
        typeText,
        annotations: prefix.annotations,
        static: prefix.modifiers.has('static'),
        public: prefix.modifiers.has('public'),
        source,
      })
      if (!(cursor.eat(',') && cursor.isIdent())) break
      fieldName = cursor.next().value
    }
    cursor.eat(';')
  }

  /** The rest of a method or constructor signature, from its `(`; the body is skipped. */
  private method(
    name: string,
    returns: TypeRef | null,
    returnsText: string,
    typeParameters: string[],
    prefix: Prefix,
    source: { line: number; column: number },
    constructor: boolean,
  ): MethodDecl {
    const { cursor } = this
    const parameters = this.parameters().map(({ source: _source, ...parameter }) => parameter)
    const method: MethodDecl = {
      name,
      constructor,
      parameters,
      returns,
      returnsText,
      throws: [],
      typeParameters,
      annotations: prefix.annotations,
      static: prefix.modifiers.has('static'),
      private: prefix.modifiers.has('private'),
      async: false,
      source,
    }
    while (!cursor.done && !cursor.is('{') && !cursor.is(';') && !cursor.is('}')) {
      if (cursor.eat('throws')) {
        do {
          const thrown = readType(cursor, SYNTAX)
          if (thrown) method.throws.push(thrown)
        } while (cursor.eat(','))
      } else if (cursor.eat('default')) {
        // Default value of an annotation element
        cursor.skipUntil([';'])
      } else cursor.next()
    }
    if (cursor.is('{')) cursor.skipGroup()
    else cursor.eat(';')
    return method
  }
}

export const javaReader: CodeReader = {
  id: 'java',
  label: 'Java',
  extensions: ['.java'],
  detect(text) {
    if (/^\s*package\s+[\w.]+\s*;/m.test(text)) return 0.95
    if (/^\s*import\s+(static\s+)?[\w.]+(\.\*)?\s*;/m.test(text)) return 0.9
    if (/\b(public|private|protected)\s+(abstract\s+|final\s+)?(class|interface|record|enum)\s+\w+/.test(text) && /;\s*$/m.test(text))
      return 0.8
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
    if (reader.file.types.length === 0) return { ok: false, error: { code: 'noTypes' } }
    return { ok: true, file: reader.file }
  },
}
