/**
 * Builds the controller surface from the declarations a code reader found: which types are controllers, and
 * which operations each one offers. Taken from CRUD2Controller, which finds services and repositories the
 * same way.
 *
 * The rules are the same for every language; what changes is the vocabulary (`Vocabulary`), passed in as a
 * strategy: the annotations that mark a controller and the base classes of the web frameworks. A new
 * language adds its vocabulary in `vocabularies/`.
 */
import type { CodeFile, MethodDecl, TypeDecl, TypeRef } from '../code/declarations.ts'
import { C_LIKE, Cursor, tokenize } from '../code/lexer.ts'
import { readType } from '../code/typeSyntax.ts'
import type { ComponentRole, ControllerComponent, ControllerSurface, TypeLocation, LanguageId, Operation, RoleSignal } from './types.ts'

/** An operation a framework interface gives, written with its generic parameters (`Optional<T>`). */
export interface InheritedOperation {
  name: string
  parameters: { name: string; type: string }[]
  returns: string
}

/** A base class or interface of a framework that makes a type a component (`ControllerBase`). */
export interface FrameworkInterface {
  /** Simple name, as it is usually written (`ControllerBase`) */
  name: string
  role: ComponentRole
  /** Names of its generic parameters, in order (`['T', 'ID']`) */
  typeParameters: string[]
  /** Interfaces it extends, whose operations it gives too */
  extends: string[]
  operations: InheritedOperation[]
}

/** What a language says about components. */
export interface Vocabulary {
  language: LanguageId
  /** How the language writes generic arguments, to show inherited types as its code would: `List<T>` or
   * `list[T]`. The vocabulary itself always writes them with `<>`. */
  generics: '<>' | '[]'
  /** Annotation names (simple) that give a role: `RestController` → controller */
  roleAnnotations: Record<string, ComponentRole>
  frameworkInterfaces: FrameworkInterface[]
}

/** Name endings that give a role when nothing else does, in the order they are tried. */
const ROLE_SUFFIXES: [string, ComponentRole][] = [['Controller', 'controller']]

/**
 * Base classes of web frameworks that make a type a controller. They give no operations: a controller that
 * extends one already has HTTP of its own, which the analysis reads from its annotations.
 */
export const controllerBases = (...names: string[]): FrameworkInterface[] =>
  names.map((name) => ({ name, role: 'controller', typeParameters: [], extends: [], operations: [] }))

const simpleName = (name: string) => name.split(/[.\\]/).pop()!

/** Types a caller awaits: TypeScript's promises, Python's awaitables, C#'s tasks. */
const AWAITED = new Set(['Promise', 'Awaitable', 'Coroutine', 'Task', 'ValueTask'])

/** Reads a type written in a vocabulary (`Optional<T>`, `Promise<T | null>`), with the generic syntax every
 * vocabulary uses. */
function parseType(text: string): TypeRef {
  return (
    readType(new Cursor(tokenize(text, C_LIKE)), { generics: '<>', arraySuffix: true, unions: true, nullableSuffix: true }) ?? {
      name: text,
      args: [],
    }
  )
}

/** Replaces generic parameters by the arguments a component gives them (`T` → `Product`). */
function substitute(type: TypeRef, bindings: Map<string, TypeRef>): TypeRef {
  const bound = bindings.get(type.name)
  // `T?` bound to `Product` is `Product?`
  if (bound && type.args.length === 0) return type.nullable ? { ...bound, nullable: true } : bound
  return { ...type, args: type.args.map((arg) => substitute(arg, bindings)) }
}

/** Writes a type back as text, for display, with the generic brackets of the language. */
function typeText(type: TypeRef, generics: '<>' | '[]'): string {
  const text = (inner: TypeRef) => typeText(inner, generics)
  if (type.name === '[]') return `${text(type.args[0])}[]`
  if (type.name === '|') return type.args.map(text).join(' | ')
  const name = type.args.length === 0 ? type.name : `${type.name}${generics[0]}${type.args.map(text).join(', ')}${generics[1]}`
  return type.nullable ? `${name}?` : name
}

/** The framework interfaces of a vocabulary, by name. */
function frameworkIndex(vocabulary: Vocabulary): Map<string, FrameworkInterface> {
  return new Map(vocabulary.frameworkInterfaces.map((item) => [item.name, item]))
}

/** The operations an interface gives, its own and those of the interfaces it extends, bound to `args`. */
function inheritedOperations(
  framework: FrameworkInterface,
  args: TypeRef[],
  index: Map<string, FrameworkInterface>,
  owner: TypeDecl,
  generics: '<>' | '[]',
): Operation[] {
  const bindings = new Map(framework.typeParameters.map((name, i) => [name, args[i] ?? { name, args: [] }]))
  const own = framework.operations.map((operation): Operation => {
    const returns = substitute(parseType(operation.returns), bindings)
    return {
      name: operation.name,
      parameters: operation.parameters.map((parameter) => {
        const type = substitute(parseType(parameter.type), bindings)
        return { name: parameter.name, type, typeText: typeText(type, generics), annotations: [], variadic: false }
      }),
      returns,
      returnsText: typeText(returns, generics),
      async: AWAITED.has(returns.name),
      throws: [],
      annotations: [],
      origin: 'inherited',
      source: owner.source,
    }
  })
  const parents = framework.extends.flatMap((name) => {
    const parent = index.get(name)
    // A parent interface takes the same generic arguments (`CrudRepository<T, ID>`)
    return parent ? inheritedOperations(parent, args, index, owner, generics) : []
  })
  return [...own, ...parents]
}

/** The first signal that makes a type a component, or null. */
function roleOf(
  type: TypeDecl,
  vocabulary: Vocabulary,
  index: Map<string, FrameworkInterface>,
): { role: ComponentRole; signal: RoleSignal; base?: TypeRef } | null {
  if (type.kind === 'record' || type.kind === 'enum') return null
  for (const supertype of type.supertypes) {
    const framework = index.get(simpleName(supertype.name))
    if (framework) return { role: framework.role, signal: { kind: 'framework', base: framework.name }, base: supertype }
  }
  for (const annotation of type.annotations) {
    const role = vocabulary.roleAnnotations[simpleName(annotation.name)]
    if (role) return { role, signal: { kind: 'annotation', annotation: simpleName(annotation.name) } }
  }
  for (const [suffix, role] of ROLE_SUFFIXES) {
    if (type.name.endsWith(suffix) && type.name !== suffix) return { role, signal: { kind: 'name', suffix } }
  }
  return null
}

/** A declared method callers can use: not a constructor, not static, not private. */
function isOperation(method: MethodDecl): boolean {
  return !method.constructor && !method.static && !method.private
}

function declaredOperation(method: MethodDecl): Operation {
  return {
    name: method.name,
    parameters: method.parameters,
    returns: method.returns,
    returnsText: method.returnsText,
    async: method.async,
    throws: method.throws,
    annotations: method.annotations,
    origin: 'declared',
    source: method.source,
  }
}

/** The parameter types of an operation by their simple names, so `java.lang.Long` and `Long` agree. */
const parameterTypes = (operation: Operation) =>
  operation.parameters.map((parameter) => simpleName(parameter.type?.name ?? parameter.typeText))

/** Same operation for a caller: same name and same parameter types, as overloads differ by them. */
const sameCall = (a: Operation, b: Operation) => a.name === b.name && parameterTypes(a).join(',') === parameterTypes(b).join(',')

/**
 * Inherited operations without repetitions (two parent interfaces may give the same one), leaving out those
 * the component declares itself.
 */
function unique(inherited: Operation[], declared: Operation[]): Operation[] {
  const kept: Operation[] = []
  for (const operation of inherited) {
    if (!declared.some((own) => sameCall(own, operation)) && !kept.some((other) => sameCall(other, operation))) kept.push(operation)
  }
  return kept
}

/**
 * Builds the surface of a set of files of one language.
 *
 * A class that implements a component interface read in the same input is its implementation, not another
 * component: callers depend on the interface. It is left out of both components and types.
 *
 * @param files Declarations read from each file.
 * @param vocabulary What the language says about components.
 * @returns The components, with their operations, and the other types.
 */
export function buildSurface(files: (CodeFile & { name?: string })[], vocabulary: Vocabulary): ControllerSurface {
  const index = frameworkIndex(vocabulary)
  const found: { type: TypeDecl; module: string; role: ReturnType<typeof roleOf> }[] = files.flatMap((file) =>
    file.types.map((type) => ({ type, module: file.module, role: roleOf(type, vocabulary, index) })),
  )
  const locations: Record<string, TypeLocation> = {}
  for (const file of files)
    for (const type of file.types)
      if (!type.outer) locations[type.name] = file.name ? { module: file.module, file: file.name } : { module: file.module }
  const interfaces = new Set(found.filter((item) => item.role && item.type.kind === 'interface').map((item) => item.type.name))
  // A class that offers every method of a component interface and is named after it (`SqlProductRepository`)
  // implements it, also where the language does not say so (Python's protocols)
  const interfaceMethods = new Map(
    found
      .filter((item) => item.role && item.type.kind === 'interface')
      .map((item) => [item.type.name, item.type.methods.map((method) => method.name)]),
  )
  const implementsByName = (type: TypeDecl) =>
    [...interfaceMethods.entries()].some(
      ([name, methods]) =>
        type.name !== name && type.name.endsWith(name) && methods.every((method) => type.methods.some((own) => own.name === method)),
    )
  const implementations = new Set(
    found
      .filter(
        (item) =>
          item.type.kind === 'class' &&
          (item.type.supertypes.some((supertype) => interfaces.has(simpleName(supertype.name))) || implementsByName(item.type)),
      )
      .map((item) => item.type),
  )

  const components: ControllerComponent[] = []
  const types: TypeDecl[] = []
  for (const { type, module, role } of found) {
    if (implementations.has(type)) continue
    if (!role) {
      types.push(type)
      continue
    }
    const declared = type.methods.filter(isOperation).map(declaredOperation)
    const framework = role.base && index.get(simpleName(role.base.name))
    // A declared method takes the place of the inherited one with the same name and number of parameters
    const inherited = framework ? unique(inheritedOperations(framework, role.base!.args, index, type, vocabulary.generics), declared) : []
    const component: ControllerComponent = {
      name: type.name,
      module,
      role: role.role,
      signal: role.signal,
      declaration: type,
      operations: [...declared, ...inherited],
    }
    if (role.base) component.base = role.base
    components.push(component)
  }
  const imports = [...new Set(files.flatMap((file) => file.imports))]
  const imported: ControllerSurface['imported'] = {}
  for (const file of files)
    for (const [name, module] of Object.entries(file.importedNames ?? {}))
      if (!imported[name]) imported[name] = file.name ? { module, file: file.name } : { module }
  return { origin: 'code', language: vocabulary.language, components, types, locations, imports, imported }
}
