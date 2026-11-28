/**
 * The resource of a component: the entity it manages (`ProductController` → `Product`) and that entity's key.
 *
 * Signals are tried in order (docs/architecture.md, "Recognizing operations"): the generic argument of the
 * framework interface, then the types the operations return, then the component's name. The first that
 * gives an answer gives its confidence.
 */
import type { TypeDecl, TypeRef } from '../code/declarations.ts'
import type { ControllerComponent } from '../surface/types.ts'
import type { Confidence } from './confidence.ts'
import { resultShape } from './shape.ts'
import { camel, singular, words } from './words.ts'

/** Where the resource was found, to explain it; `contract` when CRUD2Controller's controller-contract says it. */
export type ResourceReason = 'framework' | 'returns' | 'name' | 'contract'

/** Where the key was found; `contract` when CRUD2Controller's controller-contract says it. */
export type KeyReason = 'annotation' | 'framework' | 'name' | 'contract'

export interface KeyInfo {
  /** Field names as the entity writes them; empty when only the type is known (`JpaRepository<T, Long>`) */
  fields: string[]
  type: TypeRef | null
  confidence: Confidence
  reason: KeyReason
}

export interface ResourceInfo {
  /** Name of the resource, as the code names its type (`Product`) */
  name: string
  /** The type read, when the input has it */
  type: TypeDecl | null
  confidence: Confidence
  reason: ResourceReason
  key: KeyInfo | null
}

/** Last words of a component name that say its role, not its resource. */
const ROLE_WORDS = new Set([
  'controller',
  'controllers',
  'api',
  'endpoint',
  'endpoints',
  'resource',
  'view',
  'viewset',
  'set',
  'handler',
  'impl',
  'interface',
])

/** Last words of a type name that say its use, not its resource (DB2CRUD's naming rules, decision 7). */
const USE_WORDS = new Set([
  'entity',
  'model',
  'dto',
  'record',
  'request',
  'input',
  'command',
  'response',
  'output',
  'read',
  'create',
  'update',
  'view',
  'data',
])

/** Annotations that mark the key of an entity, by simple name. */
const KEY_ANNOTATIONS = new Set([
  'Id',
  'Key',
  'PrimaryKey',
  'PrimaryGeneratedColumn',
  'PrimaryColumn',
  'ObjectIdColumn',
  'BsonId',
  'EmbeddedId',
])

const simple = (name: string) => name.split(/[.\\]/).pop()!

/** The resource words of a name: `ProductRepository` and `ProductRead` both give `product`. */
function stem(name: string, endings: Set<string>): string {
  const list = words(simple(name))
  while (list.length > 1 && endings.has(list.at(-1)!)) list.pop()
  return list.map(singular).join(' ')
}

/**
 * The resource a type name is about, without the words of its use: `ProductCreateRequest`, `ProductRead`
 * and `Product` all give `product`. The rule of DB2CRUD (decision 7), shared with the matching of objects.
 */
export function resourceStem(name: string): string {
  return stem(name, USE_WORDS)
}

/** The type of a list read under its name, preferring the entity to its DTOs (`Product` over `ProductRead`). */
function findType(name: string, types: TypeDecl[]): TypeDecl | null {
  const exact = types.find((type) => type.name === simple(name))
  if (exact) return exact
  const wanted = stem(name, USE_WORDS)
  return types.find((type) => type.kind !== 'enum' && stem(type.name, USE_WORDS) === wanted) ?? null
}

/** The key of an entity: an annotated field, else a field named like a key. */
function keyOf(entity: TypeDecl | null, resourceName: string, frameworkKey: TypeRef | null): KeyInfo | null {
  const annotated = entity?.fields.filter((field) => field.annotations.some((annotation) => KEY_ANNOTATIONS.has(simple(annotation.name))))
  if (annotated && annotated.length > 0)
    return {
      fields: annotated.map((field) => field.name),
      type: annotated.length === 1 ? annotated[0].type : null,
      confidence: 'exact',
      reason: 'annotation',
    }
  const resourceWords = words(resourceName).map(singular)
  const named = entity?.fields.find((field) => {
    const fieldWords = words(field.name)
    return camel(fieldWords) === 'id' || camel(fieldWords) === camel([...resourceWords, 'id'])
  })
  if (frameworkKey) return { fields: named ? [named.name] : [], type: frameworkKey, confidence: 'exact', reason: 'framework' }
  if (named) return { fields: [named.name], type: named.type, confidence: 'probable', reason: 'name' }
  return null
}

/**
 * Finds the resource of a component and its key.
 *
 * @param component A component of the surface.
 * @param types The other types the input declares.
 * @returns The resource, or `null` when nothing points to one (a component of custom operations only).
 */
export function resourceOf(component: ControllerComponent, types: TypeDecl[]): ResourceInfo | null {
  const own = stem(component.name, ROLE_WORDS)
  if (component.base && component.base.args.length > 0) {
    const name = simple(component.base.args[0].name)
    const type = findType(name, types)
    return { name, type, confidence: 'exact', reason: 'framework', key: keyOf(type, name, component.base.args[1] ?? null) }
  }
  // A returned type of the same resource as the component's name: `ProductController.get(): ProductRead`
  for (const operation of component.operations) {
    const item = resultShape(operation.returns).item
    if (!item || item.name === '|') continue
    const type = findType(item.name, types)
    if (type && stem(type.name, USE_WORDS) === own) {
      const name = own
        .split(' ')
        .map((word) => word[0].toUpperCase() + word.slice(1))
        .join('')
      // The entity, when the input declares it; a controller's input often has only its DTOs, which give the
      // fields and the key but not the resource's name
      const entity = types.find((candidate) => candidate.name === name) ?? type
      return {
        name: entity.name === name ? entity.name : name,
        type: entity,
        confidence: 'probable',
        reason: 'returns',
        key: keyOf(entity, name, null),
      }
    }
  }
  if (own === '' || own === stem(component.name, new Set())) return null
  const type = findType(own, types)
  const name =
    type?.name ??
    own
      .split(' ')
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join('')
  return { name, type, confidence: type ? 'probable' : 'review', reason: 'name', key: keyOf(type, name, null) }
}
