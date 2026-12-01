/**
 * Reader of PHP source: the namespace, the `use` imports, and every class, interface, trait and enum with
 * its attributes, parent types, properties, constants and method signatures. Bodies are skipped, never read.
 *
 * Constructor parameters with a visibility (`private readonly ProductRepository $products`) are properties
 * too, as they are how Symfony and Laravel inject dependencies. PHP declares no exceptions in a signature,
 * so the `@throws` tags of the docblock are read instead.
 *
 * One of the code readers (`CodeReader`); it only finds declarations; what they are for is decided later.
 */
import { readBracketAttributes } from '../../code/annotations.ts'
import type { Annotation, CodeFile, MethodDecl, ParameterDecl, TypeDecl, TypeKind, TypeRef } from '../../code/declarations.ts'
import { C_LIKE, Cursor, LexError, tokenize, type LexerConfig, type Token } from '../../code/lexer.ts'
import { positionAt, type CodeReader, type ReadResult } from '../../code/reader.ts'
import { readType, type TypeSyntax } from '../../code/typeSyntax.ts'

const LEXER: LexerConfig = {
  lineComments: ['//', '#'],
  blockComments: [['/*', '*/']],
  // Both kinds of PHP string may span lines (SQL statements are often written that way)
  strings: C_LIKE.strings.map((rule) => ({ ...rule, multiline: true })),
  identifierChars: '$',
  hashAttributes: true,
}

const SYNTAX: TypeSyntax = {
  generics: '<>',
  nullablePrefix: true,
  unions: true,
  intersections: true,
  arraySuffix: true,
  separators: ['\\'],
}

const MODIFIERS = new Set(['public', 'private', 'protected', 'static', 'readonly', 'abstract', 'final', 'var'])

// A trait is code mixed into classes: read as a class
const TYPE_KEYWORDS: Record<string, TypeKind> = { class: 'class', trait: 'class', interface: 'interface', enum: 'enum' }

interface Prefix {
  annotations: Annotation[]
  modifiers: Set<string>
  doc?: string
  docRaw?: string
  start: Token
}

/** Constructor parameter modifiers that also declare a property (constructor promotion). */
const PROMOTION = new Set(['public', 'private', 'protected', 'readonly'])

/** `@throws NotFoundException` tags of a docblock, as types. */
function docThrows(docRaw: string | undefined): TypeRef[] {
  if (!docRaw) return []
  return [...docRaw.matchAll(/@throws\s+([\\\w|]+)/g)].flatMap((match) => match[1].split('|').map((name) => ({ name, args: [] })))
}

/**
 * Blanks the content of heredoc and nowdoc strings (`<<<SQL … SQL;`), which the tokenizer does not know,
 * keeping every line break so positions in the text stay the same.
 */
function blankHeredocs(text: string): string {
  return text.replace(/<<<[ \t]*(['"]?)(\w+)\1\r?\n[\s\S]*?\n[ \t]*\2\b/g, (heredoc) => heredoc.replace(/[^\n]/g, ' '))
}

/** `$name` is the property or parameter `name`. */
const variableName = (token: Token) => token.value.replace(/^\$/, '')

class Reader {
  readonly file: CodeFile = { module: '', imports: [], types: [] }
  private readonly cursor: Cursor
  private readonly source: string

  constructor(source: string, tokens: Token[]) {
    this.source = source
    this.cursor = new Cursor(tokens)
  }

  run(): void {
    const { cursor } = this
    while (!cursor.done) {
      if (cursor.is('namespace') && cursor.isIdent(1)) {
        cursor.next()
        this.file.module = this.qualifiedName()
        if (!cursor.eat(';')) cursor.eat('{')
      } else if (cursor.is('use')) this.use()
      else if (cursor.is('{') || cursor.is('(')) cursor.skipGroup()
      else if (!this.declaration(this.prefix())) cursor.next()
    }
  }

  private qualifiedName(): string {
    const { cursor } = this
    let name = ''
    cursor.eat('\\')
    while (cursor.isIdent()) {
      name += cursor.next().value
      if (cursor.is('\\') && cursor.isIdent(1)) name += cursor.next().value
      else break
    }
    return name
  }

  /** `use A\B;`, `use A\B as C;`, `use function A\b;` and `use A\{B, C};`. */
  private use(): void {
    const { cursor } = this
    cursor.next()
    if (cursor.is('function') || cursor.is('const')) cursor.next()
    const base = this.qualifiedName()
    if (cursor.eat('\\') && cursor.is('{')) {
      cursor.next()
      while (!cursor.done && !cursor.is('}')) {
        const name = this.qualifiedName()
        if (name !== '') this.file.imports.push(`${base}\\${name}`)
        cursor.skipUntil([',', '}'])
        cursor.eat(',')
      }
      cursor.eat('}')
    } else if (base !== '') {
      this.file.imports.push(base)
      // More names in one statement: `use A\B, C\D;`
      for (;;) {
        cursor.skipUntil([',', ';'])
        if (!cursor.eat(',')) break
        const name = this.qualifiedName()
        if (name !== '') this.file.imports.push(name)
      }
    }
    cursor.eat(';')
  }

  private prefix(): Prefix {
    const { cursor } = this
    const start = cursor.peek() ?? cursor.next()
    const prefix: Prefix = { annotations: [], modifiers: new Set(), doc: start.doc, docRaw: start.docRaw, start }
    for (;;) {
      if (cursor.is('#[')) prefix.annotations.push(...readBracketAttributes(cursor, this.source))
      else if (MODIFIERS.has(cursor.value()) && cursor.peek()?.kind === 'ident') prefix.modifiers.add(cursor.next().value)
      else return prefix
    }
  }

  private declaration(prefix: Prefix): boolean {
    const { cursor } = this
    const keyword = cursor.value()
    if (!(keyword in TYPE_KEYWORDS) || !cursor.isIdent(1)) return false
    cursor.next()
    const type: TypeDecl = {
      name: cursor.next().value,
      kind: TYPE_KEYWORDS[keyword],
      abstract: prefix.modifiers.has('abstract'),
      ...(prefix.modifiers.has('final') ? { final: true } : {}),
      typeParameters: [],
      supertypes: [],
      annotations: prefix.annotations,
      fields: [],
      methods: [],
      enumValues: [],
      source: { line: prefix.start.line, column: prefix.start.column },
    }
    if (prefix.doc) type.doc = prefix.doc
    // Backed enums: `enum Status: string`
    if (cursor.eat(':')) readType(cursor, SYNTAX)
    while (!cursor.done && !cursor.is('{')) {
      if (cursor.eat('extends') || cursor.eat('implements')) {
        do {
          const supertype = readType(cursor, SYNTAX)
          if (supertype) type.supertypes.push(supertype)
        } while (cursor.eat(','))
      } else cursor.next()
    }
    this.applyDocGenerics(type, prefix.docRaw)
    this.file.types.push(type)
    this.body(type)
    this.eloquentFields(type, prefix.docRaw)
    return true
  }

  /**
   * An Eloquent model declares its columns only in its docblock (`@property string|null $name`): its properties are
   * Eloquent's settings (`$table`, `$casts`). Its fields are then the documented ones; `@property-read` are not
   * written, so they are left out.
   */
  private eloquentFields(type: TypeDecl, docRaw: string | undefined): void {
    if (!docRaw || !type.supertypes.some((supertype) => supertype.name.split('\\').pop() === 'Model')) return
    const documented = [...docRaw.matchAll(/@property\s+([^\s$]+)\s+\$(\w+)/g)]
    if (documented.length === 0) return
    type.fields = documented.map(([, typeText, name]) => {
      let declared: TypeRef | null = null
      try {
        declared = readType(new Cursor(tokenize(typeText, LEXER)), SYNTAX)
      } catch {
        // A type the reader does not know: the field stays without one
      }
      return { name, type: declared, typeText, annotations: [], static: false, public: true, source: type.source }
    })
  }

  /**
   * PHP has no generics, so static analysers read them from the docblock: `@extends Repository<Product>`,
   * `@implements Store<Product, int>`. Their arguments are given to the parent type of the same name.
   */
  private applyDocGenerics(type: TypeDecl, docRaw: string | undefined): void {
    if (!docRaw) return
    for (const match of docRaw.matchAll(/@(?:phpstan-|psalm-|template-)?(?:extends|implements)\s+([\\\w]+<[^\n*]+>)/g)) {
      const parsed = readType(new Cursor(tokenize(match[1], LEXER)), SYNTAX)
      if (!parsed) continue
      const simple = (name: string) => name.split('\\').pop()
      const parent = type.supertypes.find((supertype) => simple(supertype.name) === simple(parsed.name))
      if (parent && parent.args.length === 0) parent.args = parsed.args
    }
  }

  private body(type: TypeDecl): void {
    const { cursor } = this
    if (!cursor.eat('{')) return
    while (!cursor.done && !cursor.is('}')) {
      if (cursor.eat(';')) continue
      const prefix = this.prefix()
      if (cursor.eat('use')) {
        // Traits mixed in: their members are not read here
        cursor.skipUntil([';', '{'])
        if (cursor.is('{')) cursor.skipGroup()
        continue
      }
      if (cursor.eat('case')) {
        if (cursor.isIdent()) type.enumValues.push(cursor.next().value)
        cursor.skipUntil([';'])
        continue
      }
      if (cursor.eat('const')) {
        this.constant(type, prefix)
        continue
      }
      if (cursor.is('function')) {
        type.methods.push(this.method(type, prefix))
        continue
      }
      this.property(type, prefix)
    }
    cursor.eat('}')
  }

  /** A method from `function`; promoted constructor parameters become properties of `type`. */
  private method(type: TypeDecl, prefix: Prefix): MethodDecl {
    const { cursor } = this
    cursor.next()
    // Returns by reference: `function &items()`
    cursor.eat('&')
    const name = cursor.next().value
    const parameters = this.parameters(type, name === '__construct')
    let returns: TypeRef | null = null
    let returnsText = ''
    if (cursor.eat(':')) {
      const start = cursor.index
      returns = readType(cursor, SYNTAX)
      returnsText = cursor.textBetween(this.source, start, cursor.index)
    }
    // `array` and `Page` say no more; the docblock may: `@return list<Product>`, `@return Page<Product>`
    const documented = /@(?:phpstan-|psalm-)?return\s+([\\\w]+<[^\n*]+>)/.exec(prefix.docRaw ?? '')
    if (documented && returns && returns.args.length === 0) {
      const parsed = readType(new Cursor(tokenize(documented[1], LEXER)), SYNTAX)
      if (parsed) returns = { ...parsed, ...(returns.nullable ? { nullable: true } : {}) }
    }
    cursor.skipUntil(['{', ';'])
    if (cursor.is('{')) cursor.skipGroup()
    else cursor.eat(';')
    return {
      name,
      constructor: name === '__construct',
      parameters,
      returns,
      returnsText,
      throws: docThrows(prefix.docRaw),
      typeParameters: [],
      annotations: prefix.annotations,
      static: prefix.modifiers.has('static'),
      // Without a visibility a method is public; magic methods (`__toString`) are called by PHP
      private: prefix.modifiers.has('private') || prefix.modifiers.has('protected') || (name.startsWith('__') && name !== '__construct'),
      async: false,
      source: { line: prefix.start.line, column: prefix.start.column },
    }
  }

  private parameters(type: TypeDecl, constructor: boolean): ParameterDecl[] {
    const { cursor } = this
    const parameters: ParameterDecl[] = []
    if (!cursor.eat('(')) return parameters
    while (!cursor.done && !cursor.is(')')) {
      const start = cursor.peek()!
      const annotations: Annotation[] = []
      const modifiers = new Set<string>()
      for (;;) {
        if (cursor.is('#[')) annotations.push(...readBracketAttributes(cursor, this.source))
        else if (PROMOTION.has(cursor.value()) && !cursor.value().startsWith('$')) modifiers.add(cursor.next().value)
        else break
      }
      let declared: TypeRef | null = null
      let typeText = ''
      if (!cursor.value().startsWith('$') && !cursor.is('&') && !cursor.is('...')) {
        const typeStart = cursor.index
        declared = readType(cursor, SYNTAX)
        typeText = cursor.textBetween(this.source, typeStart, cursor.index)
      }
      cursor.eat('&')
      const variadic = cursor.eat('...')
      if (!cursor.value().startsWith('$')) {
        cursor.skipUntil([','])
        cursor.eat(',')
        continue
      }
      const name = variableName(cursor.next())
      const parameter: ParameterDecl = { name, type: declared, typeText, annotations, variadic }
      if (cursor.eat('=')) {
        const valueStart = cursor.index
        cursor.skipUntil([','])
        parameter.default = cursor.textBetween(this.source, valueStart, cursor.index)
      }
      parameters.push(parameter)
      if (constructor && modifiers.size > 0) {
        type.fields.push({
          name,
          type: declared,
          typeText,
          annotations,
          static: false,
          public: modifiers.has('public'),
          ...(modifiers.has('readonly') ? { readonly: true } : {}),
          source: { line: start.line, column: start.column },
        })
      }
      if (!cursor.eat(',')) break
    }
    cursor.eat(')')
    return parameters
  }

  /** `const MAX = 10;` and the typed `const int MAX = 10;` of PHP 8.3. */
  private constant(type: TypeDecl, prefix: Prefix): void {
    const { cursor } = this
    const source = { line: prefix.start.line, column: prefix.start.column }
    let declared: TypeRef | null = null
    let typeText = ''
    if (cursor.isIdent() && cursor.isIdent(1)) {
      const start = cursor.index
      declared = readType(cursor, SYNTAX)
      typeText = cursor.textBetween(this.source, start, cursor.index)
    }
    while (cursor.isIdent()) {
      type.fields.push({ name: cursor.next().value, type: declared, typeText, annotations: prefix.annotations, static: true, source })
      cursor.skipUntil([',', ';'])
      if (!cursor.eat(',')) break
    }
    cursor.eat(';')
  }

  /** `private ?string $name = null;`, with or without a type; several may share one statement. */
  private property(type: TypeDecl, prefix: Prefix): void {
    const { cursor } = this
    let declared: TypeRef | null = null
    let typeText = ''
    if (!cursor.value().startsWith('$')) {
      const start = cursor.index
      declared = readType(cursor, SYNTAX)
      typeText = cursor.textBetween(this.source, start, cursor.index)
    }
    if (!cursor.value().startsWith('$')) {
      cursor.skipUntil([';', '}'])
      cursor.eat(';')
      return
    }
    while (cursor.value().startsWith('$')) {
      type.fields.push({
        name: variableName(cursor.next()),
        type: declared,
        typeText,
        annotations: prefix.annotations,
        static: prefix.modifiers.has('static'),
        // `var` and a property without visibility are public
        public: !prefix.modifiers.has('private') && !prefix.modifiers.has('protected'),
        ...(prefix.modifiers.has('readonly') ? { readonly: true } : {}),
        source: { line: prefix.start.line, column: prefix.start.column },
      })
      // A default value, or the hooks of PHP 8.4: `{ get => …; }`
      if (cursor.eat('=')) cursor.skipUntil([',', ';'])
      if (cursor.is('{')) cursor.skipGroup()
      if (!cursor.eat(',')) break
    }
    cursor.eat(';')
  }
}

export const phpReader: CodeReader = {
  id: 'php',
  label: 'PHP',
  extensions: ['.php'],
  detect(text) {
    if (/^\s*<\?php/.test(text)) return 0.99
    if (/^\s*namespace\s+[\w\\]+\s*;/m.test(text) && /\$\w+/.test(text)) return 0.95
    if (/\bfunction\s+\w+\s*\([^)]*\$\w+/.test(text)) return 0.9
    if (/\b(public|private|protected)\s+(\??[\w\\]+\s+)?\$\w+\s*[;=]/.test(text)) return 0.9
    return 0
  },
  read(text): ReadResult {
    if (text.trim() === '') return { ok: false, error: { code: 'empty' } }
    let tokens: Token[]
    try {
      tokens = tokenize(blankHeredocs(text), LEXER)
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
