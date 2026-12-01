/**
 * The input of the workspace, without React: the controllers' code the user pastes or opens, the language they
 * chose, and CRUD2Controller's `controller-contract.json` when the controllers come from it; and what is read
 * from them: the surface, its analysis, the contract applied and the HTTP each controller already declares.
 */
import { analyzeSurface, type SurfaceAnalysis } from '../core/analysis/analyze.ts'
import { httpOf, type ControllerHttp } from '../core/analysis/http.ts'
import { detectLanguage, readSurface, type SourceText, type SurfaceResult } from '../core/importers/code/registry.ts'
import {
  applyControllerContract,
  readControllerContract,
  type ContractRead,
  type ControllerContract,
} from '../core/importers/contract/controllerContract.ts'
import type { DesignInput } from '../core/design/design.ts'
import type { LanguageId } from '../core/surface/types.ts'

/** What the user gave: the code and its language, or `auto` to detect it, and the contract, if any. */
export interface ControllerInput {
  text: string
  language: LanguageId | 'auto'
  /** The controller-contract.json of CRUD2Controller, if the controllers come from it */
  contract?: string
  /** The tool that handed the controllers over ("Continue in Controller2API"), while it is its code */
  receivedFrom?: string
}

export const EMPTY_INPUT: ControllerInput = { text: '', language: 'auto', contract: '' }

/** CRUD2Controller's contract: none given, how many operations of the code it made sure of, or why it cannot be read. */
export type ContractState =
  | { state: 'empty' }
  | { state: 'read'; matched: number; contract: ControllerContract }
  | { state: 'error'; error: Extract<ContractRead, { ok: false }> }

/** What was read: nothing yet, or the result in a language, with its analysis when it could be read. */
export type ControllersRead =
  | { state: 'empty' }
  | {
      state: 'read'
      language: LanguageId | null
      result: SurfaceResult
      analysis: SurfaceAnalysis | null
      /** The HTTP each controller already declares, by controller name */
      http: Record<string, ControllerHttp>
      contract: ContractState
    }

/**
 * Reads the input. An empty text is not an error: it waits for the user.
 *
 * @returns The language used (chosen or detected), the surface or why it cannot be read, its analysis with the
 *   contract applied, and the HTTP of each controller.
 */
export function readControllers(input: ControllerInput): ControllersRead {
  return readControllerSources([{ text: input.text }], input.language, input.contract ?? '')
}

/**
 * Reads several files of controllers at once, each with its name, so the types know the file they come from (the
 * TypeScript and Python layers import them from there).
 */
export function readControllerSources(sources: SourceText[], chosen: LanguageId | 'auto', contractText: string): ControllersRead {
  const text = sources.map((source) => source.text).join('\n')
  if (text.trim() === '') return { state: 'empty' }
  const language = chosen === 'auto' ? (detectLanguage(text)?.id ?? null) : chosen
  const result = language ? readSurface(sources, language) : readSurface(sources)
  const analyzed = result.ok ? analyzeSurface(result.surface) : null
  // The contract, when given, says what each operation it lists is: the code says the rest
  const contract = readContract(contractText, result.ok ? result.surface.language : null)
  const applied = analyzed && contract.state === 'read' ? applyControllerContract(analyzed, contract.contract) : null
  const analysis = applied?.analysis ?? analyzed
  const http = result.ok
    ? Object.fromEntries(result.surface.components.map((component) => [component.name, httpOf(component, result.surface.language)]))
    : {}
  return {
    state: 'read',
    language,
    result,
    analysis,
    http,
    contract:
      contract.state === 'read'
        ? { state: 'read', matched: applied?.matched ?? 0, contract: contract.contract }
        : contract.state === 'error'
          ? contract
          : { state: 'empty' },
  }
}

function readContract(
  text: string,
  language: LanguageId | null,
): { state: 'empty' } | { state: 'read'; contract: ControllerContract } | Extract<ContractState, { state: 'error' }> {
  if (text.trim() === '' || !language) return { state: 'empty' }
  const read = readControllerContract(text, language)
  return read.ok ? { state: 'read', contract: read.contract } : { state: 'error', error: read }
}

/** What the design is built from, once the code is read; `null` while it cannot be. */
export function designInputOf(read: ControllersRead): DesignInput | null {
  if (read.state !== 'read' || !read.result.ok || !read.analysis) return null
  return {
    analysis: read.analysis,
    http: read.http,
    contract: read.contract.state === 'read' ? read.contract.contract : null,
    typeNames: read.result.surface.types.map((type) => type.name),
  }
}

/** The language a file is written in, by its extension; `null` when its name does not say. */
export function languageOfName(name: string): LanguageId | null {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  const byExtension: Record<string, LanguageId> = {
    py: 'python',
    pyi: 'python',
    ts: 'typescript',
    mts: 'typescript',
    cts: 'typescript',
    java: 'java',
    cs: 'csharp',
    php: 'php',
  }
  return byExtension[extension] ?? null
}
