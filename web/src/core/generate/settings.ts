/**
 * The settings of the HTTP layer: the framework, whether the user already has an application of it (decision 21),
 * the authentication, the validation level (decision 23) and who may call an endpoint that does not say it.
 * Only the frameworks of the controllers' language are offered (decision 18).
 */
import type { LanguageId } from '../surface/types.ts'

export type FrameworkId = 'fastapi' | 'djangoRest' | 'springBoot' | 'laravel' | 'symfony' | 'aspnetCore' | 'express' | 'nestjs'

/** The frameworks of each language, the first one being the default. */
export const FRAMEWORKS: Record<LanguageId, FrameworkId[]> = {
  python: ['fastapi', 'djangoRest'],
  java: ['springBoot'],
  php: ['laravel', 'symfony'],
  csharp: ['aspnetCore'],
  typescript: ['nestjs', 'express'],
}

/** How a caller proves who they are: nobody, an API key, or a JWT with roles. */
export type AuthChoice = 'none' | 'apiKey' | 'jwt'

/** How much the HTTP layer checks before calling the controller (decision 23). */
export type ValidationChoice = 'http' | 'rules' | 'none'

export interface GenerationSettings {
  /** `null` takes the first framework of the language */
  framework: FrameworkId | null
  /** The user already has an application of the framework: only the HTTP layer is written */
  hasApp: boolean
  auth: AuthChoice
  validation: ValidationChoice
  /** Who may call an endpoint left to the project setting, when there is authentication */
  defaultAccess: 'authenticated' | 'public'
}

export const DEFAULT_SETTINGS: GenerationSettings = {
  framework: null,
  hasApp: true,
  auth: 'apiKey',
  validation: 'http',
  defaultAccess: 'authenticated',
}

const AUTHS: AuthChoice[] = ['none', 'apiKey', 'jwt']
const VALIDATIONS: ValidationChoice[] = ['http', 'rules', 'none']
const ALL_FRAMEWORKS = Object.values(FRAMEWORKS).flat()

/** Settings made consistent: a stored value may lack some or hold options that no longer exist. */
export function normalizeSettings(value: Partial<GenerationSettings>): GenerationSettings {
  return {
    framework: value.framework && ALL_FRAMEWORKS.includes(value.framework) ? value.framework : null,
    hasApp: value.hasApp !== false,
    auth: value.auth && AUTHS.includes(value.auth) ? value.auth : DEFAULT_SETTINGS.auth,
    validation: value.validation && VALIDATIONS.includes(value.validation) ? value.validation : DEFAULT_SETTINGS.validation,
    defaultAccess: value.defaultAccess === 'public' ? 'public' : 'authenticated',
  }
}

/** The framework used for a language: the one chosen when it is of that language, else the first. */
export function frameworkFor(language: LanguageId, settings: GenerationSettings): FrameworkId {
  const offered = FRAMEWORKS[language]
  return settings.framework && offered.includes(settings.framework) ? settings.framework : offered[0]
}
