/**
 * The combinations of settings that have passed the verification in Docker (verification/README.md): the project
 * written with them builds, its dependencies pass their audit and its tests pass with the real tools of the
 * framework. The Project pane says whether the chosen one is among them. Whether the user already has an
 * application does not change the HTTP layer, so it is not part of a combination.
 *
 * Verified on 2026-11-29: every framework with every authentication and every validation (72 scenarios).
 */
import { FRAMEWORKS, type AuthChoice, type FrameworkId, type GenerationSettings, type ValidationChoice } from './settings.ts'

type Combination = `${FrameworkId} ${AuthChoice} ${ValidationChoice}`

const AUTHS: AuthChoice[] = ['jwt', 'apiKey', 'none']
const VALIDATIONS: ValidationChoice[] = ['http', 'rules', 'none']

/** Every combination verified, as `<framework> <auth> <validation>`. */
export const VERIFIED: ReadonlySet<Combination> = new Set<Combination>(
  Object.values(FRAMEWORKS)
    .flat()
    .flatMap((framework) => AUTHS.flatMap((auth) => VALIDATIONS.map((validation): Combination => `${framework} ${auth} ${validation}`))),
)

/** Whether a framework with these settings has passed the verification. */
export const isVerified = (framework: FrameworkId, settings: Pick<GenerationSettings, 'auth' | 'validation'>) =>
  VERIFIED.has(`${framework} ${settings.auth} ${settings.validation}`)
