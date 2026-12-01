/**
 * The controllers CRUD2Controller hands over with "Continue in Controller2API" (personal_web_style
 * patterns/tool-continuity.md): it leaves them in sessionStorage under `controller2api.incoming` and opens this
 * tool in the same tab, which reads them once and removes them. Nothing travels in the URL.
 *
 * It is `{ format: 'controller-handoff', version: 1, from: 'crud2controller', files: [{ path, content }], contract }`:
 * the files of the generated controllers and their `controller-contract.json`. The content comes from outside the
 * page, so anything unexpected is rejected.
 */
import { LANGUAGES } from '../code/registry.ts'
import type { LanguageId } from '../../surface/types.ts'

/** Where CRUD2Controller leaves the controllers for this tool. */
export const INCOMING_KEY = 'controller2api.incoming'

export const HANDOFF_FORMAT = 'controller-handoff'
export const HANDOFF_VERSION = 1

/** Larger handoffs are refused, as a file of that size would be (5 MB, the Controllers pane's limit). */
export const MAX_HANDOFF_SIZE = 5 * 1024 * 1024

/** The tools that can hand over controllers, by the id they send. */
const SENDERS = { crud2controller: 'CRUD2Controller' } as const

export type SenderId = keyof typeof SENDERS

/** Controllers handed over by another tool. */
export interface ControllerHandoff {
  from: SenderId
  files: { path: string; content: string }[]
  /** Its `controller-contract.json`, when it came with one */
  contract: string
}

/** Checks a received handoff; `null` when it is not one this tool reads. */
export function readControllerHandoff(raw: string): ControllerHandoff | null {
  if (raw.length > MAX_HANDOFF_SIZE) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const data = value as Record<string, unknown>
  if (data.format !== HANDOFF_FORMAT || data.version !== HANDOFF_VERSION) return null
  if (typeof data.from !== 'string' || !(data.from in SENDERS) || !Array.isArray(data.files)) return null
  const files = (data.files as unknown[]).flatMap((file) => {
    const item = file as { path?: unknown; content?: unknown }
    return typeof item?.path === 'string' && typeof item.content === 'string' ? [{ path: item.path, content: item.content }] : []
  })
  if (files.length === 0) return null
  return { from: data.from as SenderId, files, contract: typeof data.contract === 'string' ? data.contract : '' }
}

/** Takes the controllers left for this tool in sessionStorage, once: they are removed as soon as they are read. */
export function takeIncoming(storage: Pick<Storage, 'getItem' | 'removeItem'>): ControllerHandoff | null {
  try {
    const raw = storage.getItem(INCOMING_KEY)
    if (raw === null) return null
    storage.removeItem(INCOMING_KEY)
    return readControllerHandoff(raw)
  } catch {
    return null
  }
}

/** The name of the tool that sent a handoff, as the interface shows it. */
export const senderName = (from: SenderId) => SENDERS[from]

/** Extensions of the source files of each language the controllers can be written in. */
const EXTENSIONS: Record<LanguageId, RegExp> = {
  python: /\.pyi?$/,
  typescript: /\.(ts|mts|cts)$/,
  java: /\.java$/,
  csharp: /\.cs$/,
  php: /\.php$/,
}

/** Folders and files of tests: the controllers' own tests are not read. */
const TESTS = /(^|\/)(src\/test|tests?|__tests__)\/|\.(test|spec)\.ts$|(^|\/)test_[^/]*\.py$/

/**
 * The language of a handoff, from its contract, and the text of its controllers: their source files in that
 * language, without their tests, one after the other as if they had been pasted.
 *
 * @returns `null` for the language when the contract does not name one of the languages this tool reads.
 */
export function controllersOfHandoff(handoff: ControllerHandoff): { language: LanguageId | null; text: string } {
  let named: unknown = null
  try {
    named = (JSON.parse(handoff.contract) as { stack?: { language?: unknown } })?.stack?.language ?? null
  } catch {
    // No contract, or not JSON: the language is detected from the code
  }
  const language = LANGUAGES.find((item) => item.id === named)?.id ?? null
  const sources = handoff.files.filter(
    (file) => !TESTS.test(file.path) && (language ? EXTENSIONS[language] : /\.(pyi?|ts|java|cs|php)$/).test(file.path),
  )
  return { language, text: sources.map((file) => file.content.replace(/\n*$/, '\n')).join('\n') }
}
