/**
 * The controller surface: the controllers a program already has and the operations they offer, whatever
 * language or tool they come from. Every importer produces it and every later stage reads it
 * (docs/architecture.md). The shape is CRUD2Controller's CRUD surface, with controllers as its components.
 *
 * It describes signatures, not bodies: nothing in the user's methods is interpreted.
 */
import type { Annotation, ParameterDecl, SourceSpan, TypeDecl, TypeRef } from '../code/declarations.ts'

/** Languages Controller2API reads, and writes the HTTP layer of. */
export type LanguageId = 'python' | 'java' | 'csharp' | 'php' | 'typescript'

/** What a component is in the layers of the program: the only one Controller2API reads is a controller. */
export type ComponentRole = 'controller'

/** Why a type was taken as a component: the first signal that matched, to explain it to the user. */
export type RoleSignal =
  /** It extends a base class of a web framework (`ControllerBase`, `AbstractController`) */
  | { kind: 'framework'; base: string }
  /** It carries an annotation of the role (`@RestController`, `[ApiController]`) */
  | { kind: 'annotation'; annotation: string }
  /** Its name ends like the role (`ProductController`) */
  | { kind: 'name'; suffix: string }

/** A method a component offers to its callers. */
export interface Operation {
  name: string
  parameters: ParameterDecl[]
  /** As declared, or with the generic arguments of the framework interface filled in */
  returns: TypeRef | null
  returnsText: string
  async: boolean
  throws: TypeRef[]
  annotations: Annotation[]
  /** Declared in the user's code, or inherited from a framework base class */
  origin: 'declared' | 'inherited'
  source: SourceSpan
}

/** A controller. */
export interface ControllerComponent {
  name: string
  module: string
  role: ComponentRole
  signal: RoleSignal
  /** The type as read */
  declaration: TypeDecl
  /** The web framework base class it extends (`ControllerBase`), when it extends one */
  base?: TypeRef
  operations: Operation[]
}

/** Everything an importer read: the controllers and the other types their signatures use. */
export interface ControllerSurface {
  origin: 'code' | 'controller-contract'
  language: LanguageId
  components: ControllerComponent[]
  /** DTOs, entities and enums: every read type that is not a component */
  types: TypeDecl[]
  /** Where each type and component was declared, by name, to import it from the generated code */
  locations: Record<string, TypeLocation>
  /** Every name the files import, as written (`java.util.Optional`), to import the same in the generated code */
  imports: string[]
  /**
   * Names the files import from modules, by name: the module as written and the file that imports it, to
   * resolve a relative module (`'../paging.js'`). Only for languages that import names (Python, TypeScript).
   */
  imported: Record<string, { module: string; file?: string }>
}

/** Where a type was declared: its package, namespace or module, and its file when the input names it. */
export interface TypeLocation {
  module: string
  file?: string
}
