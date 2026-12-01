/**
 * The whole way from the controllers' files to the HTTP layer, without React: read them, build the design with
 * the user's edits, check it and write the layer with the project settings. The workspace runs these steps one by
 * one; this function runs them at once for the cases both versions share (shared case `generate.projectOf`).
 */
import type { SourceText } from '../core/importers/code/registry.ts'
import { buildDesign, type DesignEdits } from '../core/design/design.ts'
import { checkDesign } from '../core/design/validate.ts'
import type { GeneratedFile } from '../core/export/files.ts'
import { generateHttp } from '../core/generate/registry.ts'
import { normalizeSettings, type GenerationSettings } from '../core/generate/settings.ts'
import type { LanguageId } from '../core/surface/types.ts'
import { designInputOf, readControllerSources } from './controllerInput.ts'

/** The files of the controllers, their language and CRUD2Controller's contract, as the user gives them. */
export interface SourcesInput {
  sources: SourceText[]
  language: LanguageId | 'auto'
  contract: string
}

/** The files of the HTTP layer of an input, with the user's edits and settings; none while it cannot be read. */
export function projectOf(input: SourcesInput, edits: DesignEdits, settings: Partial<GenerationSettings>): { files: GeneratedFile[] } {
  const read = readControllerSources(input.sources, input.language, input.contract)
  const designInput = designInputOf(read)
  if (!designInput || read.state !== 'read' || !read.result.ok) return { files: [] }
  const design = buildDesign(designInput, edits)
  const written = generateHttp(design, checkDesign(design), read.result.surface, designInput.contract, normalizeSettings(settings))
  return { files: written?.files ?? [] }
}
