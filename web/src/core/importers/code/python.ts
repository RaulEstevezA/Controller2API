/**
 * Reader of Python source: the imports, and every class with its decorators, bases, docstring and fields.
 * Protocols and abstract base classes are read as interfaces, and enumerations as enums.
 *
 * Python marks blocks by indentation, so the reader works on logical lines (statements): a line and the
 * lines its open brackets continue. Bodies of functions are skipped, never read.
 *
 * One of the code readers (`CodeReader`); it only finds declarations; what they are for is decided later.
 */
import { readAtAnnotation } from '../../code/annotations.ts'
import type { Annotation, CodeFile, MethodDecl, ParameterDecl, TypeDecl, TypeRef } from '../../code/declarations.ts'
import { Cursor, LexError, tokenize, type LexerConfig, type Token } from '../../code/lexer.ts'
import { positionAt, type CodeReader, type ReadResult } from '../../code/reader.ts'
import { readType, type TypeSyntax } from '../../code/typeSyntax.ts'

const LEXER: LexerConfig = {
  lineComments: ['#'],
  blockComments: [],
  strings: [
    { open: '"""', close: '"""', escapes: true, multiline: true },
    { open: "'''", close: "'''", escapes: true, multiline: true },
    { open: '"', close: '"', escapes: true, multiline: false },
    { open: "'", close: "'", escapes: true, multiline: false },
  ],
  stringPrefixes: /^(rb|br|fr|rf|Rb|bR|[rbfuRBFU])/,
}

const SYNTAX: TypeSyntax = { generics: '[]', unions: true }

/** Bases that make a class an enumeration (the standard library and Django's choices). */
const ENUM_BASES = new Set(['Enum', 'IntEnum', 'StrEnum', 'Flag', 'IntFlag', 'TextChoices', 'IntegerChoices', 'Choices'])

/** Bases that make a class a contract to implement rather than code to run. */
const INTERFACE_BASES = new Set(['Protocol', 'ABC'])

/** Decorators that make a method belong to the class, not to its values. */
const STATIC_DECORATORS = new Set(['staticmethod', 'classmethod'])

/** Decorators that turn a method into a value read or written like a field: not an operation. */
const PROPERTY_DECORATORS = /^(property|cached_property|functools\.cached_property|\w+\.(setter|getter|deleter))$/

/** A logical line: from `start` to `end` (exclusive) in the tokens. */
interface Statement {
  start: number
  end: number
}

class PythonReader {
  readonly file: CodeFile = { module: '', imports: [], types: [] }
  readonly cursor: Cursor
  readonly source: string
  readonly tokens: Token[]

  constructor(source: string, tokens: Token[]) {
    this.source = source
    this.tokens = tokens
    this.cursor = new Cursor(tokens)
  }

  /** End (exclusive) of the logical line starting at `start`: brackets continue it across lines. */
  statementEnd(start: number): number {
    const { tokens } = this
    let depth = 0
    let index = start
    for (; index < tokens.length; index++) {
      const token = tokens[index]
      if (index > start && depth === 0 && token.lineStart) break
      if (token.kind === 'punct') {
        if ('([{'.includes(token.value)) depth++
        else if (')]}'.includes(token.value)) depth = Math.max(0, depth - 1)
      }
    }
    return index
  }

  /** Statements of a block: those starting at the block's indentation, after `start`. */
  block(start: number, parentColumn: number): Statement[] {
    const { tokens } = this
    const statements: Statement[] = []
    let index = start
    const column = tokens[index]?.column ?? 0
    if (!tokens[index] || column <= parentColumn) return statements
    while (index < tokens.length) {
      const token = tokens[index]
      if (token.lineStart && token.column <= parentColumn) break
      const end = this.statementEnd(index)
      if (token.column === column) statements.push({ start: index, end })
      index = end
    }
    return statements
  }

  /**
   * Reads the decorators and classes of a list of statements, and the members of `owner` when the statements
   * are the body of a class.
   */
  statements(statements: Statement[], outer: string[], owner?: TypeDecl): TypeDecl[] {
    const { tokens } = this
    const types: TypeDecl[] = []
    let decorators: Annotation[] = []
    for (const statement of statements) {
      const token = tokens[statement.start]
      if (token.value === '@') {
        this.cursor.index = statement.start
        const decorator = readAtAnnotation(this.cursor, this.source)
        if (decorator) decorators.push(decorator)
        continue
      }
      // A function of the module, outside any class
      const isFunction = token.value === 'def' || (token.value === 'async' && tokens[statement.start + 1]?.value === 'def')
      if (!owner && outer.length === 0 && isFunction) {
        ;(this.file.functions ??= []).push({ ...this.method(statement.start, decorators), static: true })
        decorators = []
        continue
      }
      if (token.kind === 'ident' && token.value === 'class' && tokens[statement.start + 1]?.kind === 'ident') {
        types.push(...this.classDeclaration(statement.start, decorators, outer))
      } else if (owner) this.classMember(owner, statement, decorators)
      decorators = []
    }
    return types
  }

  run(): void {
    const { tokens } = this
    let index = 0
    const topLevel: Statement[] = []
    while (index < tokens.length) {
      const end = this.statementEnd(index)
      const token = tokens[index]
      if (token.value === 'import' || token.value === 'from') this.importStatement(index, end)
      else if (token.column === 1) topLevel.push({ start: index, end })
      index = end
    }
    this.file.types.push(...this.statements(topLevel, []))
  }

  /** `import a.b` and `from a.b import c` keep the module (`a.b`). */
  private importStatement(start: number, end: number): void {
    const names: string[] = []
    for (let index = start + 1; index < end && this.tokens[index].value !== 'import'; index++) names.push(this.tokens[index].value)
    const module = names.join('')
    if (module !== '') this.file.imports.push(module)
    // `from a.b import C, D as E` makes C and E names of this module, taken from a.b
    if (this.tokens[start].value !== 'from' || module === '') return
    let index = start + 1 + names.length + 1
    const imported = (this.file.importedNames ??= {})
    while (index < end) {
      const token = this.tokens[index]
      if (token.kind === 'ident' && token.value !== 'as') {
        const alias = this.tokens[index + 1]?.value === 'as' ? this.tokens[index + 2]?.value : undefined
        imported[alias ?? token.value] = module
        index += alias ? 3 : 1
      } else index++
    }
  }

  /** The class at `start`, and the classes nested in it. */
  private classDeclaration(start: number, decorators: Annotation[], outer: string[]): TypeDecl[] {
    const { tokens, cursor } = this
    const classToken = tokens[start]
    const type: TypeDecl = {
      name: tokens[start + 1].value,
      kind: 'class',
      abstract: false,
      typeParameters: [],
      supertypes: [],
      annotations: decorators,
      fields: [],
      methods: [],
      enumValues: [],
      source: { line: classToken.line, column: classToken.column },
    }
    if (outer.length > 0) type.outer = outer.join('.')
    cursor.index = start + 2
    if (cursor.is('[')) {
      // Python 3.12 generic classes: class Repository[T, ID]:
      cursor.next()
      while (!cursor.done && !cursor.is(']')) {
        if (cursor.isIdent()) type.typeParameters.push(cursor.next().value)
        cursor.skipUntil([',', ']'])
        cursor.eat(',')
      }
      cursor.eat(']')
    }
    if (cursor.eat('(')) {
      while (!cursor.done && !cursor.is(')')) {
        if (cursor.isIdent() && cursor.is('=', 1)) {
          // metaclass=ABCMeta makes the class abstract; other keywords configure it
          const keyword = cursor.next().value
          cursor.next()
          if (keyword === 'metaclass' && cursor.value() === 'ABCMeta') type.abstract = true
          cursor.skipUntil([','])
        } else {
          const base = readType(cursor, SYNTAX)
          if (base) type.supertypes.push(base)
          else cursor.next()
        }
        cursor.eat(',')
      }
      cursor.eat(')')
    }
    const baseNames = type.supertypes.map((base) => base.name.split('.').pop()!)
    // Generic[T, ID] and Protocol[T] declare the type parameters of older code
    for (const base of type.supertypes) {
      if (/^(typing\.)?(Generic|Protocol)$/.test(base.name)) type.typeParameters.push(...base.args.map((arg) => arg.name))
    }
    if (baseNames.some((base) => ENUM_BASES.has(base))) type.kind = 'enum'
    else if (baseNames.some((base) => INTERFACE_BASES.has(base))) type.kind = 'interface'
    if (baseNames.includes('ABC')) type.abstract = true

    const headerEnd = this.statementEnd(start)
    const body = this.block(headerEnd, classToken.column)
    if (body[0] && tokens[body[0].start].kind === 'string' && body[0].end === body[0].start + 1) {
      type.doc = tokens[body[0].start].value.trim().split('\n')[0]
    }
    const nested = this.statements(body, [...outer, type.name], type)
    return [type, ...nested]
  }

  /** A statement of a class body: a method, a field or an enum value. */
  private classMember(type: TypeDecl, statement: Statement, decorators: Annotation[]): void {
    const { tokens, cursor } = this
    const first = tokens[statement.start]
    if (first.value === 'def' || (first.value === 'async' && tokens[statement.start + 1]?.value === 'def')) {
      if (!decorators.some((decorator) => PROPERTY_DECORATORS.test(decorator.name)))
        type.methods.push(this.method(statement.start, decorators))
      return
    }
    if (first.kind !== 'ident' || first.value === 'pass') return
    const second = tokens[statement.start + 1]
    if (type.kind === 'enum') {
      // NAME = value; auto() and plain values alike
      if (second?.value === '=' && !first.value.startsWith('_')) type.enumValues.push(first.value)
      return
    }
    if (second?.value !== ':' && second?.value !== '=') return
    let annotation: TypeRef | null = null
    let typeText = ''
    if (second.value === ':') {
      cursor.index = statement.start + 2
      const typeStart = cursor.index
      annotation = readType(cursor, SYNTAX)
      typeText = cursor.textBetween(this.source, typeStart, cursor.index)
    }
    // Names of the class itself, not of its values: dunders and ClassVar
    if (first.value.startsWith('__')) return
    type.fields.push({
      name: first.value,
      type: annotation,
      typeText,
      annotations: decorators,
      static: annotation !== null && /^(typing\.)?ClassVar$/.test(annotation.name),
      source: { line: first.line, column: first.column },
    })
  }
  /** The signature of the `def` (or `async def`) at `start`; its body is skipped. */
  private method(start: number, decorators: Annotation[]): MethodDecl {
    const { tokens, cursor } = this
    const first = tokens[start]
    const async = first.value === 'async'
    cursor.index = start + (async ? 2 : 1)
    const name = cursor.next().value
    const isStatic = decorators.some((decorator) => STATIC_DECORATORS.has(decorator.name))
    const parameters = this.parameters()
    // An instance or class method receives the object or the class first; callers never pass it
    if (!decorators.some((decorator) => decorator.name === 'staticmethod') && ['self', 'cls'].includes(parameters[0]?.name))
      parameters.shift()
    let returns: TypeRef | null = null
    let returnsText = ''
    if (cursor.eat('->')) {
      const typeStart = cursor.index
      returns = readType(cursor, SYNTAX)
      returnsText = cursor.textBetween(this.source, typeStart, cursor.index)
    }
    return {
      name,
      constructor: name === '__init__',
      parameters,
      returns,
      returnsText,
      throws: [],
      typeParameters: [],
      annotations: decorators,
      static: isStatic,
      // `_name` is private by convention; `__eq__` and the other dunders are called by Python, not by callers
      private: name.startsWith('_') && name !== '__init__',
      async: async || /^(typing\.)?(Awaitable|Coroutine)$/.test(returns?.name ?? ''),
      source: { line: first.line, column: first.column },
    }
  }

  /** The parameters of a `def`, from its `(`. The bare `*` and `/` markers are not parameters. */
  private parameters(): ParameterDecl[] {
    const { cursor } = this
    const parameters: ParameterDecl[] = []
    if (!cursor.eat('(')) return parameters
    while (!cursor.done && !cursor.is(')')) {
      const variadic = cursor.eat('*')
      if (variadic) cursor.eat('*')
      if (!cursor.isIdent()) {
        cursor.skipUntil([','])
        cursor.eat(',')
        continue
      }
      const name = cursor.next().value
      let type: TypeRef | null = null
      let typeText = ''
      if (cursor.eat(':')) {
        const typeStart = cursor.index
        type = readType(cursor, SYNTAX)
        typeText = cursor.textBetween(this.source, typeStart, cursor.index)
      }
      let value: string | undefined
      if (cursor.eat('=')) {
        const valueStart = cursor.index
        cursor.skipUntil([','])
        value = cursor.textBetween(this.source, valueStart, cursor.index)
      }
      const parameter: ParameterDecl = { name, type, typeText, annotations: [], variadic }
      if (value !== undefined) parameter.default = value
      parameters.push(parameter)
      if (!cursor.eat(',')) break
    }
    cursor.eat(')')
    return parameters
  }
}

export const pythonReader: CodeReader = {
  id: 'python',
  label: 'Python',
  extensions: ['.py', '.pyi'],
  detect(text) {
    if (/^\s*(from\s+[\w.]+\s+import\s+|import\s+[\w.]+\s*$)/m.test(text) && /^\s*(class|def|async\s+def)\s+\w+/m.test(text)) return 0.95
    if (/^\s*class\s+\w+(\([^)]*\))?\s*:\s*$/m.test(text)) return 0.85
    if (/^\s*(async\s+)?def\s+\w+\s*\(.*\)\s*(->\s*.+)?:\s*$/m.test(text)) return 0.8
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
    const reader = new PythonReader(text, tokens)
    reader.run()
    if (reader.file.types.length === 0 && !reader.file.functions?.length) return { ok: false, error: { code: 'noTypes' } }
    return { ok: true, file: reader.file }
  },
}
